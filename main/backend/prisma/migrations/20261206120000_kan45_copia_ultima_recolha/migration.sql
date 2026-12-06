-- AlterTable: readings at or before the last collection never open alerts (KAN-45)
ALTER TABLE "monitorizacao"."copia_contentores" ADD COLUMN     "ultima_recolha" TIMESTAMPTZ;
