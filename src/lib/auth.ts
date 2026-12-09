import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "./prisma";

// Seção 5.2 do RFP: "MS-B e MS-C não expõem rotas de autenticação: resolvem
// a sessão a partir do cookie ou validam a chave de API, consultando o
// banco via Prisma." Por isso esta config é praticamente idêntica à do
// MS-A (mesmo `additionalFields.papel`, mesma janela de sessão) — mas aqui
// ela só é usada para `auth.api.getSession()`, nunca montada como rota
// HTTP. O valor de BETTER_AUTH_SECRET precisa ser o mesmo dos dois lados
// quando os serviços compartilham o mesmo Postgres, senão a validação do
// cookie de sessão falha.
export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  // Os ids de TODAS as tabelas são `uuid` no Postgres (seção 9 do RFP). Sem esta
  // opção o BetterAuth gera ids de 32 letras/números, que o Postgres recusa
  // (`Error creating UUID, invalid character`) no cadastro e no login. Com "uuid"
  // e o adapter do Prisma/Postgres, a lib não gera o id: quem gera é o
  // `@default(uuid())` do schema.
  advanced: {
    database: {
      generateId: "uuid",
    },
  },
  emailAndPassword: {
    enabled: true,
  },
  user: {
    additionalFields: {
      papel: {
        type: "string",
        defaultValue: "user",
        input: false,
      },
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
});
