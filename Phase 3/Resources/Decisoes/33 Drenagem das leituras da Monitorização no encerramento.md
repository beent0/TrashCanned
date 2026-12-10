---
decisao: 33
data: 2026-12-09
tickets:
  - KAN-74
---

# 33. Drenagem das leituras da Monitorização no encerramento

*KAN-74 · 2026-12-09*

**Porquê:** a decisão [[20 Sessão MQTT da Monitorização apagada no encerramento|20]] apaga a sessão MQTT no encerramento, mas as leituras que ainda estavam a ser processadas não recebiam PUBACK e eram apagadas com ela (o atalho registado nessa decisão). Num rollout perdiam-se leituras.

- **Ordem no encerramento do `MqttService`** (no passo 3 da decisão [[32 Encerramento gracioso dos serviços do backend|32]]):
  1. Sai dos três grupos `$share` (unsubscribe), para as mensagens novas irem para as réplicas vivas. Com o broker desligado salta este passo, porque o mqtt.js poria o unsubscribe em fila; com o broker ligado tem um limite de 2 s.
  2. Espera pelas leituras em processamento, até 10 s. Guarda as promessas dos handlers num conjunto e volta a lê-lo até ficar vazio. Porquê: as mensagens QoS 1 que o broker enviou antes de tratar o unsubscribe chegam depois de a espera começar.
  3. Termina o cliente com `sessionExpiryInterval: 0`, como na decisão 20.
- **Uma religação durante a drenagem não volta a subscrever; sai dos grupos.** Porquê: com o broker em baixo no SIGTERM o unsubscribe é saltado, e se o broker volta, a sessão retomada ainda tem as subscrições `$share`.
- **Limite de 10 s.** Porquê: uma base de dados pendurada não pode prender o encerramento para lá dos 30 s.
- **O atalho da decisão 20 encolhe:** passa a cobrir só os encerramentos à força (SIGKILL, perda do nó).
- **O core e a Experience não drenam:** o core só publica e trata as respostas do dynsec, e a Experience só reencaminha para os browsers.
- **Testes:** o `MqttService` é testado com o `mqtt` simulado. Verifica o unsubscribe antes do fim, a espera por uma leitura em curso e por uma que chega tarde, o fim ao fim de 10 s com um handler pendurado, o unsubscribe numa religação durante a drenagem, e que um broker em baixo ou sem resposta não prende o encerramento.

---

Temas: [[Monitorização]] · [[MQTT]] · [[Kubernetes]] · [[Decisões da Fase 3]]
