import type { IncomingMessage } from "node:http";
import type { WebSocket } from "ws";
import { autorizar, nomeCanal, parseCanal } from "./canais";
import {
  mensagemAndamento,
  relogioPadrao,
  snapshotCliente,
  snapshotRevisao,
  snapshotTarefa,
  type Relogio,
} from "./eventos/mensagens";
import type { Andamento, FonteDados, Identidade, Mensagem, TarefaSnap } from "./tipos";

export interface SocketLike {
  readyState: number;
  send(dados: string): void;
  close(codigo?: number, motivo?: string): void;
}

export interface Conexao {
  id: number;
  socket: SocketLike;
  identidade: Identidade;
  req: Pick<IncomingMessage, "headers">;
  canais: Set<string>;
  vivo: boolean;
  ws?: WebSocket;
  /** Cadeia de processamento: uma mensagem por vez, na ordem de chegada. */
  fila: Promise<void>;
}

const ABERTO = 1;

/**
 * Conexões, inscrições e entrega de mensagens. Não conhece o banco além da `FonteDados`
 * (usada para autorizar e para montar o estado consolidado da inscrição).
 */
export class Hub {
  readonly conexoes = new Set<Conexao>();
  /** Avisa o observador de que estas páginas já foram entregues no snapshot (evita lacuna e repetição). */
  aoEntregarSnapshotTarefa?: (snap: TarefaSnap, indicesProntos: number[]) => void;
  aoEntregarSnapshotRevisao?: (donoId: string, ids: string[]) => void;
  aoEntregarSnapshotAndamento?: (donoId: string, a: Andamento) => void;

  private proximoId = 1;
  private readonly em: Relogio;
  private readonly maxCanais: number;

  constructor(
    private readonly fonte: FonteDados,
    opcoes: { agora?: Relogio; maxCanais?: number } = {}
  ) {
    this.em = opcoes.agora ?? relogioPadrao;
    this.maxCanais = opcoes.maxCanais ?? 50;
  }

  adicionar(socket: SocketLike, identidade: Identidade, req: Pick<IncomingMessage, "headers">, ws?: WebSocket): Conexao {
    const c: Conexao = { id: this.proximoId++, socket, identidade, req, canais: new Set(), vivo: true, ws, fila: Promise.resolve() };
    this.conexoes.add(c);
    return c;
  }

  remover(c: Conexao): void {
    this.conexoes.delete(c);
  }

  enviar(c: Conexao, msg: Mensagem): void {
    if (c.socket.readyState === ABERTO) c.socket.send(JSON.stringify(msg));
  }

  private erro(c: Conexao, codigo: string, mensagem: string, canal?: string): void {
    this.enviar(c, { evento: "erro", codigo, mensagem, ...(canal ? { canal } : {}), em: this.em() });
  }

  /**
   * Protocolo cliente -> servidor: {"acao":"inscrever"|"cancelar"|"ping", "canal":"...", "apos":N}.
   *
   * Cada conexão processa UMA mensagem por vez, na ordem em que chegaram. Sem isso, várias
   * inscrições enviadas em sequência passariam todas pela conferência do limite de canais
   * antes de qualquer uma ser gravada, e um `inscrever` seguido de `cancelar` poderia se embaralhar.
   */
  tratarMensagem(c: Conexao, bruto: string): Promise<void> {
    c.fila = c.fila.then(() => this.processar(c, bruto)).catch(() => undefined);
    return c.fila;
  }

  private async processar(c: Conexao, bruto: string): Promise<void> {
    let msg: unknown;
    try {
      msg = JSON.parse(bruto);
    } catch {
      return this.erro(c, "mensagem_invalida", "Envie JSON válido.");
    }
    if (typeof msg !== "object" || msg === null || Array.isArray(msg)) {
      return this.erro(c, "mensagem_invalida", "Envie um objeto JSON.");
    }
    const { acao, canal, apos } = msg as { acao?: unknown; canal?: unknown; apos?: unknown };
    if (acao === "inscrever") return this.inscrever(c, canal, apos);
    if (acao === "cancelar") return this.cancelar(c, canal);
    if (acao === "ping") return this.enviar(c, { evento: "pong", em: this.em() });
    return this.erro(c, "acao_desconhecida", "Ações aceitas: inscrever, cancelar, ping.");
  }

