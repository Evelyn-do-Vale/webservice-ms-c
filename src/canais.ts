import type { FonteDados, Identidade, TarefaSnap } from "./tipos";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CanalParseado = { tipo: "tarefa" | "cliente" | "revisao"; id: string } | { tipo: "andamento" };

/** `tarefa:<uuid>`, `cliente:<uuid>`, `revisao:<uuid>` ou `andamento`. Qualquer outra coisa é inválida. */
export function parseCanal(bruto: unknown): CanalParseado | null {
  if (typeof bruto !== "string") return null;
  if (bruto === "andamento") return { tipo: "andamento" };
  const m = /^(tarefa|cliente|revisao):(.+)$/.exec(bruto);
  if (!m || !UUID.test(m[2])) return null;
  return { tipo: m[1] as "tarefa" | "cliente" | "revisao", id: m[2].toLowerCase() };
}

export function nomeCanal(c: CanalParseado): string {
  return c.tipo === "andamento" ? "andamento" : `${c.tipo}:${c.id}`;
}

export type Autorizacao =
  | { ok: true; tarefa?: TarefaSnap }
  | { ok: false; codigo: "proibido" | "canal_inexistente"; mensagem: string };

const INEXISTENTE: Autorizacao = { ok: false, codigo: "canal_inexistente", mensagem: "Canal inexistente." };

/**
 * Autorização por canal (seção 7.2). Duas regras independentes, como no resto do produto:
 *  - POSSE: canal de recurso alheio responde "canal_inexistente" (igual ao 404 do REST: não
 *    revela que o recurso existe);
 *  - PAPEL: `revisao:` exige o papel `revisor` e responde "proibido" (igual ao 403: é uma
 *    capacidade que o próprio cliente sabe que não tem).
 */
export async function autorizar(
  identidade: Identidade,
  canal: CanalParseado,
  fonte: Pick<FonteDados, "tarefaDoDono">
): Promise<Autorizacao> {
  switch (canal.tipo) {
    case "andamento":
      return { ok: true }; // sempre escopado ao dono da conexão
    case "cliente":
      return canal.id === identidade.donoId ? { ok: true } : INEXISTENTE;
    case "revisao":
      if (identidade.papel !== "revisor") {
        return { ok: false, codigo: "proibido", mensagem: "O canal de revisão exige o papel 'revisor'." };
      }
      return canal.id === identidade.donoId ? { ok: true } : INEXISTENTE;
    case "tarefa": {
      const tarefa = await fonte.tarefaDoDono(identidade.donoId, canal.id);
      return tarefa ? { ok: true, tarefa } : INEXISTENTE;
    }
  }
}
