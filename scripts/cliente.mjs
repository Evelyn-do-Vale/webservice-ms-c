// Cliente de demonstração (seção 7.2: "demonstrável sem interface própria").
//
//   node scripts/cliente.mjs <chave-de-api> <canal> [<canal> ...]
//   ex.: node scripts/cliente.mjs ws11_xxx tarefa:<uuid> cliente:<uuid> andamento
//
// Reconecta sozinho se a conexão cair e se inscreve de novo informando `apos` (a última página
// já vista), para receber o que perdeu durante a queda. Ctrl+C encerra.
import WebSocket from "ws";

const [, , chave, ...canais] = process.argv;
if (!chave || canais.length === 0) {
  console.error("uso: node scripts/cliente.mjs <chave-de-api> <canal> [<canal> ...]");
  process.exit(1);
}
const URL = process.env.WS_URL ?? "ws://localhost:3002";
const ultimaPagina = {};

function mostrar(msg) {
  const hora = new Date().toLocaleTimeString("pt-BR");
  console.log(`[${hora}] ${JSON.stringify(msg)}`);
}

function conectar() {
  const ws = new WebSocket(URL, { headers: { Authorization: `Bearer ${chave}` } });

  ws.on("unexpected-response", (_req, res) => {
    console.error(`conexão recusada: HTTP ${res.statusCode} (credencial inválida?)`);
    process.exit(2);
  });

  ws.on("open", () => {
    console.log(`conectado a ${URL}`);
    for (const canal of canais) {
      const msg = { acao: "inscrever", canal };
      if (ultimaPagina[canal]) msg.apos = ultimaPagina[canal];
      ws.send(JSON.stringify(msg));
    }
  });

  ws.on("message", (dados) => {
    const msg = JSON.parse(dados.toString());
    mostrar(msg);
    // guarda a última página vista de cada tarefa, para pedir só o que falta ao reconectar
    if (msg.tarefaId) {
      const canal = `tarefa:${msg.tarefaId}`;
      const paginas = msg.evento === "tarefa.estado" ? msg.paginas.map((p) => p.pagina) : msg.pagina ? [msg.pagina] : [];
      for (const p of paginas) ultimaPagina[canal] = Math.max(ultimaPagina[canal] ?? 0, p);
    }
  });

  ws.on("close", (codigo) => {
    if (codigo === 4401) {
      console.error("credencial revogada: encerrando.");
      process.exit(3);
    }
    console.log(`conexão encerrada (${codigo}); tentando de novo em 2 s...`);
    setTimeout(conectar, 2000);
  });
  ws.on("error", () => undefined);
}

conectar();
