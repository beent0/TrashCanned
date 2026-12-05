-- AlterTable
ALTER TABLE "core"."sensores" ADD COLUMN     "associado_em" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "monitorizacao"."copia_contentores" ADD COLUMN     "correcao_pp" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "sensor_associado_em" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "monitorizacao"."leituras" ADD COLUMN     "nivel_medido" DECIMAL(5,2) NOT NULL;

