-- CreateEnum
CREATE TYPE "Papel" AS ENUM ('user', 'revisor');

-- CreateEnum
CREATE TYPE "EstadoTarefa" AS ENUM ('PENDENTE', 'PROCESSANDO', 'CONCLUIDO', 'CONCLUIDO_COM_REVISAO_PENDENTE', 'FALHO', 'FALHO_DEFINITIVO', 'EXPIRADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "EstadoPagina" AS ENUM ('PENDENTE', 'PROCESSANDO', 'CONCLUIDA', 'FALHA');

-- CreateEnum
CREATE TYPE "TipoFalha" AS ENUM ('TRANSITORIA', 'PERMANENTE');

-- CreateEnum
CREATE TYPE "TipoBloco" AS ENUM ('PARAGRAFO', 'LINHA', 'PALAVRA', 'TABELA', 'ASSINATURA');

-- CreateEnum
CREATE TYPE "EscopoChave" AS ENUM ('LEITURA', 'LEITURA_ESCRITA');

-- CreateEnum
CREATE TYPE "EventoWebhook" AS ENUM ('TAREFA_CONCLUIDA', 'TAREFA_REVISAO_PENDENTE', 'TAREFA_FALHOU', 'TAREFA_EXPIRADA', 'PAGINA_CONCLUIDA', 'CAMPO_REVISADO');

-- CreateTable
CREATE TABLE "user" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "papel" "Papel" NOT NULL DEFAULT 'user',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "token" TEXT NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account" (
    "id" UUID NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification" (
    "id" UUID NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3),

    CONSTRAINT "verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Documento" (
    "id" UUID NOT NULL,
    "donoId" UUID NOT NULL,
    "nomeOriginal" TEXT NOT NULL,
    "tipoMime" TEXT NOT NULL,
    "tamanhoBytes" INTEGER NOT NULL,
    "resolucaoLargura" INTEGER,
    "resolucaoAltura" INTEGER,
    "caminhoArquivo" TEXT NOT NULL,
    "hashArquivo" TEXT NOT NULL,
    "tipoClassificado" TEXT,
    "confiancaTipo" DOUBLE PRECISION,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3),

    CONSTRAINT "Documento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pagina" (
    "id" UUID NOT NULL,
    "documentoId" UUID NOT NULL,
    "numero" INTEGER NOT NULL,
    "largura" INTEGER NOT NULL,
    "altura" INTEGER NOT NULL,
    "estado" "EstadoPagina" NOT NULL DEFAULT 'PENDENTE',
    "textoBruto" TEXT,
    "confiancaMedia" DOUBLE PRECISION,
    "processadaEm" TIMESTAMP(3),

    CONSTRAINT "Pagina_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bloco" (
    "id" UUID NOT NULL,
    "paginaId" UUID NOT NULL,
    "tipo" "TipoBloco" NOT NULL,
    "texto" TEXT NOT NULL,
    "confianca" DOUBLE PRECISION NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "largura" DOUBLE PRECISION NOT NULL,
    "altura" DOUBLE PRECISION NOT NULL,
    "ordemLeitura" INTEGER NOT NULL,

    CONSTRAINT "Bloco_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Gabarito" (
    "id" UUID NOT NULL,
    "donoId" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "tipoDocumento" TEXT NOT NULL,
    "limiarConfiancaPadrao" DOUBLE PRECISION NOT NULL DEFAULT 0.75,
    "camposEsperados" JSONB NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Gabarito_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tarefa" (
    "id" UUID NOT NULL,
    "donoId" UUID NOT NULL,
    "estado" "EstadoTarefa" NOT NULL DEFAULT 'PENDENTE',
    "idioma" TEXT NOT NULL,
    "gabaritoId" UUID,
    "paginasTotal" INTEGER NOT NULL DEFAULT 0,
    "paginasConcluidas" INTEGER NOT NULL DEFAULT 0,
    "tentativasCount" INTEGER NOT NULL DEFAULT 0,
    "ultimoErro" TEXT,
    "tipoFalha" "TipoFalha",
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "iniciadoEm" TIMESTAMP(3),
    "concluidoEm" TIMESTAMP(3),

    CONSTRAINT "Tarefa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TarefaDocumento" (
    "id" UUID NOT NULL,
    "tarefaId" UUID NOT NULL,
    "documentoId" UUID NOT NULL,
    "ordem" INTEGER NOT NULL,

    CONSTRAINT "TarefaDocumento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampoExtraido" (
    "id" UUID NOT NULL,
    "paginaId" UUID NOT NULL,
    "gabaritoId" UUID,
    "nome" TEXT NOT NULL,
    "valorExtraido" TEXT,
    "valorRevisado" TEXT,
    "confianca" DOUBLE PRECISION NOT NULL,
    "abaixoDoLimiar" BOOLEAN NOT NULL DEFAULT false,
    "revisadoPor" TEXT,
    "revisadoEm" TIMESTAMP(3),
    "x" DOUBLE PRECISION,
    "y" DOUBLE PRECISION,
    "largura" DOUBLE PRECISION,
    "altura" DOUBLE PRECISION,

    CONSTRAINT "CampoExtraido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tentativa" (
    "id" UUID NOT NULL,
    "tarefaId" UUID NOT NULL,
    "sequencial" INTEGER NOT NULL,
    "iniciadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "encerradaEm" TIMESTAMP(3),
    "erro" TEXT,
    "duracaoMs" INTEGER,

    CONSTRAINT "Tentativa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChaveApi" (
    "id" UUID NOT NULL,
    "donoId" UUID NOT NULL,
    "hash" TEXT NOT NULL,
    "prefixo" TEXT NOT NULL,
    "escopo" "EscopoChave" NOT NULL DEFAULT 'LEITURA',
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "ultimoUsoEm" TIMESTAMP(3),
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revogadaEm" TIMESTAMP(3),
    "revogadaPor" TEXT,

    CONSTRAINT "ChaveApi_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AcessoDocumento" (
    "id" UUID NOT NULL,
    "documentoId" UUID NOT NULL,
    "donoId" UUID NOT NULL,
    "chaveId" UUID,
    "acessadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AcessoDocumento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Webhook" (
    "id" UUID NOT NULL,
    "donoId" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "eventos" "EventoWebhook"[],
    "segredo" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Webhook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EntregaWebhook" (
    "id" UUID NOT NULL,
    "webhookId" UUID NOT NULL,
    "evento" "EventoWebhook" NOT NULL,
    "recursoId" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "tentativa" INTEGER NOT NULL,
    "codigoResposta" INTEGER,
    "corpoResposta" TEXT,
    "duracaoMs" INTEGER,
    "entregueEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EntregaWebhook_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "session_token_key" ON "session"("token");

-- CreateIndex
CREATE INDEX "Documento_donoId_idx" ON "Documento"("donoId");

-- CreateIndex
CREATE INDEX "Pagina_estado_idx" ON "Pagina"("estado");

-- CreateIndex
CREATE UNIQUE INDEX "Pagina_documentoId_numero_key" ON "Pagina"("documentoId", "numero");

-- CreateIndex
CREATE INDEX "Bloco_paginaId_idx" ON "Bloco"("paginaId");

-- CreateIndex
CREATE INDEX "Gabarito_donoId_idx" ON "Gabarito"("donoId");

-- CreateIndex
CREATE INDEX "Tarefa_donoId_idx" ON "Tarefa"("donoId");

-- CreateIndex
CREATE INDEX "Tarefa_estado_idx" ON "Tarefa"("estado");

-- CreateIndex
CREATE UNIQUE INDEX "TarefaDocumento_tarefaId_documentoId_key" ON "TarefaDocumento"("tarefaId", "documentoId");

-- CreateIndex
CREATE INDEX "CampoExtraido_paginaId_idx" ON "CampoExtraido"("paginaId");

-- CreateIndex
CREATE INDEX "CampoExtraido_abaixoDoLimiar_idx" ON "CampoExtraido"("abaixoDoLimiar");

-- CreateIndex
CREATE INDEX "Tentativa_tarefaId_idx" ON "Tentativa"("tarefaId");

-- CreateIndex
CREATE UNIQUE INDEX "ChaveApi_hash_key" ON "ChaveApi"("hash");

-- CreateIndex
CREATE INDEX "ChaveApi_donoId_idx" ON "ChaveApi"("donoId");

-- CreateIndex
CREATE INDEX "AcessoDocumento_documentoId_idx" ON "AcessoDocumento"("documentoId");

-- CreateIndex
CREATE INDEX "Webhook_donoId_idx" ON "Webhook"("donoId");

-- CreateIndex
CREATE INDEX "EntregaWebhook_webhookId_idx" ON "EntregaWebhook"("webhookId");

-- CreateIndex
CREATE INDEX "EntregaWebhook_recursoId_idx" ON "EntregaWebhook"("recursoId");

-- CreateIndex
CREATE UNIQUE INDEX "EntregaWebhook_webhookId_evento_recursoId_tentativa_key" ON "EntregaWebhook"("webhookId", "evento", "recursoId", "tentativa");

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account" ADD CONSTRAINT "account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Documento" ADD CONSTRAINT "Documento_donoId_fkey" FOREIGN KEY ("donoId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pagina" ADD CONSTRAINT "Pagina_documentoId_fkey" FOREIGN KEY ("documentoId") REFERENCES "Documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bloco" ADD CONSTRAINT "Bloco_paginaId_fkey" FOREIGN KEY ("paginaId") REFERENCES "Pagina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gabarito" ADD CONSTRAINT "Gabarito_donoId_fkey" FOREIGN KEY ("donoId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tarefa" ADD CONSTRAINT "Tarefa_donoId_fkey" FOREIGN KEY ("donoId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tarefa" ADD CONSTRAINT "Tarefa_gabaritoId_fkey" FOREIGN KEY ("gabaritoId") REFERENCES "Gabarito"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TarefaDocumento" ADD CONSTRAINT "TarefaDocumento_tarefaId_fkey" FOREIGN KEY ("tarefaId") REFERENCES "Tarefa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TarefaDocumento" ADD CONSTRAINT "TarefaDocumento_documentoId_fkey" FOREIGN KEY ("documentoId") REFERENCES "Documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampoExtraido" ADD CONSTRAINT "CampoExtraido_paginaId_fkey" FOREIGN KEY ("paginaId") REFERENCES "Pagina"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampoExtraido" ADD CONSTRAINT "CampoExtraido_gabaritoId_fkey" FOREIGN KEY ("gabaritoId") REFERENCES "Gabarito"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tentativa" ADD CONSTRAINT "Tentativa_tarefaId_fkey" FOREIGN KEY ("tarefaId") REFERENCES "Tarefa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChaveApi" ADD CONSTRAINT "ChaveApi_donoId_fkey" FOREIGN KEY ("donoId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcessoDocumento" ADD CONSTRAINT "AcessoDocumento_documentoId_fkey" FOREIGN KEY ("documentoId") REFERENCES "Documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcessoDocumento" ADD CONSTRAINT "AcessoDocumento_donoId_fkey" FOREIGN KEY ("donoId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Webhook" ADD CONSTRAINT "Webhook_donoId_fkey" FOREIGN KEY ("donoId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntregaWebhook" ADD CONSTRAINT "EntregaWebhook_webhookId_fkey" FOREIGN KEY ("webhookId") REFERENCES "Webhook"("id") ON DELETE CASCADE ON UPDATE CASCADE;
