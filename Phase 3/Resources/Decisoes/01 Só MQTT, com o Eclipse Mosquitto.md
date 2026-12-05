---
decisao: 1
data: 2026-11-23
tickets:
  - KAN-44
---

# 1. Só MQTT, com o Eclipse Mosquitto

*KAN-44 · 2026-11-23*

**Porquê:** um só protocolo e um só cliente (MQTT.js) para sensores e serviços, um broker leve que corre igual no docker-compose e no Kubernetes, e credenciais por sensor criadas em tempo de execução; as subscrições partilhadas e as sessões persistentes cobrem o que o AMQP fazia neste projeto.

- Todas as mensagens assíncronas são MQTT: leituras dos sensores e eventos entre serviços. O RabbitMQ e o AMQP saem da arquitetura.
- Broker: **Eclipse Mosquitto 2**, com o plugin **dynamic security** para autenticação e controlo de acessos.
- Todas as publicações usam **QoS 1**. Os consumidores usam **sessões persistentes** (clean start = false, session expiry de 24 h) e o Mosquitto tem persistence true num volume persistente.
- Os nomes lógicos dos eventos mantêm-se no OpenAPI (x-eventos-publicados); cada um corresponde a um tópico MQTT.

### Tópicos

| Evento | Tópico | Publicado por | Subscrito por (filtro) |
|----|----|----|----|
| leitura.recebida | sensores/{sensor_id}/leitura | Sensor / simulador | Monitorização: \$share/monitorizacao/sensores/+/leitura |
| contentor.atualizado | eventos/contentor/atualizado | Inventário (core) | Monitorização: \$share/monitorizacao/eventos/contentor/# |
| recolha.registada | eventos/recolha/registada | Rotas (core) | Monitorização (\$share) e WebSocket gateway |
| nivel.atualizado | eventos/nivel/atualizado | Monitorização | WebSocket gateway |
| alerta.criado / alerta.atualizado | eventos/alerta/criado, eventos/alerta/atualizado | Monitorização | WebSocket gateway: eventos/alerta/# |
| rota.gerada / rota.atualizada | eventos/rota/gerada, eventos/rota/atualizada | Rotas (core) | WebSocket gateway: eventos/rota/# |
| leitura inválida | erros/leituras | Monitorização | Registo e observação (substitui a DLQ) |

- A Monitorização usa **subscrições partilhadas** (\$share/monitorizacao/…): cada mensagem vai para uma só réplica.
- Cada réplica do WebSocket gateway subscreve sem \$share e recebe todos os eventos, porque cada uma tem os seus browsers ligados. Não se usa o adaptador Redis do Socket.IO.
- A Monitorização consome as leituras em modo de confirmação manual (customHandleAcks): o PUBACK só é enviado depois do COMMIT, para que nenhuma leitura se perca se o pod cair.
- Leituras repetidas são detetadas pela chave (sensor_id, data_hora) e ignoradas, porque QoS 1 pode entregar duas vezes.
- Uma leitura inválida é confirmada, registada no log em JSON e publicada em erros/leituras com o motivo. Não há reprocessamento, porque uma leitura inválida não tem conserto.
- Observação do broker pelos tópicos \$SYS/#.

### Segurança

- **Sensores:** MQTT sobre TLS na porta 8883, exposta por um Service próprio (não passa pelo Ingress). Cada sensor é um cliente do dynamic security que só pode publicar em sensores/{o seu id}/leitura.
- **Serviços:** porta 1883 só dentro do cluster, com NetworkPolicy. Um cliente por deployment (svc-core, svc-monitorizacao, svc-experience), cada um só com os tópicos de que precisa.
- Só o svc-core (Inventário) publica em \$CONTROL/dynamic-security/v1, para criar e revogar as credenciais dos sensores (FR-04).
- Palavras-passe em Secrets do Kubernetes. Ligações anónimas desativadas.

---

Temas: [[MQTT]] · [[Segurança]] · [[Monitorização]] · [[Decisões da Fase 3]]
