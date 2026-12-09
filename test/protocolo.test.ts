import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { criarServidor } from "../src/servidor";
import type {
  Andamento,
  CampoPagina,
  CampoPendente,
  FonteDados,
  Identidade,
  PaginaPronta,
  ResolvedorIdentidade,
  TarefaSnap,
} from "../src/tipos";

const DONO = "00000000-0000-4000-8000-000000000001"; // papel user
const REV = "00000000-0000-4000-8000-000000000002"; // papel revisor (outra conta)
const T1 = "11111111-1111-4111-8111-111111111111"; // tarefa do DONO, 4 páginas
const T2 = "22222222-2222-4222-8222-222222222222"; // tarefa do REV
const T3 = "33333333-3333-4333-8333-333333333333"; // tarefa do DONO, na fila

type Msg = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------- dublês ----------------

class FonteFalsa implements FonteDados {
  tarefas = new Map<string, TarefaSnap>();
  paginas = new Map<string, PaginaPronta[]>();
  campos: CampoPendente[] = [];
  andamentos = new Map<string, Andamento>();
  falhaNaProximaLeitura = false;

  constructor() {
    this.tarefas.set(T1, { id: T1, donoId: DONO, estado: "PROCESSANDO", paginasTotal: 4, paginasConcluidas: 0, ultimoErro: null, tipoFalha: null, tentativas: 1 });
    this.tarefas.set(T2, { id: T2, donoId: REV, estado: "PROCESSANDO", paginasTotal: 2, paginasConcluidas: 0, ultimoErro: null, tipoFalha: null, tentativas: 1 });
    this.tarefas.set(T3, { id: T3, donoId: DONO, estado: "PENDENTE", paginasTotal: 1, paginasConcluidas: 0, ultimoErro: null, tipoFalha: null, tentativas: 0 });
    this.andamentos.set(DONO, { pendentes: 1, emProcessamento: 1, paginasUltimos5Min: 0 });
    this.andamentos.set(REV, { pendentes: 0, emProcessamento: 1, paginasUltimos5Min: 0 });
  }

  /** Simula o MS-A concluindo uma página (o MS-C só lê o resultado no banco). */
  concluirPagina(tarefaId: string, indice: number, confianca: number, campos: CampoPagina[] = []): void {
    const lista = this.paginas.get(tarefaId) ?? [];
    lista.push({ indice, numero: indice, confianca, previa: `texto da página ${indice}`, campos });
    this.paginas.set(tarefaId, lista);
    const t = this.tarefas.get(tarefaId)!;
    t.paginasConcluidas = lista.length;
  }
  mudar(tarefaId: string, parcial: Partial<TarefaSnap>): void {
    Object.assign(this.tarefas.get(tarefaId)!, parcial);
  }

  private clonar(t: TarefaSnap): TarefaSnap {
    return { ...t };
  }
  private checar(): void {
    if (this.falhaNaProximaLeitura) {
      this.falhaNaProximaLeitura = false;
      throw new Error("PrismaClientKnownRequestError: detalhe interno que não pode vazar");
    }
  }
  async tarefaDoDono(donoId: string, id: string) {
    this.checar();
    const t = this.tarefas.get(id);
    return t && t.donoId === donoId ? this.clonar(t) : null;
  }
  async tarefasPorIds(ids: string[]) {
    return ids.map((i) => this.tarefas.get(i)).filter((t): t is TarefaSnap => !!t).map((t) => this.clonar(t));
  }
  async tarefasDoCliente(donoId: string, conhecidas: string[]) {
    return [...this.tarefas.values()]
      .filter((t) => t.donoId === donoId && (["PENDENTE", "PROCESSANDO"].includes(t.estado) || conhecidas.includes(t.id)))
      .map((t) => this.clonar(t));
  }
  async paginasProntas(tarefaId: string, apos: number) {
    return (this.paginas.get(tarefaId) ?? []).filter((p) => p.indice > apos);
  }
  async camposPendentes(donoId: string) {
    const meus = new Set([...this.tarefas.values()].filter((t) => t.donoId === donoId).map((t) => t.id));
    return this.campos.filter((c) => meus.has(c.tarefaId));
  }
  async andamento(donoId: string) {
    return this.andamentos.get(donoId) ?? { pendentes: 0, emProcessamento: 0, paginasUltimos5Min: 0 };
  }
}

