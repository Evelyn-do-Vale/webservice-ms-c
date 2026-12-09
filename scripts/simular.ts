// Simulador de processamento — SÓ PARA DEMONSTRAÇÃO ISOLADA do MS-C.
//
// O MS-C só LÊ o banco; quem cria e processa tarefas é o MS-A. Para demonstrar o MS-C sozinho
// (seção 13 do RFP: cada serviço é avaliado isoladamente), este script faz o papel do MS-A:
// cria usuários, chaves e uma tarefa, e vai concluindo as páginas aos poucos, gravando no banco
// o mesmo que o processador do MS-A gravaria. NÃO faz parte do serviço.
//
//   npm run simular
//   (isolado, do lado de fora do Docker: DATABASE_URL=postgresql://ws11:ws11@localhost:5434/ws11_ocr?schema=public)
import { gerarChave } from "../src/lib/chaves";
import { prisma } from "../src/lib/prisma";

const DONO = "00000000-0000-4000-8000-000000000001"; // papel user
const REVISOR = "00000000-0000-4000-8000-000000000002"; // papel revisor, dono da tarefa simulada
const PAGINAS = Number(process.env.SIM_PAGINAS ?? 6);
const INTERVALO_MS = Number(process.env.SIM_INTERVALO_MS ?? 3000);
const ESPERA_MS = Number(process.env.SIM_ESPERA_MS ?? 15000);
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function criarChave(donoId: string): Promise<string> {
  const c = gerarChave();
  await prisma.chaveApi.create({ data: { donoId, hash: c.hash, prefixo: c.prefixo, escopo: "LEITURA" } });
  return c.valorCompleto;
}

async function main() {
  await prisma.user.upsert({
    where: { id: DONO },
    update: {},
    create: { id: DONO, name: "Cliente de Demonstração", email: "demo@ws11.local", papel: "user" },
  });
  await prisma.user.upsert({
    where: { id: REVISOR },
    update: {},
    create: { id: REVISOR, name: "Revisor de Demonstração", email: "revisor@ws11.local", papel: "revisor" },
  });
  const chaveDono = await criarChave(DONO);
  const chaveRevisor = await criarChave(REVISOR);

  const documento = await prisma.documento.create({
    data: {
      donoId: REVISOR,
      nomeOriginal: "simulacao.pdf",
      tipoMime: "application/pdf",
      tamanhoBytes: 1000,
      caminhoArquivo: "uploads/simulacao.pdf",
      hashArquivo: `simulacao-${Date.now()}`,
      paginas: { create: Array.from({ length: PAGINAS }, (_, i) => ({ numero: i + 1, largura: 612, altura: 792 })) },
    },
    include: { paginas: { orderBy: { numero: "asc" } } },
  });
  const tarefa = await prisma.tarefa.create({
    data: {
      donoId: REVISOR,
      idioma: "pt-BR",
      paginasTotal: PAGINAS,
      documentos: { create: [{ documentoId: documento.id, ordem: 0 }] },
    },
  });

  /* eslint-disable no-console */
  console.log(`
Tarefa simulada criada (PENDENTE, ${PAGINAS} páginas): ${tarefa.id}

Em OUTRO terminal, dentro do MS-C, conecte-se (você tem ${ESPERA_MS / 1000} s):

  node scripts/cliente.mjs ${chaveRevisor} tarefa:${tarefa.id} cliente:${REVISOR} andamento revisao:${REVISOR}

Para ver a autorização por canal, com a chave de um cliente SEM o papel de revisor:

  node scripts/cliente.mjs ${chaveDono} tarefa:${tarefa.id}        (-> canal_inexistente: a tarefa não é dele)
  node scripts/cliente.mjs ${chaveDono} revisao:${DONO}            (-> proibido: exige o papel revisor)
`);
  await dormir(ESPERA_MS);

  console.log("Iniciando o processamento simulado...");
  const inicio = Date.now();
  await prisma.tarefa.update({ where: { id: tarefa.id }, data: { estado: "PROCESSANDO", iniciadoEm: new Date(), tentativasCount: 1 } });
  const tentativa = await prisma.tentativa.create({ data: { tarefaId: tarefa.id, sequencial: 1 } });

  let haCampoDuvidoso = false;
  for (const pagina of documento.paginas) {
    await dormir(INTERVALO_MS);
    const confianca = 0.85 + Math.random() * 0.12;
    const campos =
      pagina.numero === 2
        ? [
            { nome: "cnpj", valorExtraido: "12.345.678/OOO1-95", confianca: 0.58, abaixoDoLimiar: true },
            { nome: "valor_total", valorExtraido: "R$ 1.250,00", confianca: 0.93, abaixoDoLimiar: false },
          ]
        : [];
    if (campos.some((c) => c.abaixoDoLimiar)) haCampoDuvidoso = true;

    await prisma.$transaction([
      prisma.pagina.update({
        where: { id: pagina.id },
        data: {
          estado: "CONCLUIDA",
          textoBruto: `[simulação] Página ${pagina.numero} de ${PAGINAS}: NOTA FISCAL DE SERVICOS ELETRONICA — No ${String(pagina.numero).padStart(7, "0")}`,
          confiancaMedia: confianca,
          processadaEm: new Date(),
          ...(campos.length > 0 ? { campos: { create: campos } } : {}),
        },
      }),
      prisma.tarefa.update({ where: { id: tarefa.id }, data: { paginasConcluidas: { increment: 1 } } }),
    ]);
    console.log(`página ${pagina.numero}/${PAGINAS} concluída`);
  }

  await prisma.tarefa.update({
    where: { id: tarefa.id },
    data: { estado: haCampoDuvidoso ? "CONCLUIDO_COM_REVISAO_PENDENTE" : "CONCLUIDO", concluidoEm: new Date() },
  });
  await prisma.tentativa.update({ where: { id: tentativa.id }, data: { encerradaEm: new Date(), duracaoMs: Date.now() - inicio } });
  console.log(`Tarefa ${haCampoDuvidoso ? "concluída com revisão pendente" : "concluída"}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
