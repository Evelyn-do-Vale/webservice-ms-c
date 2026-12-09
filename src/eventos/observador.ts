import { eventosDeEstado, mensagemAndamento, mensagemPagina, relogioPadrao, type Relogio } from "./mensagens";
import type { Hub } from "../hub";
import type { FonteDados, TarefaSnap } from "../tipos";

interface Vista {
  snap: TarefaSnap;
  /** Índices de página já entregues; evita repetir e permite re-emitir uma página refeita. */
  emitidas: Set<number>;
}

/**
 * Transforma o estado do banco em eventos. Não há fila nem broker (seção 8.1): a cada `tick`
 * ele lê só o que alguém está ouvindo, compara com a foto anterior e publica as diferenças.
 * Por isso o processamento (MS-A) não depende de haver alguém conectado, e o estado continua
 * consultável com ou sem ouvintes.
 *
 * Entrega "pelo menos uma vez": uma página pode chegar no snapshot e de novo ao vivo; o campo
 * `pagina` permite deduplicar.
 */
export class Observador {
  private readonly vistas = new Map<string, Vista>();
  private readonly camposConhecidos = new Map<string, Set<string>>();
  private readonly andamentoUltimo = new Map<string, string>();
  private timer?: ReturnType<typeof setInterval>;
  private rodando = false;

  constructor(
    private readonly hub: Hub,
    private readonly fonte: FonteDados,
    private readonly opcoes: { pollMs: number; agora?: Relogio } = { pollMs: 1000 }
  ) {
    hub.aoEntregarSnapshotTarefa = (snap, indices) => {
      if (!this.vistas.has(snap.id)) this.vistas.set(snap.id, { snap, emitidas: new Set(indices) });
    };
    hub.aoEntregarSnapshotAndamento = (donoId, a) => {
      if (!this.andamentoUltimo.has(donoId)) this.andamentoUltimo.set(donoId, JSON.stringify(a));
    };
    hub.aoEntregarSnapshotRevisao = (donoId, ids) => {
      if (!this.camposConhecidos.has(donoId)) this.camposConhecidos.set(donoId, new Set(ids));
    };
  }

  iniciar(): void {
    if (this.opcoes.pollMs <= 0 || this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.opcoes.pollMs);
  }

  parar(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Uma varredura. Exposto para os testes e chamado pelo intervalo. */
  async tick(): Promise<void> {
    if (this.rodando) return; // não sobrepõe varreduras
    this.rodando = true;
    try {
      await this.varrer();
    } catch (erro) {
      // eslint-disable-next-line no-console
      console.error("[observador] erro na varredura:", erro instanceof Error ? erro.message : erro);
    } finally {
      this.rodando = false;
    }
  }

  private async varrer(): Promise<void> {
    const em = this.opcoes.agora ?? relogioPadrao;
    const idsTarefa = this.hub.idsInscritos("tarefa");
    const clientes = this.hub.idsInscritos("cliente");

    // 1) Tarefas observadas: as inscritas por id + as ativas dos clientes com painel aberto.
    const snaps = new Map<string, TarefaSnap>();
    if (idsTarefa.size > 0) for (const s of await this.fonte.tarefasPorIds([...idsTarefa])) snaps.set(s.id, s);
    for (const donoId of clientes) {
      const conhecidas = [...this.vistas].filter(([, v]) => v.snap.donoId === donoId).map(([id]) => id);
      for (const s of await this.fonte.tarefasDoCliente(donoId, conhecidas)) snaps.set(s.id, s);
    }

    for (const snap of snaps.values()) {
      const vista = this.vistas.get(snap.id);
      if (!vista) {
        // Primeira vez que esta tarefa é observada sem snapshot (painel do cliente): linha de base silenciosa.
        const prontas = await this.fonte.paginasProntas(snap.id, 0);
        this.vistas.set(snap.id, { snap, emitidas: new Set(prontas.map((p) => p.indice)) });
        continue;
      }

      const eventos = [];
      if (snap.paginasConcluidas !== vista.snap.paginasConcluidas || snap.estado !== vista.snap.estado) {
        const prontas = await this.fonte.paginasProntas(snap.id, 0);
        const indicesProntos = new Set(prontas.map((p) => p.indice));
        for (const i of [...vista.emitidas]) if (!indicesProntos.has(i)) vista.emitidas.delete(i); // página refeita
        for (const p of prontas) {
          if (!vista.emitidas.has(p.indice)) {
            eventos.push(mensagemPagina(snap, p, em));
            vista.emitidas.add(p.indice);
          }
        }
      }
      // Páginas primeiro, transição de estado depois: o cliente vê todas as páginas antes de "concluida".
      eventos.push(...eventosDeEstado(vista.snap, snap, em));
      vista.snap = snap;
      for (const ev of eventos) this.hub.publicarTarefa(snap.donoId, snap.id, ev);
    }

    // Esquece o que ninguém mais observa (limita a memória).
    for (const [id, v] of this.vistas) {
      if (!idsTarefa.has(id) && !clientes.has(v.snap.donoId)) this.vistas.delete(id);
    }

    // 2) Fila de revisão: campos que entraram / saíram da esteira.
    const revisao = this.hub.idsInscritos("revisao");
    for (const donoId of revisao) {
      const campos = await this.fonte.camposPendentes(donoId);
      const atuais = new Set(campos.map((c) => c.id));
      const antes = this.camposConhecidos.get(donoId);
      if (antes) {
        for (const c of campos) {
          if (!antes.has(c.id)) this.hub.publicarRevisao(donoId, { evento: "revisao.campo_pendente", ...c, em: em() });
        }
        for (const id of antes) {
          if (!atuais.has(id)) this.hub.publicarRevisao(donoId, { evento: "revisao.campo_resolvido", id, em: em() });
        }
      }
      this.camposConhecidos.set(donoId, atuais);
    }
    for (const donoId of [...this.camposConhecidos.keys()]) if (!revisao.has(donoId)) this.camposConhecidos.delete(donoId);

    // 3) Andamento: só publica quando muda.
    const andamento = this.hub.idsInscritos("andamento");
    for (const donoId of andamento) {
      const a = await this.fonte.andamento(donoId);
      const chave = JSON.stringify(a);
      if (this.andamentoUltimo.get(donoId) !== chave) {
        this.andamentoUltimo.set(donoId, chave);
        this.hub.publicarAndamento(donoId, mensagemAndamento(a, em));
      }
    }
    for (const donoId of [...this.andamentoUltimo.keys()]) if (!andamento.has(donoId)) this.andamentoUltimo.delete(donoId);
  }
}
