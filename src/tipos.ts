import type { IncomingMessage } from "node:http";

export type Papel = "user" | "revisor";

export interface Identidade {
  donoId: string;
  papel: Papel;
  via: "chave" | "sessao";
  chaveId?: string;
}

/** Foto do estado de uma tarefa, como lida do banco. */
export interface TarefaSnap {
  id: string;
  donoId: string;
  estado: string;
  paginasTotal: number;
  paginasConcluidas: number;
  ultimoErro: string | null;
  tipoFalha: string | null;
  tentativas: number;
}

export interface CampoPagina {
  nome: string;
  valor: string | null;
  confianca: number;
  abaixoDoLimiar: boolean;
}

/** Página já reconhecida. `indice` é a posição na TAREFA (1..N, somando os documentos em ordem). */
export interface PaginaPronta {
  indice: number;
  numero: number;
  confianca: number | null;
  previa: string | null;
  campos: CampoPagina[];
}

export interface CampoPendente {
  id: string;
  tarefaId: string;
  nome: string;
  valor: string | null;
  confianca: number;
  pagina: number;
}

export interface Andamento {
  pendentes: number;
  emProcessamento: number;
  paginasUltimos5Min: number;
}

/** Tudo que o MS-C lê do banco. A implementação real (Prisma) fica em eventos/fonte-prisma.ts. */
export interface FonteDados {
  tarefaDoDono(donoId: string, tarefaId: string): Promise<TarefaSnap | null>;
  tarefasPorIds(ids: string[]): Promise<TarefaSnap[]>;
  /** Tarefas ativas do cliente + as `conhecidas` (para enxergar a transição final). */
  tarefasDoCliente(donoId: string, conhecidas: string[]): Promise<TarefaSnap[]>;
  /** Páginas concluídas da tarefa com `indice` > apos. */
  paginasProntas(tarefaId: string, apos: number): Promise<PaginaPronta[]>;
  camposPendentes(donoId: string): Promise<CampoPendente[]>;
  andamento(donoId: string): Promise<Andamento>;
}

/** Valida a credencial no handshake e depois, periodicamente, enquanto a conexão estiver aberta. */
export interface ResolvedorIdentidade {
  resolver(req: Pick<IncomingMessage, "headers">): Promise<Identidade | null>;
  aindaValida(identidade: Identidade, req: Pick<IncomingMessage, "headers">): Promise<boolean>;
}

export type Mensagem = { evento: string; [campo: string]: unknown };
