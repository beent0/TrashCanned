---
decisao: 6
data: 2026-11-23
tickets:
  - KAN-44
  - KAN-33
---

# 6. Requisitos não funcionais alterados

*KAN-44, KAN-33 · 2026-11-23*

**Porquê:** estes requisitos referiam o RabbitMQ ou os quatro deployments.

| ID | Texto da Fase 3 |
|----|----|
| NFR-05 | Nenhuma leitura confirmada pelo broker se perde num reinício do Mosquitto ou da Monitorização. Leituras repetidas não criam alertas duplicados. Leituras inválidas são registadas e publicadas em erros/leituras. |
| NFR-09 | 50 leituras/s durante 5 min sem crescimento contínuo das mensagens guardadas no Mosquitto (\$SYS/broker/store/messages/count). A Monitorização escala para 2 ou mais réplicas sem alterações de código. |
| NFR-13 | Substituir o OpenRouteService obriga a alterar só o adaptador de otimização. Cada um dos três deployments tem a sua imagem Docker. |
| NFR-34 (novo) | Cada sensor só consegue publicar no seu tópico sensores/{sensor_id}/leitura; o broker recusa publicações noutros tópicos. |

---

Temas: [[Requisitos e âmbito]] · [[MQTT]] · [[Kubernetes]] · [[Decisões da Fase 3]]