const CHAVES: Record<string, Identidade> = {
  "k-dono": { donoId: DONO, papel: "user", via: "chave", chaveId: "k-dono" },
  "k-rev": { donoId: REV, papel: "revisor", via: "chave", chaveId: "k-rev" },
};

function resolvedorFalso(revogadas: Set<string>): ResolvedorIdentidade {
  return {
    async resolver(req) {
      const a = req.headers.authorization;
      if (!a?.startsWith("Bearer ")) return null;
      const id = CHAVES[a.slice(7)];
      return id && !revogadas.has(id.chaveId!) ? id : null;
    },
    async aindaValida(id) {
      return !revogadas.has(id.chaveId!);
    },
  };
}

class Cliente {
  msgs: Msg[] = [];
  fechou?: { codigo: number };
  constructor(readonly ws: WebSocket) {
    ws.on("message", (d) => this.msgs.push(JSON.parse(d.toString())));
    ws.on("close", (codigo) => (this.fechou = { codigo }));
  }
  enviar(obj: unknown): void {
    this.ws.send(typeof obj === "string" ? obj : JSON.stringify(obj));
  }
  async esperar(pred: (m: Msg) => boolean, ms = 2000): Promise<Msg> {
    const fim = Date.now() + ms;
    while (Date.now() < fim) {
      const m = this.msgs.find(pred);
      if (m) return m;
      await dormir(10);
    }
    throw new Error(`timeout. Recebidas: ${JSON.stringify(this.msgs.map((m) => m.evento + (m.codigo ? `(${m.codigo})` : "")))}`);
  }
  async nenhuma(pred: (m: Msg) => boolean, ms = 250): Promise<void> {
    await dormir(ms);
    const m = this.msgs.find(pred);
    assert.equal(m, undefined, `não deveria ter recebido: ${JSON.stringify(m)}`);
  }
  async inscrever(canal: string, apos?: number): Promise<void> {
    this.enviar({ acao: "inscrever", canal, ...(apos ? { apos } : {}) });
  }
  eventos(): string[] {
    return this.msgs.map((m) => m.evento);
  }
}

async function ambiente(opcoes: Parameters<typeof criarServidor>[1] = {}) {
  const fonte = new FonteFalsa();
  const revogadas = new Set<string>();
  const s = criarServidor({ resolvedor: resolvedorFalso(revogadas), fonte }, { pollMs: 0, revalidarMs: 0, heartbeatMs: 0, ...opcoes });
  await new Promise<void>((r) => s.http.listen(0, r));
  const porta = (s.http.address() as AddressInfo).port;
  const abertos: Cliente[] = [];

  function abrir(chave?: string, caminho = ""): Promise<Cliente> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://localhost:${porta}${caminho}`, chave ? { headers: { Authorization: `Bearer ${chave}` } } : {});
      const c = new Cliente(ws);
      abertos.push(c);
      ws.once("open", () => resolve(c));
      ws.on("unexpected-response", (req, res) => {
        res.resume();
        req.destroy();
        reject(Object.assign(new Error("recusada"), { status: res.statusCode }));
      });
      ws.on("error", () => undefined);
    });
  }
  async function fechar() {
    for (const c of abertos) c.ws.terminate();
    await s.parar();
  }
  return { fonte, revogadas, s, porta, abrir, fechar };
}

// ---------------- handshake (seção 7.2: recusa antes do upgrade) ----------------

test("handshake: sem credencial, credencial inválida e caminho errado são recusados com HTTP, sem WebSocket", async () => {
  const a = await ambiente();
  try {
    await assert.rejects(a.abrir(), (e: { status?: number }) => e.status === 401);
    await assert.rejects(a.abrir("k-inexistente"), (e: { status?: number }) => e.status === 401);
    await assert.rejects(a.abrir("k-dono", "/outro"), (e: { status?: number }) => e.status === 404);
    assert.equal(a.s.hub.conexoes.size, 0, "nenhuma conexão pode ter sido aceita");
  } finally {
    await a.fechar();
  }
});

