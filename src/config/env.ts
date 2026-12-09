function numero(valor: string | undefined, padrao: number): number {
  if (valor === undefined || valor === "") return padrao;
  const n = Number(valor);
  return Number.isFinite(n) ? n : padrao;
}

export const env = {
  port: numero(process.env.PORT, 3002),
  nodeEnv: process.env.NODE_ENV ?? "development",

  // Intervalo da varredura do banco que alimenta os eventos (não há fila: seção 8.1).
  pollMs: numero(process.env.WS_POLL_MS, 1000),
  // De quanto em quanto tempo cada conexão aberta tem a credencial conferida de novo
  // (sessão encerrada / chave revogada derrubam a conexão — seção 5.2).
  revalidarMs: numero(process.env.WS_REVALIDAR_MS, 3000),
  heartbeatMs: numero(process.env.WS_HEARTBEAT_MS, 30000),
  maxCanaisPorConexao: numero(process.env.WS_MAX_CANAIS, 50),
  maxPayloadBytes: numero(process.env.WS_MAX_PAYLOAD_BYTES, 8192),
};
