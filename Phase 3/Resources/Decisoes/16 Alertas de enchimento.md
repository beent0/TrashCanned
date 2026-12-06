---
decisao: 16
data: 2026-12-06
tickets:
  - KAN-45
---

# 16. Alertas de enchimento

*KAN-45 · 2026-12-06*

**Porquê:** a Monitorização já guarda as leituras e o nível de cada contentor ([[15 Consumidor de leituras da Monitorização|15]]), mas ninguém era avisado quando um contentor enchia, e o WebSocket gateway (KAN-46) não tinha eventos de alerta para enviar. Usa os tópicos da decisão [[01 Só MQTT, com o Eclipse Mosquitto|1]] e as permissões do `svc-monitorizacao` da decisão [[14 Mosquitto com TLS, dynamic security e papéis por cliente|14]].

- **Limiares de cada contentor:** `CONTENTOR_QUASE_CHEIO` quando `nivel_enchimento >= limiar_aviso` e `CONTENTOR_CHEIO` quando `nivel_enchimento >= limiar_critico`, lidos da `copia_contentores` (80 % e 95 % por omissão). Compara-se o nível já corrigido. Porquê: as colunas já existiam, e mudar um limiar no core chega à Monitorização sem mudar código quando a KAN-81 sincronizar a cópia.
- **Sincronização da cópia fica na KAN-81:** a KAN-45 só lê a cópia, que até lá é preenchida pelo seed.
- **Os dois tipos são independentes:** um contentor pode ter um `QUASE_CHEIO` e um `CHEIO` abertos ao mesmo tempo, e um salto direto acima de 95 % cria os dois. Porquê: segue à letra a regra "um alerta aberto por contentor e tipo", sem transições de estado. Sem escalar o `QUASE_CHEIO` para `CHEIO`.
- **Aberto é `ATIVO` ou `RECONHECIDO`:** reconhecer um alerta cala-o até à recolha ou à resolução. Porquê: com leituras a cada 5 minutos, contar só `ATIVO` voltava a alertar na leitura seguinte.
- **Só a recolha ou uma pessoa fecham um alerta:** uma descida de nível não o fecha, por isso não há histerese. Um falso alarme resolve-se à mão (KAN-82).
- **A recolha fecha como `RESOLVIDO` com `resolvido_por_id` a `null`:** fecha todos os `QUASE_CHEIO` e `CHEIO` abertos do contentor e publica um `alerta.atualizado` por cada um. O `SENSOR_SEM_COMUNICACAO` (KAN-58) fica aberto. Porquê: não muda o enum nem o contrato, e `null` lê-se como "fechado automaticamente". Quem fez a recolha está no core.
- **Só a leitura mais recente é avaliada, e nunca uma anterior à última recolha:** nova coluna `copia_contentores.ultima_recolha`, numa migração. O consumidor de recolhas preenche-a com a `data_hora` do evento e só a faz avançar. Uma leitura com `data_hora <= ultima_recolha` não cria alertas. A leitura mais recente é avaliada mesmo sem mudança de nível. Porquê: uma leitura atrasada na fila, depois de um reinício, criava um alerta fantasma num contentor acabado de esvaziar.
- **Concorrência resolvida pelo bloqueio da linha da cópia:** o `UPDATE` da `copia_contentores` na transação da leitura bloqueia a linha até ao COMMIT, por isso duas réplicas não criam o mesmo alerta. A recolha bloqueia a mesma linha. Fica um comentário `shortcut:`: se a avaliação sair da transação, acrescenta-se um índice único parcial em `alertas (contentor_id, tipo)` para os estados abertos.
- **Eventos publicados depois do COMMIT, sem esperar pelo PUBACK**, como o `nivel.atualizado`. Sem outbox. Porquê: a fonte de verdade é a tabela; um dashboard que recarrega vai buscar os alertas abertos por REST (KAN-82).
- **`alerta.criado` e `alerta.atualizado` levam o alerta completo,** com a forma do `Alerta` do REST. No OpenAPI, o esquema `AlertaEvento` aponta para o `Alerta`. Porquê: o gateway (KAN-46) só reencaminha, e cada evento vale por si.
- **`sensor_id` fica a `null` nos alertas de enchimento,** como já dizia o OpenAPI.
- **Descrição fixada na criação:** `"<contentor> atingiu <nível>% (limiar crítico <limiar>%)."` ou `"… (limiar de aviso <limiar>%)."`, com o nível com uma casa decimal. Porquê: guarda o nível e o limiar do momento, como no exemplo do OpenAPI.
- **`contentor_id` do `RecolhaRegistadaEvento` passa a texto no OpenAPI:** estava como inteiro, ao contrário de todos os ids de contentor.
- **Eventos de recolha inválidos ou de contentores desconhecidos são registados e confirmados,** numa linha JSON (`recolha_invalida`), sem tópico de erro. Num erro da base de dados não há PUBACK. Porquê: quem publica é o core, por isso um evento mau é um erro para procurar nos logs. Também evita mexer nas permissões do broker.
- **Testes:** as regras ficam num módulo puro chamado dentro da transação. São testadas através do serviço de leituras e do serviço de recolhas, com repositórios em memória e um publicador falso. A transação real e o encaminhamento MQTT foram verificados à mão no docker-compose.
- **Endpoints REST dos alertas passam para a KAN-82:** listar, reconhecer e resolver, em `/process` e `/exp`.
- **Caso aceite:** um evento de recolha que chegue fora de ordem fecha também os alertas abertos por leituras posteriores a essa recolha.
- **Sessões órfãs na subscrição partilhada, na KAN-83:** na verificação manual, depois de recriar o contentor da Monitorização, metade das leituras ia para a sessão persistente do contentor antigo e perdia-se. Vem do atalho do client id da decisão [[15 Consumidor de leituras da Monitorização|15]] e fica numa tarefa própria.

---

Temas: [[Monitorização]] · [[MQTT]] · [[Base de dados]] · [[Backend]] · [[Decisões da Fase 3]]