test("handshake: chave válida conecta e informa quem é", async () => {
  const a = await ambiente();
  try {
    const c = await a.abrir("k-rev");
    const m = await c.esperar((x) => x.evento === "conectado");
    assert.equal(m.donoId, REV);
    assert.equal(m.papel, "revisor");
  } finally {
    await a.fechar();
  }
});

// ---------------- inscrição, autorização e estado consolidado ----------------

test("inscrever em tarefa própria entrega o estado consolidado com as páginas já prontas", async () => {
  const a = await ambiente();
  try {
    a.fonte.concluirPagina(T1, 1, 0.95);
    a.fonte.concluirPagina(T1, 2, 0.9, [{ nome: "cnpj", valor: "12.345.678/OOO1-95", confianca: 0.58, abaixoDoLimiar: true }]);
    const c = await a.abrir("k-dono");
    await c.inscrever(`tarefa:${T1}`);
    await c.esperar((m) => m.evento === "inscrito" && m.canal === `tarefa:${T1}`);
    const s = await c.esperar((m) => m.evento === "tarefa.estado");
    assert.equal(s.estado, "PROCESSANDO");
    assert.equal(s.etapa, "reconhecimento");
    assert.equal(s.progresso, 50);
    assert.deepEqual(s.paginas.map((p: Msg) => p.pagina), [1, 2]);
    assert.deepEqual(s.paginas[1].camposDuvidosos, [{ nome: "cnpj", valor: "12.345.678/OOO1-95", confianca: 0.58 }]);
  } finally {
    await a.fechar();
  }
});

test("canal de tarefa alheia responde canal_inexistente e não vaza nada", async () => {
  const a = await ambiente();
  try {
    a.fonte.concluirPagina(T2, 1, 0.9);
    const c = await a.abrir("k-dono");
    await c.inscrever(`tarefa:${T2}`);
    const e = await c.esperar((m) => m.evento === "erro");
    assert.equal(e.codigo, "canal_inexistente");
    await c.nenhuma((m) => m.evento === "tarefa.estado" || m.evento === "inscrito");
  } finally {
    await a.fechar();
  }
});

test("canal de revisão: sem o papel = proibido; com o papel, só o próprio", async () => {
  const a = await ambiente();
  try {
    a.fonte.campos.push({ id: "c1", tarefaId: T2, nome: "cpf", valor: "123.456.789-O0", confianca: 0.52, pagina: 1 });
    const dono = await a.abrir("k-dono");
    await dono.inscrever(`revisao:${DONO}`);
    assert.equal((await dono.esperar((m) => m.evento === "erro")).codigo, "proibido");

    const rev = await a.abrir("k-rev");
    await rev.inscrever(`revisao:${REV}`);
    const fila = await rev.esperar((m) => m.evento === "revisao.fila");
    assert.equal(fila.total, 1);
    assert.equal(fila.campos[0].nome, "cpf");

    await rev.inscrever(`revisao:${DONO}`);
    await rev.esperar((m) => m.evento === "erro" && m.codigo === "canal_inexistente");
  } finally {
    await a.fechar();
  }
});

test("mensagens inválidas geram erro sem derrubar a conexão", async () => {
  const a = await ambiente();
  try {
    const c = await a.abrir("k-dono");
    c.enviar("isto não é json");
    await c.esperar((m) => m.codigo === "mensagem_invalida");
    c.enviar({ acao: "dancar" });
    await c.esperar((m) => m.codigo === "acao_desconhecida");
    await c.inscrever("tarefa:nao-e-uuid");
    await c.esperar((m) => m.codigo === "canal_invalido");
    c.enviar({ acao: "ping" });
    await c.esperar((m) => m.evento === "pong");
    assert.equal(c.fechou, undefined);
  } finally {
    await a.fechar();
  }
});