  async inscrever(c: Conexao, canalBruto: unknown, aposBruto?: unknown): Promise<void> {
    const canal = parseCanal(canalBruto);
    if (!canal) {
      return this.erro(c, "canal_invalido", "Canais: tarefa:<id>, cliente:<id>, revisao:<id> ou andamento.");
    }
    const nome = nomeCanal(canal);
    if (!c.canais.has(nome) && c.canais.size >= this.maxCanais) {
      return this.erro(c, "limite_de_canais", `No máximo ${this.maxCanais} canais por conexão.`, nome);
    }

    try {
      const aut = await autorizar(c.identidade, canal, this.fonte);
      if (!aut.ok) return this.erro(c, aut.codigo, aut.mensagem, nome);

      c.canais.add(nome);
      this.enviar(c, { evento: "inscrito", canal: nome, em: this.em() });

      // Estado consolidado: é isto que permite recuperar o que aconteceu durante uma queda.
      const apos = Number.isInteger(aposBruto) && (aposBruto as number) > 0 ? (aposBruto as number) : 0;
      if (canal.tipo === "tarefa" && aut.tarefa) {
        const prontas = await this.fonte.paginasProntas(canal.id, 0);
        this.enviar(c, snapshotTarefa(aut.tarefa, prontas.filter((p) => p.indice > apos), this.em));
        this.aoEntregarSnapshotTarefa?.(aut.tarefa, prontas.map((p) => p.indice));
      } else if (canal.tipo === "cliente") {
        this.enviar(c, snapshotCliente(await this.fonte.tarefasDoCliente(c.identidade.donoId, []), this.em));
      } else if (canal.tipo === "revisao") {
        const campos = await this.fonte.camposPendentes(c.identidade.donoId);
        this.enviar(c, snapshotRevisao(campos, this.em));
        this.aoEntregarSnapshotRevisao?.(c.identidade.donoId, campos.map((x) => x.id));
      } else if (canal.tipo === "andamento") {
        const a = await this.fonte.andamento(c.identidade.donoId);
        this.enviar(c, mensagemAndamento(a, this.em));
        this.aoEntregarSnapshotAndamento?.(c.identidade.donoId, a);
      }
    } catch {
      // Falha ao ler o banco: o cliente recebe um erro genérico, sem detalhe interno.
      this.erro(c, "indisponivel", "Não foi possível ler o estado agora. Tente de novo.", nome);
    }
  }

  cancelar(c: Conexao, canalBruto: unknown): void {
    const canal = parseCanal(canalBruto);
    if (!canal) return this.erro(c, "canal_invalido", "Canal inválido.");
    const nome = nomeCanal(canal);
    c.canais.delete(nome);
    this.enviar(c, { evento: "inscricao_cancelada", canal: nome, em: this.em() });
  }

  // ---------- publicação (chamada pelo observador) ----------

  /** Entrega a tarefa:<id> e a cliente:<dono>; uma conexão inscrita nos dois recebe UMA vez. */
  publicarTarefa(donoId: string, tarefaId: string, msg: Mensagem): void {
    const alvos = new Set<Conexao>();
    for (const c of this.conexoes) {
      if (c.canais.has(`tarefa:${tarefaId}`)) alvos.add(c);
      else if (c.identidade.donoId === donoId && c.canais.has(`cliente:${donoId}`)) alvos.add(c);
    }
    for (const c of alvos) this.enviar(c, msg);
  }

  publicarRevisao(donoId: string, msg: Mensagem): void {
    for (const c of this.conexoes) if (c.canais.has(`revisao:${donoId}`)) this.enviar(c, msg);
  }

  publicarAndamento(donoId: string, msg: Mensagem): void {
    for (const c of this.conexoes) {
      if (c.identidade.donoId === donoId && c.canais.has("andamento")) this.enviar(c, msg);
    }
  }

  /** Ids com ao menos um inscrito, por tipo de canal. */
  idsInscritos(tipo: "tarefa" | "cliente" | "revisao" | "andamento"): Set<string> {
    const ids = new Set<string>();
    for (const c of this.conexoes) {
      if (tipo === "andamento") {
        if (c.canais.has("andamento")) ids.add(c.identidade.donoId);
        continue;
      }
      for (const nome of c.canais) if (nome.startsWith(`${tipo}:`)) ids.add(nome.slice(tipo.length + 1));
    }
    return ids;
  }
}
