import crypto from "node:crypto";

// A chave nunca é armazenada em claro (seção 5.3 do RFP) — só o hash.
// SHA-256 é suficiente aqui porque a chave já é um segredo de alta entropia
// gerado por nós (32 bytes aleatórios), diferente de uma senha escolhida
// por humano — não precisa de um KDF lento como bcrypt/scrypt.

const PREFIXO_TAMANHO = 8;

export function gerarChave(): { valorCompleto: string; prefixo: string; hash: string } {
  const valorCompleto = `ws11_${crypto.randomBytes(32).toString("base64url")}`;
  const prefixo = valorCompleto.slice(0, PREFIXO_TAMANHO);
  const hash = hashChave(valorCompleto);
  return { valorCompleto, prefixo, hash };
}

export function hashChave(valor: string): string {
  return crypto.createHash("sha256").update(valor).digest("hex");
}
