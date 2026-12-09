import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth";
import { hashChave } from "./chaves";
import { prisma } from "./prisma";
import type { Identidade, Papel, ResolvedorIdentidade } from "../tipos";

// Seção 5.2: o MS-C não expõe cadastro nem login. Só RESOLVE a credencial consultando o mesmo
// Postgres: chave de API (Authorization: Bearer) ou cookie de sessão do BetterAuth.
export const resolvedorPrisma: ResolvedorIdentidade = {
  async resolver(req) {
    const cabecalho = req.headers.authorization;
    if (cabecalho?.startsWith("Bearer ")) {
      const chave = await prisma.chaveApi.findUnique({
        where: { hash: hashChave(cabecalho.slice("Bearer ".length).trim()) },
        include: { dono: true },
      });
      if (!chave || !chave.ativa) return null;
      prisma.chaveApi.update({ where: { id: chave.id }, data: { ultimoUsoEm: new Date() } }).catch(() => undefined);
      const identidade: Identidade = {
        donoId: chave.donoId,
        papel: chave.dono.papel as Papel,
        via: "chave",
        chaveId: chave.id,
      };
      return identidade;
    }

    const sessao = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!sessao) return null;
    const papel = ((sessao.user as unknown as { papel?: Papel }).papel ?? "user") as Papel;
    return { donoId: sessao.user.id, papel, via: "sessao" };
  },

  async aindaValida(identidade, req) {
    if (identidade.via === "chave") {
      const chave = await prisma.chaveApi.findUnique({ where: { id: identidade.chaveId ?? "" }, select: { ativa: true } });
      return !!chave?.ativa; // revogada = ativa false
    }
    const sessao = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    return !!sessao && sessao.user.id === identidade.donoId; // sign-out apaga a sessão no banco
  },
};