test("limite de canais por conexão", async () => {
  const a = await ambiente({ maxCanais: 2 });
  try {
    const c = await a.abrir("k-dono");
    await c.inscrever("andamento");
    await c.inscrever(`cliente:${DONO}`);
    await c.inscrever(`tarefa:${T1}`);
    await c.esperar((m) => m.codigo === "limite_de_canais");
  } finally {
    await a.fechar();
  }
});

test("mensagens em sequência são processadas na ordem (inscrever + cancelar não se embaralham)", async () => {
  const a = await ambiente();
  try {
    const c = await a.abrir("k-dono");
    // enviadas de uma vez, sem esperar resposta
    c.enviar({ acao: "inscrever", canal: `tarefa:${T1}` });
    c.enviar({ acao: "cancelar", canal: `tarefa:${T1}` });
    await c.esperar((m) => m.evento === "inscricao_cancelada");
    a.fonte.concluirPagina(T1, 1, 0.9);
    await a.s.observador.tick();
    await c.nenhuma((m) => m.evento === "tarefa.pagina_concluida");
    assert.equal([...a.s.hub.conexoes][0].canais.size, 0);
  } finally {
    await a.fechar();
  }
});

test("falha ao ler o banco vira erro genérico, sem detalhe interno", async () => {
  const a = await ambiente();
  try {
    const c = await a.abrir("k-dono");
    a.fonte.falhaNaProximaLeitura = true;
    await c.inscrever(`tarefa:${T1}`);
    const e = await c.esperar((m) => m.evento === "erro");
    assert.equal(e.codigo, "indisponivel");
    assert.doesNotMatch(JSON.stringify(e), /Prisma|detalhe interno/);
  } finally {
    await a.fechar();
  }
});

// ---------------- eventos ao vivo ----------------

test("ao vivo: página concluída (formato do RFP), páginas antes do estado final e sem repetir o que já veio no snapshot", async () => {
  const a = await ambiente();
  try {
    a.fonte.concluirPagina(T1, 1, 0.95);
    a.fonte.concluirPagina(T1, 2, 0.9);
    const c = await a.abrir("k-dono");
    await c.inscrever(`tarefa:${T1}`);
    await c.esperar((m) => m.evento === "tarefa.estado");

    a.fonte.concluirPagina(T1, 3, 0.91, [{ nome: "cnpj", valor: "12.345.678/OOO1-95", confianca: 0.58, abaixoDoLimiar: true }]);
    await a.s.observador.tick();
    const p3 = await c.esperar((m) => m.evento === "tarefa.pagina_concluida" && m.pagina === 3);
    assert.equal(p3.tarefaId, T1);
    assert.equal(p3.etapa, "reconhecimento");
    assert.equal(p3.paginasTotal, 4);
    assert.equal(p3.progresso, 75);
    assert.equal(p3.confiancaPagina, 0.91);
    assert.deepEqual(p3.camposDuvidosos, [{ nome: "cnpj", valor: "12.345.678/OOO1-95", confianca: 0.58 }]);
    assert.match(p3.previa, /página 3/);
    assert.ok(typeof p3.em === "string");

    a.fonte.concluirPagina(T1, 4, 0.92);
    a.fonte.mudar(T1, { estado: "CONCLUIDO_COM_REVISAO_PENDENTE" });
    await a.s.observador.tick();
    await c.esperar((m) => m.evento === "tarefa.revisao_pendente");
    const ev = c.eventos();
    assert.ok(ev.indexOf("tarefa.revisao_pendente") > ev.lastIndexOf("tarefa.pagina_concluida"), "páginas vêm antes da transição");
    assert.equal(c.msgs.filter((m) => m.evento === "tarefa.pagina_concluida" && m.pagina <= 2).length, 0, "páginas 1 e 2 já estavam no snapshot");
  } finally {
    await a.fechar();
  }
});

