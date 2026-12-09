import { prisma } from "../lib/prisma";
import type { Andamento, CampoPendente, FonteDados, PaginaPronta, TarefaSnap } from "../tipos";

// Única parte do MS-C que conhece o Prisma. Tudo é leitura: o MS-C nunca escreve no domínio.

interface LinhaTarefa {
  id: string;
  donoId: string;
  estado: string;
  paginasTotal: number;
  paginasConcluidas: number;
  ultimoErro: string | null;
  tipoFalha: string | null;
  tentativasCount: number;
}

const paraSnap = (t: LinhaTarefa): TarefaSnap => ({
  id: t.id,
  donoId: t.donoId,
  estado: t.estado,
  paginasTotal: t.paginasTotal,
  paginasConcluidas: t.paginasConcluidas,
  ultimoErro: t.ultimoErro,
  tipoFalha: t.tipoFalha,
  tentativas: t.tentativasCount,
});

interface LinhaCampo {
  nome: string;
  valorExtraido: string | null;
  valorRevisado: string | null;
  confianca: number;
  abaixoDoLimiar: boolean;
}
interface LinhaPagina {
  numero: number;
  estado: string;
  textoBruto: string | null;
  confiancaMedia: number | null;
  campos: LinhaCampo[];
}
interface VinculoComPaginas {
  documento: { paginas: LinhaPagina[] };
}
interface LinhaCampoPendente {
  id: string;
  nome: string;
  valorExtraido: string | null;
  confianca: number;
  pagina: { numero: number; documento: { tarefaDocumentos: { tarefaId: string }[] } };
}

const ATIVAS = ["PENDENTE", "PROCESSANDO"] as const;

export const fontePrisma: FonteDados = {
  async tarefaDoDono(donoId, tarefaId) {
    // Isolamento por cliente: tarefa de outro dono é "não encontrada" (seção 5.4).
    const t = await prisma.tarefa.findFirst({ where: { id: tarefaId, donoId } });
    return t ? paraSnap(t) : null;
  },

  async tarefasPorIds(ids) {
    // Os ids só chegam aqui depois de uma inscrição autorizada por tarefaDoDono().
    const linhas = await prisma.tarefa.findMany({ where: { id: { in: ids } } });
    return linhas.map((t: LinhaTarefa) => paraSnap(t));
  },

  async tarefasDoCliente(donoId, conhecidas) {
    const linhas = await prisma.tarefa.findMany({
      where: { donoId, OR: [{ estado: { in: [...ATIVAS] } }, { id: { in: conhecidas } }] },
      orderBy: { criadoEm: "desc" },
      take: 200,
    });
    return linhas.map((t: LinhaTarefa) => paraSnap(t));
  },

  async paginasProntas(tarefaId, apos) {
    const vinculos = (await prisma.tarefaDocumento.findMany({
      where: { tarefaId },
      orderBy: { ordem: "asc" },
      include: { documento: { include: { paginas: { orderBy: { numero: "asc" }, include: { campos: true } } } } },
    })) as unknown as VinculoComPaginas[];

    // `indice` = posição da página na tarefa: documentos em ordem, páginas em ordem.
    const saida: PaginaPronta[] = [];
    let deslocamento = 0;
    for (const v of vinculos) {
      for (const p of v.documento.paginas) {
        const indice = deslocamento + p.numero;
        if (p.estado === "CONCLUIDA" && indice > apos) {
          saida.push({
            indice,
            numero: p.numero,
            confianca: p.confiancaMedia,
            previa: p.textoBruto ? p.textoBruto.slice(0, 120) : null,
            campos: p.campos.map((c) => ({
              nome: c.nome,
              valor: c.valorRevisado ?? c.valorExtraido,
              confianca: c.confianca,
              abaixoDoLimiar: c.abaixoDoLimiar,
            })),
          });
        }
      }
      deslocamento += v.documento.paginas.length;
    }
    return saida;
  },

  async camposPendentes(donoId): Promise<CampoPendente[]> {
    const linhas = (await prisma.campoExtraido.findMany({
      where: {
        abaixoDoLimiar: true,
        revisadoEm: null,
        pagina: { documento: { tarefaDocumentos: { some: { tarefa: { donoId } } } } },
      },
      include: {
        pagina: { select: { numero: true, documento: { select: { tarefaDocumentos: { select: { tarefaId: true }, take: 1 } } } } },
      },
      orderBy: { id: "asc" },
      take: 200,
    })) as unknown as LinhaCampoPendente[];
    return linhas.map((c) => ({
      id: c.id,
      tarefaId: c.pagina.documento.tarefaDocumentos[0]?.tarefaId ?? "",
      nome: c.nome,
      valor: c.valorExtraido,
      confianca: c.confianca,
      pagina: c.pagina.numero,
    }));
  },

  async andamento(donoId): Promise<Andamento> {
    const desde = new Date(Date.now() - 5 * 60 * 1000);
    const [pendentes, emProcessamento, paginasUltimos5Min] = await Promise.all([
      prisma.tarefa.count({ where: { donoId, estado: "PENDENTE" } }),
      prisma.tarefa.count({ where: { donoId, estado: "PROCESSANDO" } }),
      prisma.pagina.count({
        where: {
          estado: "CONCLUIDA",
          processadaEm: { gte: desde },
          documento: { tarefaDocumentos: { some: { tarefa: { donoId } } } },
        },
      }),
    ]);
    return { pendentes, emProcessamento, paginasUltimos5Min };
  },
};
