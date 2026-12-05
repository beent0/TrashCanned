---
decisao: 14
data: 2026-12-03
tickets:
  - KAN-56
---

# 14. Mosquitto com TLS, dynamic security e papéis por cliente

*KAN-56 · 2026-12-03*

**Porquê:** a decisão [[01 Só MQTT, com o Eclipse Mosquitto|1]] pede sensores por TLS, cada um só no seu tópico (NFR-34), e serviços com credenciais próprias; até aqui o broker aceitava ligações anónimas na 1883. A configuração tem de funcionar igual no docker-compose e no Kubernetes logo a seguir ao `git clone`.

- **Duas portas no mesmo `mosquitto.conf`:** 8883 com TLS para sensores e simulador, 1883 sem TLS para os serviços, ambas com `allow_anonymous false` e o plugin dynamic security. Substitui o que as decisões [[07 Simulador de sensores|7]] e [[09 Manifestos Kubernetes base Kustomize|9]] diziam sobre a 1883 sem autenticação. O docker-compose publica `8883:8883` e `127.0.0.1:1883:1883`. No Kubernetes, o Service do 8883 para fora do cluster e a NetworkPolicy na 1883 continuam na KAN-79. Porquê: com autenticação a 1883 pode ser usada na máquina local para correr um serviço fora do Docker, sem ficar visível na rede.
- **Admin criado pelo próprio plugin:** na primeira vez que arranca sem ficheiro, o Mosquitto 2.1 cria o dynamic security com o cliente `admin` e a palavra-passe de `MOSQUITTO_DYNSEC_PASSWORD` (pelo menos 12 caracteres). Depois disso a variável é ignorada; mudar a palavra-passe obriga a apagar o volume ou a usar o `mosquitto_ctrl`. Porquê: evita gerar à mão o ficheiro com hashes PBKDF2, que ficaria no Git.
- **`mosquitto-init` idempotente**, com `mosquitto_ctrl` da mesma imagem: serviço que corre e sai no docker-compose, Job no Kubernetes. Cria os papéis e os clientes que faltam, repõe as palavras-passe a partir do ambiente e remove as ACL que o script já não declara. O script é a fonte de verdade das ACL e os Secrets das palavras-passe. O `mosquitto_ctrl` sai com 0 mesmo em erro, por isso o script lê a saída de cada comando. O Job apaga-se 120 s depois de terminar, para que o próximo `kubectl apply -k` o volte a correr (o template de um Job não se altera). Porquê: uma alteração ao script ou a um Secret chega ao broker sem passos manuais; um `dynamic-security.json` no Git teria as palavras-passe e não seguiria os Secrets. A criação no arranque do svc-core ligaria esta tarefa a código que ainda não existe.
- **Dev seed com `DYNSEC_DEV_SEED`:** ligado no docker-compose e na base Kustomize, cria `SNS-SIM-001..003` e `sim-observador`. O overlay do homelab (KAN-75) desliga-o. Porquê: em produção os sensores só nascem pelo svc-core (FR-04), e o observador é só de teste (decisão [[07 Simulador de sensores|7]]).
- **Papéis (tudo o resto é recusado, que é o padrão do plugin):**

| Papel | Publica | Subscreve |
|----|----|----|
| sensor (um só, partilhado) | sensores/%c/leitura | — |
| svc-core | eventos/contentor/atualizado, eventos/recolha/registada, eventos/rota/#, \$CONTROL/dynamic-security/v1 | \$CONTROL/dynamic-security/v1/response |
| svc-monitorizacao | eventos/nivel/atualizado, eventos/alerta/#, erros/leituras | \$share/monitorizacao/sensores/+/leitura, \$share/monitorizacao/eventos/contentor/#, \$share/monitorizacao/eventos/recolha/registada |
| svc-experience | — | eventos/recolha/registada, eventos/nivel/atualizado, eventos/alerta/#, eventos/rota/# |
| sim-observador (só dev) | — | eventos/recolha/registada |

- **Um só papel `sensor` com `%c`, e cada sensor criado com client id = utilizador.** Porquê: o `%c` é substituído pelo client id, por isso um papel serve todos os sensores; sem fixar o client id, um sensor podia ligar-se com o id de outro e publicar no tópico dele. O svc-core tem de seguir a mesma regra quando criar sensores (FR-04).
- **As ACL das subscrições partilhadas incluem `$share/<grupo>/`.** Porquê: o Mosquitto 2.1 compara a ACL com o filtro completo, por isso a Monitorização não consegue subscrever sem o grupo nem com outro grupo.
- **`$SYS/#` só para o admin**, através dos papéis que o plugin lhe dá ao criá-lo.
- **Filas para o NFR-09:** `max_queued_messages 30000` (cerca de 10 minutos do pico de 50 leituras/s), `max_queued_bytes 0`, `max_inflight_messages 100`, `persistent_client_expiration 1d` e `autosave_interval 60`. Porquê: o valor por omissão (1000) perde leituras ao fim de 20 s com a Monitorização em baixo, e "sem limite" deixaria um consumidor morto encher a memória do broker.
- **CA e certificado de servidor de desenvolvimento no Git**, em `main/deploy/base/tls/`, marcados como atalho, com SAN para `localhost`, `127.0.0.1`, `mosquitto` e o nome completo no cluster. O `gerar-certs.sh` gera-os de novo com o openssl dentro do Docker. O Kubernetes cria o Secret com `secretGenerator`, e o overlay do homelab substitui-o. Porquê: o mesmo padrão do Secret `trashcanned-db`; sem ficheiros no Git, o Kustomize e o `docker compose config` do CI falhavam antes de alguém correr o script.
- **Credenciais:** cada serviço recebe `MQTT_USERNAME` e `MQTT_PASSWORD`, e o `MQTT_URL` continua o mesmo para todos. No docker-compose há valores de desenvolvimento por omissão (`.env.example`); no Kubernetes há o Secret de desenvolvimento `trashcanned-mqtt`, com uma chave por cliente, e cada Deployment só monta a sua. Porquê: a palavra-passe fica num Secret e não num URL do ConfigMap, e um pod não vê as credenciais dos outros.
- **Simulador por TLS no docker-compose** (`mqtts://mosquitto:8883`, `MQTT_CA`). Sem `SENSORS_JSON`, os sensores gerados usam todos `SENSOR_PASSWORD`, a mesma dos `SNS-SIM-*` do dev seed; o `SENSORS_JSON` continua a permitir uma palavra-passe por sensor. Porquê: o critério da tarefa pede o simulador por TLS com credenciais por sensor, e um bloco JSON no docker-compose seria difícil de ler.
- **Testes:** `simulator/test/broker.test.js` testa a matriz de papéis, as ligações anónimas, outra CA e o client id de outro sensor contra o broker real. O job `broker` do CI corre-o com o `nfr34.test.js`, depois de correr o `mosquitto-init` duas vezes. Os testes do broker só usam `SNS-SIM-003`. Porquê: o `node --test` corre os ficheiros em paralelo, e duas ligações com o mesmo client id desligam-se uma à outra. A verificação no Kubernetes foi manual, em k3d; a automática fica para a KAN-76.
- **Tudo numa só tarefa, com a estimativa a passar de 6 h para 10 h** (configuração, certificados, `mosquitto-init`, credenciais, simulador, testes, job de CI e README). Porquê: separar os testes ou o job de CI deixaria um PR cujo critério de conclusão ninguém consegue verificar.

---

Temas: [[MQTT]] · [[Segurança]] · [[Docker]] · [[Kubernetes]] · [[Simulador]] · [[Decisões da Fase 3]]