test("ao vivo: falha traz o erro e diz se é retentável", async () => {
  const a = await ambiente();
  try {
    const c = await a.abrir("k-dono");
    await c.inscrever(`tarefa:${T1}`);
    await c.esperar((m) => m.evento === "tarefa.estado");
    a.fonte.mudar(T1, { estado: "FALHO", tipoFalha: "TRANSITORIA", ultimoErro: "Página 2: Motor indisponível" });
    await a.s.observador.tick();
    const f = await c.esperar((m) => m.evento === "tarefa.falhou");
    assert.equal(f.retentavel, true);
    assert.equal(f.tipoFalha, "TRANSITORIA");
    assert.match(f.erro, /Motor indisponível/);

    a.fonte.mudar(T1, { estado: "FALHO_DEFINITIVO", tipoFalha: "PERMANENTE" });
    await a.s.observador.tick();
    await c.esperar((m) => m.evento === "tarefa.falhou" && m.retentavel === false);
  } finally {
    await a.fechar();
  }
});

test("canal do cliente: recebe os eventos das tarefas do dono e de mais ninguém", async () => {
  const a = await ambiente();
  try {
    const dono = await a.abrir("k-dono");
    const rev = await a.abrir("k-rev");
    await dono.inscrever(`cliente:${DONO}`);
    await rev.inscrever(`cliente:${REV}`);
    const snap = await dono.esperar((m) => m.evento === "cliente.estado");
    assert.deepEqual(snap.tarefasAtivas.map((t: Msg) => t.tarefaId).sort(), [T1, T3].sort());
    await rev.esperar((m) => m.evento === "cliente.estado");
    await a.s.observador.tick(); // linha de base silenciosa

    a.fonte.concluirPagina(T1, 1, 0.9);
    a.fonte.mudar(T3, { estado: "PROCESSANDO" });
    await a.s.observador.tick();
    await dono.esperar((m) => m.evento === "tarefa.pagina_concluida" && m.tarefaId === T1);
    await dono.esperar((m) => m.evento === "tarefa.iniciada" && m.tarefaId === T3);
    await rev.nenhuma((m) => m.tarefaId === T1 || m.tarefaId === T3);

    // pedir `cliente:` de outra conta é recusado
    await dono.inscrever(`cliente:${REV}`);
    await dono.esperar((m) => m.evento === "erro" && m.codigo === "canal_inexistente");
  } finally {
    await a.fechar();
  }
});

test("conexão inscrita em tarefa e cliente ao mesmo tempo recebe cada evento uma vez", async () => {
  const a = await ambiente();
  try {
    const c = await a.abrir("k-dono");
    await c.inscrever(`tarefa:${T1}`);
    await c.inscrever(`cliente:${DONO}`);
    await c.esperar((m) => m.evento === "cliente.estado");
    await a.s.observador.tick();
    a.fonte.concluirPagina(T1, 1, 0.9);
    await a.s.observador.tick();
    await c.esperar((m) => m.evento === "tarefa.pagina_concluida");
    await dormir(150);
    assert.equal(c.msgs.filter((m) => m.evento === "tarefa.pagina_concluida" && m.pagina === 1).length, 1);
  } finally {
    await a.fechar();
  }
});

test("cancelar a inscrição interrompe os eventos", async () => {
  const a = await ambiente();
  try {
    const c = await a.abrir("k-dono");
    await c.inscrever(`tarefa:${T1}`);
    await c.esperar((m) => m.evento === "tarefa.estado");
    c.enviar({ acao: "cancelar", canal: `tarefa:${T1}` });
    await c.esperar((m) => m.evento === "inscricao_cancelada");
    a.fonte.concluirPagina(T1, 1, 0.9);
    await a.s.observador.tick();
    await c.nenhuma((m) => m.evento === "tarefa.pagina_concluida");
  } finally {
    await a.fechar();
  }
});

test("fila de revisão: campo novo entra e campo corrigido sai", async () => {
  const a = await ambiente();
  try {
    const rev = await a.abrir("k-rev");
    await rev.inscrever(`revisao:${REV}`);
    await rev.esperar((m) => m.evento === "revisao.fila");
    a.fonte.campos.push({ id: "c9", tarefaId: T2, nome: "valor_total", valor: "R$ 1.2O0,00", confianca: 0.6, pagina: 1 });
    await a.s.observador.tick();
    const novo = await rev.esperar((m) => m.evento === "revisao.campo_pendente");
    assert.equal(novo.id, "c9");
    a.fonte.campos.length = 0; // o revisor corrigiu
    await a.s.observador.tick();
    await rev.esperar((m) => m.evento === "revisao.campo_resolvido" && m.id === "c9");
  } finally {
    await a.fechar();
  }
});

