---
decisao: 15
data: 2026-12-05
tickets:
  - KAN-27
---

# 15. Consumidor de leituras da Monitorização

*KAN-27 · 2026-12-05*

**Porquê:** os sensores já publicam em `sensores/{sensor_id}/leitura`, mas nenhum serviço consumia as leituras: nada ficava na base de dados e o nível dos contentores não mudava. Aplica as regras da decisão [[04 Sensor de volume mensagem, contentor e calibração|4]] (contentor resolvido na receção, `nivel_medido` e `correcao_pp`, `associado_em`).

- **IDs do seed iguais aos do simulador:** os sensores passam de `Sensor_01..03` para `SNS-SIM-001..003`; os contentores continuam `Dumpster_01..03`. O seed desliga os `Sensor_0x` antigos (contentor a `null`) antes de criar os novos, por isso corre numa base de dados já semeada. Porquê: com IDs diferentes nenhuma leitura do simulador encontrava sensor, e o `contentor_id` do sensor é único.
- **Cópia local com os dados do sensor:** a `copia_contentores` ganha `sensor_associado_em` e `correcao_pp` (por omissão 0), o `Sensor` do core ganha `associado_em` e a `Leitura` ganha `nivel_medido`, numa só migração que preenche `nivel_medido` com `nivel_enchimento` nas linhas que já existam. Porquê: a Monitorização não lê o schema do core, e cada contentor tem no máximo um sensor.
- **Sincronização da cópia na KAN-81:** o consumidor de `eventos/contentor/#` que mantém a cópia (incluindo a `correcao_pp`) fica numa tarefa nova. Até lá só o seed preenche estes campos. Porquê: o core ainda não publica `contentor.atualizado` (KAN-55).
- **Alertas ficam na KAN-45:** a transação guarda a leitura e atualiza o nível, e deixa um ponto marcado onde a KAN-45 acrescenta a avaliação de alertas.
- **Validação escrita à mão, sem biblioteca.** Uma leitura é inválida se o payload não for JSON, se faltar o `sensor_id` ou for diferente do do tópico, se `nivel_enchimento` não for um número entre 0 e 100, se `data_hora` não for ISO 8601 com fuso horário e uma data possível (rejeita `2026-02-31` e `T24:00`) ou estiver mais de 5 minutos no futuro, se o sensor não existir na cópia, ou se `data_hora` for anterior a `associado_em`. Cada leitura inválida é confirmada (PUBACK), registada numa linha JSON e publicada em `erros/leituras` como `{motivo, topico, payload}`.
- **Leituras atrasadas ficam no histórico, mas não mexem no nível:** `nivel_atual` e `ultima_comunicacao` só mudam se a leitura for mais recente do que `ultima_comunicacao`; a condição está no próprio `UPDATE`. Porquê: uma leitura reenviada do buffer do sensor não pode fazer o nível andar para trás, mesmo com várias réplicas.
- **`eventos/nivel/atualizado` só quando o valor muda:** publicado em QoS 1 depois do COMMIT, com `{contentor_id, sensor_id, nivel_enchimento, data_hora}`, apenas se a leitura for mais recente e o nível corrigido for diferente do atual. Porquê: menos ruído para o WebSocket; a `ultima_comunicacao` atualiza na mesma.
- **Cliente MQTT:** MQTT 5, `clean: false`, `sessionExpiryInterval` de 1 h, client id `svc-monitorizacao-${HOSTNAME}` e `customHandleAcks`. O PUBACK só sai depois do COMMIT; um duplicado (chave `(sensor_id, data_hora)`) é confirmado e ignorado (NFR-05). Num erro da base de dados chama-se `done(erro)`: o MQTT.js não envia o PUBACK e o broker reenvia a leitura depois de uma nova ligação. Porquê: nunca chamar o `done` bloqueava o cliente, que trata uma mensagem de cada vez.
- **Atalho do client id:** num Deployment o `HOSTNAME` muda a cada reinício do pod, por isso a sessão só sobrevive a quedas de ligação. Ids estáveis pedem um StatefulSet, numa tarefa à parte.
- **As publicações do serviço não esperam pelo PUBACK do broker;** uma falha fica registada. Porquê: esperar bloqueava o cliente, porque o PUBACK chega pelo mesmo canal que está parado à espera do processamento da leitura.
- **`GET /process/monitorizacao/leituras`** com filtros `sensor_id`, `contentor_id`, `data_inicio` e `data_fim`, paginação `page`/`limit` e ordem por `data_hora` descendente. Devolve 400 para datas, `page` ou `limit` inválidos. O endpoint da Experience (`/exp/contentores/{id}/leituras`) fica para mais tarde.
- **OpenAPI:** a `Leitura` ganha `contentor_id` e `nivel_medido`, o `Sensor` ganha `associado_em`, há um esquema `ContentorAtualizadoEvento` com `sensor_id` e `correcao_pp`, e o endpoint de leituras ganha a resposta 400.
- **Testes:** as regras são testadas com um repositório em memória e um publicador falso; o controlador é testado com o Prisma falso. O cliente MQTT e a transação real foram verificados à mão no docker-compose. A carga, com 3 sensores e `INTERVAL_MS=60` durante 60 s, deu cerca de 49 leituras/s guardadas, sem erros.

---

Temas: [[Monitorização]] · [[MQTT]] · [[Base de dados]] · [[Sensores]] · [[Backend]] · [[Decisões da Fase 3]]
