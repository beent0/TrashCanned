-- AlterTable
ALTER TABLE "core"."sensores" ADD COLUMN     "associado_em" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "monitorizacao"."copia_contentores" ADD COLUMN     "correcao_pp" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "sensor_associado_em" TIMESTAMPTZ;

-- AlterTable: existing readings had no correction, so measured = stored level
ALTER TABLE "monitorizacao"."leituras" ADD COLUMN     "nivel_medido" DECIMAL(5,2);
UPDATE "monitorizacao"."leituras" SET "nivel_medido" = "nivel_enchimento";
ALTER TABLE "monitorizacao"."leituras" ALTER COLUMN "nivel_medido" SET NOT NULL;