test("andamento: publica só quando muda e calcula o ritmo", async () => {
  const a = await ambiente();
  try {
    const c = await a.abrir("k-dono");
    await c.inscrever("andamento");
    const inicial = await c.esperar((m) => m.evento === "andamento.atualizado");
    assert.equal(inicial.pendentes, 1);
    await a.s.observador.tick();
    await a.s.observador.tick();
    await dormir(100);
    assert.equal(c.msgs.filter((m) => m.evento === "andamento.atualizado").length, 1, "sem mudança, sem evento (o snapshot é a linha de base)");

    a.fonte.andamentos.set(DONO, { pendentes: 0, emProcessamento: 2, paginasUltimos5Min: 10 });
    await a.s.observador.tick();
    const novo = await c.esperar((m) => m.evento === "andamento.atualizado" && m.emProcessamento === 2);
    assert.equal(novo.ritmoPaginasPorMinuto, 2);
  } finally {
    await a.fechar();
  }
});

// ---------------- reconexão e revogação ----------------

test("reconexão: ao voltar, o cliente recebe o estado consolidado e as páginas concluídas durante a queda", async () => {
  const a = await ambiente();
  try {
    a.fonte.concluirPagina(T1, 1, 0.95);
    a.fonte.concluirPagina(T1, 2, 0.9);
    const c1 = await a.abrir("k-dono");
    await c1.inscrever(`tarefa:${T1}`);
    await c1.esperar((m) => m.evento === "tarefa.estado");
    c1.ws.terminate(); // queda
    await dormir(50);

    // ninguém ouvindo: o processamento segue e o estado continua no banco
    a.fonte.concluirPagina(T1, 3, 0.9);
    a.fonte.concluirPagina(T1, 4, 0.93);
    a.fonte.mudar(T1, { estado: "CONCLUIDO" });
    await a.s.observador.tick();

    const c2 = await a.abrir("k-dono");
    await c2.inscrever(`tarefa:${T1}`, 2); // "a última que eu vi foi a 2"
    const s = await c2.esperar((m) => m.evento === "tarefa.estado");
    assert.equal(s.estado, "CONCLUIDO");
    assert.equal(s.progresso, 100);
    assert.deepEqual(s.paginas.map((p: Msg) => p.pagina), [3, 4]);

    const c3 = await a.abrir("k-dono");
    await c3.inscrever(`tarefa:${T1}`); // sem `apos`: tudo
    assert.deepEqual((await c3.esperar((m) => m.evento === "tarefa.estado")).paginas.map((p: Msg) => p.pagina), [1, 2, 3, 4]);
  } finally {
    await a.fechar();
  }
});

test("revogar a chave derruba a conexão aberta (código 4401)", async () => {
  const a = await ambiente();
  try {
    const c = await a.abrir("k-dono");
    await c.esperar((m) => m.evento === "conectado");
    a.revogadas.add("k-dono");
    await a.s.revalidarAgora();
    await c.esperar((m) => m.evento === "encerrado" && m.motivo === "credencial_revogada");
    for (let i = 0; i < 50 && !c.fechou; i++) await dormir(10);
    assert.equal(c.fechou?.codigo, 4401);
    assert.equal(a.s.hub.conexoes.size, 0);
  } finally {
    await a.fechar();
  }
});

test("revogar a chave de um cliente não derruba a conexão de outro", async () => {
  const a = await ambiente();
  try {
    const dono = await a.abrir("k-dono");
    const rev = await a.abrir("k-rev");
    await rev.esperar((m) => m.evento === "conectado");
    a.revogadas.add("k-dono");
    await a.s.revalidarAgora();
    for (let i = 0; i < 50 && !dono.fechou; i++) await dormir(10);
    assert.equal(dono.fechou?.codigo, 4401);
    assert.equal(rev.fechou, undefined);
  } finally {
    await a.fechar();
  }
});
