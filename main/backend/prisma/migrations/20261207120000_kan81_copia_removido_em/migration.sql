-- AlterTable: container removed in core stays as a soft-deleted row, readings and alerts keep their FK (KAN-81)
ALTER TABLE "monitorizacao"."copia_contentores" ADD COLUMN     "removido_em" TIMESTAMPTZ;
