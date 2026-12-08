-- One route per date and depot (KAN-28): the 06:00 job and a manual request can never both insert one.
CREATE UNIQUE INDEX "rotas_data_deposito_id_key" ON "core"."rotas"("data", "deposito_id");
