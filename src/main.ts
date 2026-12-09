import { env } from "./config/env";
import { fontePrisma } from "./eventos/fonte-prisma";
import { resolvedorPrisma } from "./lib/identidade-prisma";
import { criarServidor } from "./servidor";

const servidor = criarServidor(
  { resolvedor: resolvedorPrisma, fonte: fontePrisma },
  {
    pollMs: env.pollMs,
    revalidarMs: env.revalidarMs,
    heartbeatMs: env.heartbeatMs,
    maxCanais: env.maxCanaisPorConexao,
    maxPayloadBytes: env.maxPayloadBytes,
  }
);

servidor.http.listen(env.port, () => {
  servidor.iniciar();
  // eslint-disable-next-line no-console
  console.log(`MS-C (WebSocket) ouvindo na porta ${env.port} — ws://localhost:${env.port}`);
});

for (const sinal of ["SIGINT", "SIGTERM"] as const) {
  process.on(sinal, () => {
    void servidor.parar().then(() => process.exit(0));
  });
}
