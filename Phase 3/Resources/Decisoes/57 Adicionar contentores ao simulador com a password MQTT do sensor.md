---
decisao: 57
data: 2026-12-10
tickets:
  - KAN-113
---

# 57. Adicionar contentores ao simulador com a password MQTT do sensor

*KAN-113 · 2026-12-10*

**Porquê:** o simulador só simulava os sensores cujas credenciais conhecia (`SNS-SIM-001..003`, [[07 Simulador de sensores|7]]). Um contentor criado no admin recebe um sensor com password MQTT única, mostrada uma só vez ([[30 Desativação lógica de utilizadores, auditoria administrativa e credenciais MQTT únicas de sensores|30]]), por isso nunca era simulado nem aparecia no mapa do painel ([[55 Painel do simulador com o estilo do dashboard e mapa ao vivo|55]]).

- **Mapa com todos os contentores:** `/contentores` passa a devolver todos os contentores da API de parceiro com `simulado`, `zona` e `nivel_atual`. Os simulados têm a cor do nível; os outros ficam cinzentos, "não simulado". Substitui a regra da decisão 55 de mostrar só os do simulador.
- **Adicionar com a password:** o botão **Adicionar contentor** escolhe um contentor não simulado com sensor (ou um clique num marcador cinzento), pede a password MQTT e a zona (`residencial` por omissão). O `sensor_id` vem da API. Um contentor sem sensor só mostra uma mensagem.
- **Só entra se o broker aceitar:** o simulador liga-se logo como esse sensor e espera pelo primeiro CONNACK. Credenciais recusadas (0x86/0x87) dão 422 "Password MQTT recusada para …" e nada fica. Broker inalcançável durante 10 s dá 503. Porquê: um sensor com a password errada nunca enviaria leituras e ficaria a tentar para sempre.
- **Mesmo login, sem privilégios extra:** cada sensor adicionado usa o seu próprio login no broker, como um sensor real; sem mudanças no backend, no broker ou nas ACLs.
- **Remover:** só os sensores adicionados têm **Remover**; os do ambiente (`SENSORS`/`SENSORS_JSON`) não. Um cliente terminado (removido, recusado ou a seguir ao 503) nunca volta a ligar-se, mesmo com uma religação já agendada.
- **Guardados num volume:** os sensores adicionados (`sensor_id`, `password`, `zona`, `taxa_pct_h`) ficam em `/data/sensores.json` (volume `simulator-data`, `SIM_SENSORES_FICHEIRO`), escrito de forma atómica com permissões 0600. A password fica em claro, ao nível do `.env`; só para testes. Uma falha a gravar não deixa o sensor na lista nem derruba o simulador (500). Ficheiro inexistente ou estragado dá lista vazia e os sensores do ambiente arrancam na mesma.
- **No arranque:** cada sensor guardado volta a ligar-se. Se o broker recusar as credenciais sai do ficheiro e o motivo vai para o log; se o broker só estiver em baixo, fica e continua a tentar. O nível de um sensor restaurado começa aleatório entre 0 e 50, como os do ambiente, porque o último nível não é guardado.
- **Nível inicial ao adicionar:** o `nivel_atual` do contentor na API, ou 0; depois enche com a taxa da zona e respeita pausa, SPEED, silêncio e taxa própria.
- **Fora de âmbito:** obter ou rodar passwords a partir do core, criar contentores ou sensores no simulador, Kubernetes e cifrar o ficheiro.
- **Testes:** testes do controlo com ligação e gravação falsas (adicionar, recusa, duplicado, zona desconhecida, remover, falha a gravar, restauro), do servidor (códigos, autenticação, 500 sem fuga da mensagem, password nunca nas respostas), da persistência numa pasta temporária e da religação que nunca acontece depois de terminar. O CONNACK com o Mosquitto real e o formulário são verificados à mão.

---

Temas: [[Simulador]] · [[MQTT]] · [[Segurança]] · [[Decisões da Fase 3]]
