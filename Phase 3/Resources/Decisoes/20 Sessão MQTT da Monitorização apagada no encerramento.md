---
decisao: 20
data: 2026-12-07
tickets:
  - KAN-83
---

# 20. Sessão MQTT da Monitorização apagada no encerramento

*KAN-83 · 2026-12-07*

**Porquê:** depois de um reinício, um rebuild, um rollout ou um scale-down, a Monitorização perdia metade das leituras. O cliente da decisão [[15 Consumidor de leituras da Monitorização|15]] usa `clean: false`, sessão de 1 h e client id `svc-monitorizacao-${HOSTNAME}`, e no encerramento enviava um DISCONNECT normal. A instância nova vinha com outro `HOSTNAME`; a sessão antiga, desligada, continuava no grupo `$share/monitorizacao`, e o Mosquitto mandava-lhe uma em cada duas mensagens até a sessão expirar. Isto falhava o NFR-05.

- **Encerramento normal apaga a sessão:** o serviço termina o cliente com um DISCONNECT MQTT 5 com `sessionExpiryInterval: 0`. O Mosquitto apaga a sessão e as subscrições partilhadas logo, e as leituras seguintes vão para as instâncias vivas. Os shutdown hooks do Nest já estavam ligados e o `node` corre como PID 1, por isso o SIGTERM chega ao serviço.
- **Sessão expira em 300 s** (era 3600 s). Só precisa de cobrir religações com o mesmo client id: quedas de rede e reinícios do contentor no mesmo pod depois de um crash. Porquê: limita a 5 minutos a perda depois de um encerramento à força (perda do nó, SIGKILL), em que a sessão órfã fica no grupo.
- **Continua um Deployment, sem StatefulSet.** Porquê: um StatefulSet obriga a um Service headless e o scale-down do HPA deixaria na mesma sessões órfãs.
- **O docker-compose mantém o `HOSTNAME` como client id.** Com uma só réplica, as leituras publicadas enquanto o contentor reinicia não têm subscritor e perdem-se; fica aceite, porque o requisito cobre as leituras publicadas depois do reinício.
- **Leituras em processamento no encerramento perdem-se:** uma leitura que ainda está no `customHandleAcks` quando chega o SIGTERM não recebe PUBACK e é apagada com a sessão. Fica no comentário `shortcut:` do client id, junto com a sessão órfã de um encerramento à força; a solução seria esperar pelos handlers antes de terminar o cliente.
- **Testes:** o `MqttService` é testado com o módulo `mqtt` simulado: o `connect` recebe `clean: false` e `sessionExpiryInterval: 300`, o encerramento envia `sessionExpiryInterval: 0`, e sem `MQTT_URL` não faz nada. O reinício foi verificado à mão: no docker-compose (recriar o contentor) e no k3d (`rollout restart`), as 10 leituras publicadas depois ficaram todas guardadas.
- **Falta de migrações no Kubernetes passa para a KAN-85:** no k3d a base de dados arranca vazia, porque a base Kustomize não tem um passo de migração como o `migrate` do docker-compose. Na verificação correu-se a imagem de migração à mão.

---

Temas: [[MQTT]] · [[Monitorização]] · [[Kubernetes]] · [[Docker]] · [[Decisões da Fase 3]]
