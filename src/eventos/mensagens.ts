import type { Andamento, CampoPendente, Mensagem, PaginaPronta, TarefaSnap } from "../tipos";

export type Relogio = () => string;
export const relogioPadrao: Relogio = () => new Date().toISOString();

export function progresso(concluidas: number, total: number): number {
  return total > 0 ? Math.round((concluidas / total) * 100) : 0;
}

export function etapaDe(estado: string): string {
  if (estado === "PENDENTE") return "fila";
  if (estado === "PROCESSANDO") return "reconhecimento";
  return "finalizada";
}

function camposDuvidosos(p: PaginaPronta) {
  return p.campos
    .filter((c) => c.abaixoDoLimiar)
    .map((c) => ({ nome: c.nome, valor: c.valor, confianca: c.confianca }));
}

/** Formato do exemplo da seção 7.1 do RFP. `progresso` é a posição da página na tarefa (8 de 32 = 25). */
export function mensagemPagina(s: TarefaSnap, p: PaginaPronta, em: Relogio = relogioPadrao): Mensagem {
  return {
    evento: "tarefa.pagina_concluida",
    tarefaId: s.id,
    etapa: "reconhecimento",
    pagina: p.indice,
    paginasTotal: s.paginasTotal,
    progresso: progresso(p.indice, s.paginasTotal),
    confiancaPagina: p.confianca,
    camposDuvidosos: camposDuvidosos(p),
    previa: p.previa,
    em: em(),
  };
}

const EVENTO_POR_ESTADO: Record<string, string> = {
  PENDENTE: "tarefa.pendente",
  PROCESSANDO: "tarefa.iniciada",
  CONCLUIDO: "tarefa.concluida",
  CONCLUIDO_COM_REVISAO_PENDENTE: "tarefa.revisao_pendente",
  FALHO: "tarefa.falhou",
  FALHO_DEFINITIVO: "tarefa.falhou",
  EXPIRADO: "tarefa.expirada",
  CANCELADO: "tarefa.cancelada",
};

/** Eventos de TRANSIÇÃO entre duas fotos da mesma tarefa. Sem foto anterior, não há transição. */
export function eventosDeEstado(prev: TarefaSnap | undefined, atual: TarefaSnap, em: Relogio = relogioPadrao): Mensagem[] {
  if (!prev) return [];
  // Mudou o estado, ou foi uma nova tentativa que terminou no mesmo estado (ex.: falhou de novo
  // entre duas varreduras).
  if (prev.estado === atual.estado && prev.tentativas === atual.tentativas) return [];
  const evento = EVENTO_POR_ESTADO[atual.estado];
  if (!evento) return [];
  const m: Mensagem = {
    evento,
    tarefaId: atual.id,
    estado: atual.estado,
    etapa: etapaDe(atual.estado),
    paginasConcluidas: atual.paginasConcluidas,
    paginasTotal: atual.paginasTotal,
    progresso: progresso(atual.paginasConcluidas, atual.paginasTotal),
    tentativas: atual.tentativas,
    em: em(),
  };
  if (evento === "tarefa.falhou" || evento === "tarefa.expirada") {
    m.erro = atual.ultimoErro;
    m.tipoFalha = atual.tipoFalha;
    m.retentavel = atual.estado !== "FALHO_DEFINITIVO";
  }
  return [m];
}

/** Estado consolidado entregue ao se inscrever (e ao reconectar): inclui as páginas já prontas. */
export function snapshotTarefa(s: TarefaSnap, paginas: PaginaPronta[], em: Relogio = relogioPadrao): Mensagem {
  return {
    evento: "tarefa.estado",
    tarefaId: s.id,
    estado: s.estado,
    etapa: etapaDe(s.estado),
    paginasConcluidas: s.paginasConcluidas,
    paginasTotal: s.paginasTotal,
    progresso: progresso(s.paginasConcluidas, s.paginasTotal),
    tentativas: s.tentativas,
    erro: s.ultimoErro,
    tipoFalha: s.tipoFalha,
    paginas: paginas.map((p) => ({
      pagina: p.indice,
      confiancaPagina: p.confianca,
      camposDuvidosos: camposDuvidosos(p),
      previa: p.previa,
    })),
    em: em(),
  };
}

export function snapshotCliente(tarefas: TarefaSnap[], em: Relogio = relogioPadrao): Mensagem {
  return {
    evento: "cliente.estado",
    tarefasAtivas: tarefas.map((t) => ({
      tarefaId: t.id,
      estado: t.estado,
      etapa: etapaDe(t.estado),
      progresso: progresso(t.paginasConcluidas, t.paginasTotal),
    })),
    em: em(),
  };
}

export function snapshotRevisao(campos: CampoPendente[], em: Relogio = relogioPadrao): Mensagem {
  return { evento: "revisao.fila", total: campos.length, campos, em: em() };
}

export function mensagemAndamento(a: Andamento, em: Relogio = relogioPadrao): Mensagem {
  return {
    evento: "andamento.atualizado",
    pendentes: a.pendentes,
    emProcessamento: a.emProcessamento,
    paginasUltimos5Min: a.paginasUltimos5Min,
    ritmoPaginasPorMinuto: Math.round((a.paginasUltimos5Min / 5) * 100) / 100,
    em: em(),
  };
}
