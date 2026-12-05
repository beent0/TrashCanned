---
decisao: 4
data: 2026-11-23
tickets:
  - KAN-47
---

# 4. Sensor de volume: mensagem, contentor e calibração

*KAN-47 · 2026-11-23*

**Porquê:** fecha o retorno da Entrega 1 (como os sensores são instalados e que dados produzem) e os pontos que a secção "Sensores e dados recolhidos" do SDD deixou em aberto.

- **Transporte:** Mosquitto (não RabbitMQ, como diz o SDD), por 4G (LTE-M), MQTT sobre TLS na porta 8883, QoS 1. Porquê: segue a decisão [[01 Só MQTT, com o Eclipse Mosquitto|1]].
- **A mensagem não leva o contentor:** `{"sensor_id", "nivel_enchimento", "data_hora"}`. A Monitorização obtém o contentor pela associação sensor–contentor (UC04). Porquê: o contentor é um dado do registo, não do dispositivo; mudar o sensor de contentor não obriga a reconfigurá-lo.
- **sensor_id da mensagem diferente do do tópico:** leitura inválida, publicada em erros/leituras. Porquê: o tópico é o que o broker autentica (NFR-34).
- **A Leitura guarda contentor_id e nivel_medido:** contentor_id é resolvido na receção; nivel_medido é o valor enviado pelo sensor, e nivel_enchimento o valor corrigido. Porquê: o histórico de um contentor não muda quando o sensor muda de contentor ou é substituído, e a recalibração precisa do valor bruto.
- **Mudança de contentor:** o sensor pode mudar de contentor. O Sensor guarda associado_em, atualizado quando contentor_id muda. Leituras com data_hora anterior a associado_em são descartadas e publicadas em erros/leituras. Porquê: leituras guardadas no sensor antes da mudança pertencem ao contentor antigo; descartá-las evita guardar o histórico de associações.
- **Sensor avariado:** o substituto é registado com um novo sensor_id no mesmo contentor e o antigo é desativado. Porquê: as credenciais e a calibração pertencem ao dispositivo físico, e o UC04 já cria as credenciais no registo.
- **A correção de calibração é aplicada pela Monitorização, não pelo sensor:** `nivel_enchimento = min(100, max(0, nivel_medido + correcao_pp))`, com a correcao_pp da última calibração conhecida no momento do processamento, também para leituras reenviadas. Substitui a fórmula do SDD. Porquê: os sensores só publicam (NFR-34), não há forma de lhes enviar configuração; usar a última calibração evita guardar o histórico de calibrações na Monitorização.
- **A calibração chega à Monitorização pelo evento contentor.atualizado**, com sensor_id e correcao_pp. Porquê: a Monitorização já mantém a cópia local com esse evento; não é preciso um tópico novo.
- **Calibração (UC16):** com o contentor vazio, leitura_referencia = último nivel_medido do sensor e correcao_pp = −leitura_referencia. O técnico confirma que a leitura seguinte aparece a 0 %. Porquê: partir do valor bruto torna a recalibração independente da correção anterior.
- **Recalibração obrigatória:** depois de instalar, mudar de contentor ou reparar o sensor; a cada 6 meses; quando um contentor esvaziado continua acima de 5 % depois da recolha. O técnico verifica manualmente (ultima_calibracao, níveis depois da recolha); não há alerta automático na Fase 3. Porquê: um alerta novo (tipo, enum e ecrã) não cabe no Sprint 1.

---

Temas: [[Sensores]] · [[Monitorização]] · [[MQTT]] · [[Decisões da Fase 3]]
