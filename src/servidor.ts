import http from "node:http";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { Hub, type Conexao } from "./hub";
import { Observador } from "./eventos/observador";
import { relogioPadrao } from "./eventos/mensagens";
import type { FonteDados, ResolvedorIdentidade } from "./tipos";

export interface OpcoesServidor {
  pollMs: number;
  revalidarMs: number;
  heartbeatMs: number;
  maxCanais: number;
  maxPayloadBytes: number;
}

const PADRAO: OpcoesServidor = { pollMs: 1000, revalidarMs: 3000, heartbeatMs: 30000, maxCanais: 50, maxPayloadBytes: 8192 };

/**
 * Monta o servidor HTTP + WebSocket. Recebe a identidade e a fonte de dados por injeção — em
 * produção são as de Prisma (main.ts); nos testes são falsas, o que permite exercitar todo o
 * protocolo sem banco.
 */
export function criarServidor(
  deps: { resolvedor: ResolvedorIdentidade; fonte: FonteDados },
  opcoesParciais: Partial<OpcoesServidor> = {}
) {
  const opcoes = { ...PADRAO, ...opcoesParciais };
  const hub = new Hub(deps.fonte, { maxCanais: opcoes.maxCanais });
  const observador = new Observador(hub, deps.fonte, { pollMs: opcoes.pollMs });

  const servidor = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/saude") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ status: "ok" }));
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ erro: "nao_encontrado" }));
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: opcoes.maxPayloadBytes });

  function recusar(socket: Duplex, status: string): void {
    // Recusa ANTES do upgrade (seção 7.2): o cliente recebe um HTTP comum e nenhuma conexão WebSocket existe.
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }

  servidor.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => undefined);
    void (async () => {
      const caminho = (req.url ?? "/").split("?")[0];
      if (caminho !== "/" && caminho !== "/ws") return recusar(socket, "404 Not Found");

      let identidade;
      try {
        identidade = await deps.resolvedor.resolver(req);
      } catch {
        return recusar(socket, "503 Service Unavailable");
      }
      if (!identidade) return recusar(socket, "401 Unauthorized");

      wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
        const c: Conexao = hub.adicionar(ws, identidade, req, ws);
        hub.enviar(c, { evento: "conectado", donoId: identidade.donoId, papel: identidade.papel, via: identidade.via, em: relogioPadrao() });
        ws.on("message", (dados) => void hub.tratarMensagem(c, dados.toString()));
        ws.on("pong", () => {
          c.vivo = true;
        });
        ws.on("close", () => hub.remover(c));
        ws.on("error", () => hub.remover(c));
      });
    })();
  });

  /** Confere de novo a credencial de cada conexão aberta; revogada/encerrada derruba a conexão. */
  async function revalidarAgora(): Promise<void> {
    for (const c of [...hub.conexoes]) {
      let valida = true;
      try {
        valida = await deps.resolvedor.aindaValida(c.identidade, c.req);
      } catch {
        valida = true; // erro de leitura não derruba ninguém; a próxima rodada tenta de novo
      }
      if (!valida) {
        hub.enviar(c, { evento: "encerrado", motivo: "credencial_revogada", em: relogioPadrao() });
        c.socket.close(4401, "credencial_revogada");
        hub.remover(c);
      }
    }
  }

  let timerRevalidar: ReturnType<typeof setInterval> | undefined;
  let timerHeartbeat: ReturnType<typeof setInterval> | undefined;

  function iniciar(): void {
    observador.iniciar();
    if (opcoes.revalidarMs > 0) timerRevalidar = setInterval(() => void revalidarAgora(), opcoes.revalidarMs);
    if (opcoes.heartbeatMs > 0) {
      timerHeartbeat = setInterval(() => {
        for (const c of hub.conexoes) {
          if (!c.vivo) {
            c.ws?.terminate();
            hub.remover(c);
            continue;
          }
          c.vivo = false;
          c.ws?.ping();
        }
      }, opcoes.heartbeatMs);
    }
  }

  async function parar(): Promise<void> {
    observador.parar();
    if (timerRevalidar) clearInterval(timerRevalidar);
    if (timerHeartbeat) clearInterval(timerHeartbeat);
    for (const c of hub.conexoes) c.ws?.terminate();
    wss.close();
    await new Promise<void>((resolve) => servidor.close(() => resolve()));
  }

  return { http: servidor, hub, observador, iniciar, parar, revalidarAgora };
}
