---
decisao: 40
data: 2026-12-10
tickets:
  - KAN-108
---

# 40. Correção da calibração acompanha o sensor

*KAN-108 · 2026-12-10*

**Porquê:** o registo de calibrações ([[34 Registo de calibrações de sensores|34]]) só publicava a `correcao_pp` quando o sensor já estava num contentor. Um sensor calibrado enquanto livre, ou calibrado e depois mudado de contentor, chegava ao novo contentor num `eventos/contentor/atualizado` sem `correcao_pp`. Como o sensor mudou, a Monitorização repunha a correção a 0, e as leituras ([[04 Sensor de volume mensagem, contentor e calibração|4]]) ignoravam a calibração.

- **A correção vem do histórico que já existe:** a Process lê `GET /system/sensores/{id}/calibracoes` e usa o primeiro item. Não muda a System nem o contrato `openapi_v5`. Porquê: pôr `correcao_pp` no `SensorDto` mudava o contrato e expunha o campo nas rotas públicas de sensores.
- **"Última" é pela data da calibração:** a ordem do histórico (`data` descendente, depois `id`), a mesma de `Sensor.ultimaCalibracao`. Um técnico pode registar uma data passada; conta a data, não a ordem de inserção.
- **Todo o evento com sensor leva a correção:** qualquer `eventos/contentor/atualizado` com `sensor_id` não nulo traz `correcao_pp`, mesmo que o sensor não tenha mudado. Porquê: o valor é idempotente e repara uma correção perdida numa publicação de calibração que falhou. Um evento com `sensor_id: null` fica igual, e a Monitorização continua a repor a correção a 0.
- **Sem calibração, `0` explícito:** um sensor nunca calibrado manda `correcao_pp: 0`, para nunca herdar a correção do sensor anterior.
- **Um só ajudante para os quatro caminhos:** criar e alterar contentor, criar sensor dentro de um contentor, e alterar sensor (associar ou mudar). Só as rotas de sensores associam um sensor, porque os corpos de criar e alterar contentor não têm campo de sensor. Alterar um contentor volta a publicar o sensor que ele já tem, com a sua correção.
- **Falha a ler as calibrações chega ao cliente:** tal como já acontece quando falha a leitura do sensor ou do contentor nos mesmos caminhos. Porquê: publicar sem correção trazia o erro de volta. Risco conhecido: numa mudança de contentor, a alteração e a libertação do contentor antigo já estão feitas quando a leitura falha. O novo contentor fica sem evento até à próxima alteração, que o repara.
- **Exceção, sensor novo não lê calibrações:** ao criar um sensor dentro de um contentor publica-se `correcao_pp: 0` sem pedir o histórico. Porquê: um sensor novo nunca tem calibrações, e uma falha nessa leitura depois de o sensor existir escondia ao cliente a `mqtt_password`, que só é devolvida uma vez ([[18 APIs de inventario, provisionamento MQTT de sensores e eventos de contentor|18]]).
- **Testes:** só na Process, com `fetch` e MQTT simulados. A System é simulada por rota (método e caminho), e não pela ordem das chamadas. Casos: associar um sensor livre calibrado publica a última correção; um sensor nunca calibrado publica 0; um sensor novo publica 0 sem ler o histórico; alterar um contentor com sensor volta a publicar a correção; mudar o sensor leva a correção para o novo contentor e liberta o antigo sem correção; uma falha a ler as calibrações devolve o erro e não publica. A Monitorização já tinha testes para aplicar a `correcao_pp`.

---

Temas: [[Sensores]] · [[Monitorização]] · [[MQTT]] · [[Backend]] · [[Decisões da Fase 3]]
