---
decisao: 34
data: 2026-12-09
tickets:
  - KAN-92
---

# 34. Registo de calibrações de sensores

*KAN-92 · 2026-12-09*

**Porquê:** o formulário de calibração do `TECNICO` mostrava "Calibração registada com sucesso", mas o endpoint `/exp/sensores/{id}/calibracoes` não existia (`404`) e o erro era ignorado. Nada ficava guardado, o histórico vinha vazio e a correção nunca chegava à Monitorização, por isso as leituras do contentor ([[04 Sensor de volume mensagem, contentor e calibração|4]]) mantinham a correção antiga.

- **Segue o contrato `openapi_v5`:** `POST /exp/sensores/{sensorId}/calibracoes` só para `TECNICO`, com `data` (ISO date-time), `leitura_referencia` (0–100), `correcao_pp` (−100..100), `observacoes` e `novo_estado` (por omissão `FUNCIONAL`). `GET` no mesmo caminho para `ADMIN` e `TECNICO`, da mais recente para a mais antiga. As rotas `/process` e `/system` seguem o padrão das outras rotas de sensores ([[18 APIs de inventario, provisionamento MQTT de sensores e eventos de contentor|18]]). O frontend passou a enviar `data` em vez de `data_calibracao`.
- **`tecnico_nome` na resposta:** o contrato só tinha `tecnico_id`. A resposta passa a trazer também o nome do utilizador, e o campo foi acrescentado ao esquema `Calibracao` do `openapi_v5.yaml`. Porquê: o histórico mostra quem calibrou, e não "Técnico #7". O `tecnico_id` vem sempre do JWT; um valor no corpo é ignorado.
- **Uma transação na System:** guarda a `Calibracao` e atualiza `Sensor.ultimaCalibracao` e `Sensor.estado` (= `novo_estado`). O formulário não tem campo de estado, por isso calibrar um sensor marca-o `FUNCIONAL`. Sensor desconhecido dá `404`; campo inválido dá `400` com mensagem em português.
- **Correção para a Monitorização:** depois de a System guardar, a Process publica `eventos/contentor/atualizado` com `{ contentor_id, sensor_id, correcao_pp }` e sem `contentor`, o caminho "só calibração" que a Monitorização já tratava. Só publica se o sensor estiver num contentor.
- **Falha na publicação não falha o pedido:** a calibração já está guardada. Um erro ao publicar fica no log e a resposta continua a ser `201`. Porquê: um `5xx` levaria o técnico a repetir e a guardar a calibração duas vezes.
- **Erros visíveis no ecrã:** um `401` termina a sessão (no registo e no histórico). Outro erro mostra a `message` da API, mantém o que foi escrito no formulário e não altera a lista. A alternativa local silenciosa foi removida. O modo offline continua só local.
- **Fora de âmbito:** se um sensor calibrado for associado mais tarde a um contentor, a Monitorização repõe a correção a 0, porque o evento de associação não leva `correcao_pp`. Fica no KAN-108. Editar e apagar calibrações também fica de fora.
- **Testes:** a System é testada contra PostgreSQL ([[27 Testes dos repositórios contra PostgreSQL no CI|27]]): gravação, atualização do sensor, ordem do histórico, `404` e cada `400`. A Process tem testes com `fetch` e MQTT simulados: publica com contentor, não publica sem contentor e devolve a calibração mesmo se a publicação falhar. O controlador da Experience tem um teste unitário que confirma que o `tecnico_id` vem do JWT. O ecrã verifica-se à mão.

---

Temas: [[Sensores]] · [[Monitorização]] · [[MQTT]] · [[Backend]] · [[Decisões da Fase 3]]
