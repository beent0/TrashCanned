-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "core";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "monitorizacao";

-- CreateEnum
CREATE TYPE "core"."utilizador_role" AS ENUM ('ADMIN', 'SUPERVISOR', 'OPERADOR', 'TECNICO');

-- CreateEnum
CREATE TYPE "core"."rota_estado" AS ENUM ('GERADA', 'APROVADA', 'EM_CURSO', 'CONCLUIDA');

-- CreateEnum
CREATE TYPE "core"."sensor_tipo" AS ENUM ('VOLUME');

-- CreateEnum
CREATE TYPE "core"."sensor_estado" AS ENUM ('FUNCIONAL', 'AVARIADO');

-- CreateEnum
CREATE TYPE "monitorizacao"."alerta_tipo" AS ENUM ('CONTENTOR_QUASE_CHEIO', 'CONTENTOR_CHEIO', 'SENSOR_SEM_COMUNICACAO');

-- CreateEnum
CREATE TYPE "monitorizacao"."alerta_estado" AS ENUM ('ATIVO', 'RECONHECIDO', 'RESOLVIDO');

-- CreateTable
CREATE TABLE "core"."empresas" (
    "id" SERIAL NOT NULL,
    "nome" VARCHAR(120) NOT NULL,

    CONSTRAINT "empresas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."utilizadores" (
    "id" SERIAL NOT NULL,
    "nome" VARCHAR(120) NOT NULL,
    "email" VARCHAR(160) NOT NULL,
    "password_hash" VARCHAR(100) NOT NULL,
    "role" "core"."utilizador_role" NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "empresa_id" INTEGER,
    "criado_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "utilizadores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."auditoria" (
    "id" BIGSERIAL NOT NULL,
    "utilizador_id" INTEGER NOT NULL,
    "acao" VARCHAR(60) NOT NULL,
    "entidade" VARCHAR(40) NOT NULL,
    "entidade_id" VARCHAR(40) NOT NULL,
    "data" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."depositos" (
    "id" SERIAL NOT NULL,
    "nome" VARCHAR(80) NOT NULL,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,

    CONSTRAINT "depositos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."rotas" (
    "id" SERIAL NOT NULL,
    "data" DATE NOT NULL,
    "estado" "core"."rota_estado" NOT NULL DEFAULT 'GERADA',
    "deposito_id" INTEGER NOT NULL,
    "supervisor_id" INTEGER,
    "operador_id" INTEGER,
    "otimizada" BOOLEAN NOT NULL DEFAULT false,
    "distancia_estimada_km" DECIMAL(6,2) NOT NULL,
    "duracao_estimada_min" INTEGER,
    "hora_inicio" TIMESTAMPTZ,
    "hora_fim" TIMESTAMPTZ,

    CONSTRAINT "rotas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."contentores" (
    "id" VARCHAR(30) NOT NULL,
    "zona" VARCHAR(80) NOT NULL,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "capacidade_l" DECIMAL(8,1) NOT NULL,
    "limiar_aviso" DECIMAL(5,2) NOT NULL DEFAULT 80,
    "limiar_critico" DECIMAL(5,2) NOT NULL DEFAULT 95,
    "ultima_recolha" TIMESTAMPTZ,

    CONSTRAINT "contentores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."paragens" (
    "id" SERIAL NOT NULL,
    "rota_id" INTEGER NOT NULL,
    "contentor_id" VARCHAR(30) NOT NULL,
    "ordem" INTEGER NOT NULL,

    CONSTRAINT "paragens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."recolhas" (
    "id" SERIAL NOT NULL,
    "paragem_id" INTEGER NOT NULL,
    "operador_id" INTEGER NOT NULL,
    "data_hora" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "observacoes" TEXT,

    CONSTRAINT "recolhas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."sensores" (
    "id" VARCHAR(30) NOT NULL,
    "tipo" "core"."sensor_tipo" NOT NULL DEFAULT 'VOLUME',
    "contentor_id" VARCHAR(30),
    "estado" "core"."sensor_estado" NOT NULL DEFAULT 'FUNCIONAL',
    "ultima_calibracao" TIMESTAMPTZ,

    CONSTRAINT "sensores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."calibracoes" (
    "id" SERIAL NOT NULL,
    "sensor_id" VARCHAR(30) NOT NULL,
    "tecnico_id" INTEGER NOT NULL,
    "data" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leitura_referencia" DECIMAL(5,2) NOT NULL,
    "correcao_pp" DECIMAL(5,2) NOT NULL,
    "observacoes" TEXT,
    "novo_estado" "core"."sensor_estado" NOT NULL,

    CONSTRAINT "calibracoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitorizacao"."copia_contentores" (
    "contentor_id" VARCHAR(30) NOT NULL,
    "sensor_id" VARCHAR(30),
    "zona" VARCHAR(80) NOT NULL,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "limiar_aviso" DECIMAL(5,2) NOT NULL,
    "limiar_critico" DECIMAL(5,2) NOT NULL,
    "nivel_atual" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "ultima_comunicacao" TIMESTAMPTZ,
    "atualizado_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "copia_contentores_pkey" PRIMARY KEY ("contentor_id")
);

-- CreateTable
CREATE TABLE "monitorizacao"."leituras" (
    "id" BIGSERIAL NOT NULL,
    "sensor_id" VARCHAR(30) NOT NULL,
    "contentor_id" VARCHAR(30) NOT NULL,
    "nivel_enchimento" DECIMAL(5,2) NOT NULL,
    "data_hora" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "leituras_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitorizacao"."alertas" (
    "id" SERIAL NOT NULL,
    "contentor_id" VARCHAR(30) NOT NULL,
    "sensor_id" VARCHAR(30),
    "tipo" "monitorizacao"."alerta_tipo" NOT NULL,
    "estado" "monitorizacao"."alerta_estado" NOT NULL DEFAULT 'ATIVO',
    "data" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "descricao" TEXT NOT NULL,
    "reconhecido_por_id" INTEGER,
    "resolvido_por_id" INTEGER,

    CONSTRAINT "alertas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "empresas_nome_key" ON "core"."empresas"("nome");

-- CreateIndex
CREATE UNIQUE INDEX "utilizadores_email_key" ON "core"."utilizadores"("email");

-- CreateIndex
CREATE UNIQUE INDEX "paragens_rota_id_ordem_key" ON "core"."paragens"("rota_id", "ordem");

-- CreateIndex
CREATE UNIQUE INDEX "recolhas_paragem_id_key" ON "core"."recolhas"("paragem_id");

-- CreateIndex
CREATE UNIQUE INDEX "sensores_contentor_id_key" ON "core"."sensores"("contentor_id");

-- CreateIndex
CREATE INDEX "leituras_contentor_id_data_hora_idx" ON "monitorizacao"."leituras"("contentor_id", "data_hora" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "leituras_sensor_id_data_hora_key" ON "monitorizacao"."leituras"("sensor_id", "data_hora");

-- AddForeignKey
ALTER TABLE "core"."utilizadores" ADD CONSTRAINT "utilizadores_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "core"."empresas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."auditoria" ADD CONSTRAINT "auditoria_utilizador_id_fkey" FOREIGN KEY ("utilizador_id") REFERENCES "core"."utilizadores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."rotas" ADD CONSTRAINT "rotas_deposito_id_fkey" FOREIGN KEY ("deposito_id") REFERENCES "core"."depositos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."rotas" ADD CONSTRAINT "rotas_supervisor_id_fkey" FOREIGN KEY ("supervisor_id") REFERENCES "core"."utilizadores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."rotas" ADD CONSTRAINT "rotas_operador_id_fkey" FOREIGN KEY ("operador_id") REFERENCES "core"."utilizadores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."paragens" ADD CONSTRAINT "paragens_rota_id_fkey" FOREIGN KEY ("rota_id") REFERENCES "core"."rotas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."paragens" ADD CONSTRAINT "paragens_contentor_id_fkey" FOREIGN KEY ("contentor_id") REFERENCES "core"."contentores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."recolhas" ADD CONSTRAINT "recolhas_paragem_id_fkey" FOREIGN KEY ("paragem_id") REFERENCES "core"."paragens"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."recolhas" ADD CONSTRAINT "recolhas_operador_id_fkey" FOREIGN KEY ("operador_id") REFERENCES "core"."utilizadores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."sensores" ADD CONSTRAINT "sensores_contentor_id_fkey" FOREIGN KEY ("contentor_id") REFERENCES "core"."contentores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."calibracoes" ADD CONSTRAINT "calibracoes_sensor_id_fkey" FOREIGN KEY ("sensor_id") REFERENCES "core"."sensores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."calibracoes" ADD CONSTRAINT "calibracoes_tecnico_id_fkey" FOREIGN KEY ("tecnico_id") REFERENCES "core"."utilizadores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitorizacao"."leituras" ADD CONSTRAINT "leituras_contentor_id_fkey" FOREIGN KEY ("contentor_id") REFERENCES "monitorizacao"."copia_contentores"("contentor_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitorizacao"."alertas" ADD CONSTRAINT "alertas_contentor_id_fkey" FOREIGN KEY ("contentor_id") REFERENCES "monitorizacao"."copia_contentores"("contentor_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Restrições CHECK definidas no ERD_v2
ALTER TABLE "core"."utilizadores"
  ADD CONSTRAINT "chk_utilizador_operador_empresa"
  CHECK ("role" <> 'OPERADOR' OR "empresa_id" IS NOT NULL);

ALTER TABLE "core"."contentores"
  ADD CONSTRAINT "chk_contentor_limiares"
  CHECK ("limiar_critico" > "limiar_aviso");

-- Utilizadores dedicados por schema (sem password: o serviço migrate define-a a partir do ambiente)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trashcanned_core') THEN
        CREATE ROLE trashcanned_core LOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'monitorizacao_svc') THEN
        CREATE ROLE monitorizacao_svc LOGIN;
    END IF;
END
$$;

ALTER ROLE trashcanned_core SET search_path TO core, public;
ALTER ROLE monitorizacao_svc SET search_path TO monitorizacao, public;

GRANT USAGE, CREATE ON SCHEMA core TO trashcanned_core;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA core TO trashcanned_core;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA core TO trashcanned_core;
ALTER DEFAULT PRIVILEGES IN SCHEMA core GRANT ALL ON TABLES TO trashcanned_core;
ALTER DEFAULT PRIVILEGES IN SCHEMA core GRANT ALL ON SEQUENCES TO trashcanned_core;

GRANT USAGE, CREATE ON SCHEMA monitorizacao TO monitorizacao_svc;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA monitorizacao TO monitorizacao_svc;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA monitorizacao TO monitorizacao_svc;
ALTER DEFAULT PRIVILEGES IN SCHEMA monitorizacao GRANT ALL ON TABLES TO monitorizacao_svc;
ALTER DEFAULT PRIVILEGES IN SCHEMA monitorizacao GRANT ALL ON SEQUENCES TO monitorizacao_svc;