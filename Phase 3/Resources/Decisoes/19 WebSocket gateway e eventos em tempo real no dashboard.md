---
decisao: 19
data: 2026-12-07
tickets:
  - KAN-46
---

# 19. WebSocket gateway e eventos em tempo real no dashboard

*KAN-46 · 2026-12-07*

**Porquê:** a Monitorização já publica `nivel.atualizado` ([[15 Consumidor de leituras da Monitorização|15]]) e os alertas ([[16 Alertas de enchimento|17]]), mas nada levava esses eventos ao browser. O dashboard voltava a pedir a lista de contentores a cada 5 segundos ([[18 Nível dos contentores na API|18]]) e um alerta novo só aparecia no pedido seguinte. As permissões do `svc-experience` e a rota `/ws` do Ingress já existiam ([[14 Mosquitto com TLS, dynamic security e papéis por cliente|14]], [[09 Manifestos Kubernetes base Kustomize|9]]).

- **Rotas e operadores já nesta tarefa:** o gateway subscreve `eventos/rota/#` e entrega cada evento ao operador pelo `operador_id`, embora ninguém publique eventos de rota ainda (KAN-28, KAN-57). Os testes usam eventos de rota falsos. Porquê: é pouco código, cabe na estimativa e evita uma tarefa de seguimento quase vazia.
- **Só transporte WebSocket** (`transports: ['websocket']`) no servidor e no cliente, sem long-polling. Porquê: o long-polling precisa de sessões fixas (sticky sessions) entre as 2 réplicas do `experience`; uma ligação WebSocket fica sempre no mesmo pod, sem mudar os manifestos nem usar o adaptador Redis do Socket.IO.
- **JWT no `auth.token` do handshake,** verificado com o mesmo `JwtService`, segredo e `JwtUserPayload` do guard REST. Sem token, com token inválido, expirado ou sem `exp`, a ligação é recusada com a mesma mensagem do REST ("Token em falta, expirado ou inválido."), que passa a ser a constante `TOKEN_INVALIDO`. Porquê: o browser não consegue pôr um cabeçalho `Authorization` num WebSocket, e o token na query string ficaria nos logs do Traefik.
- **O socket é desligado no `exp` do token,** e o dashboard termina a sessão quando a nova ligação é recusada, como num 401 do REST. Porquê: não há refresh token ([[16 Autenticacao JWT e controlo de acesso RBAC|16]]); sem isto, um utilizador com o token expirado continuava a receber dados em tempo real.
- **Quem recebe o quê:** `nivel.atualizado` e `alerta.*` vão para SUPERVISOR, OPERADOR e TECNICO; `rota.*` e `recolha.registada` vão para todos os supervisores e só para o operador indicado em `operador_id`. **O ADMIN não recebe eventos em tempo real:** liga-se sem erro e vê tudo pelo REST ao atualizar a página. Salas `role:<ROLE>` e `operador:<sub>`; o cliente nunca filtra. Porquê: segue as permissões REST de quem trabalha com cada recurso; o ADMIN gere contas e inventário, não reconhece nem resolve alertas.
- **`operador_id` no payload dos eventos:** novo `RotaEvento` (a `Rota` completa, como o `AlertaEvento`) e `operador_id` obrigatório no `RecolhaRegistadaEvento`, no `openapi_v5.yaml`. A KAN-57 tem de publicar estas formas. Porquê: o gateway fica sem estado, sem guardar `rota_id → operador_id` em memória nem perguntar ao core a cada recolha.
- **O browser recebe o evento com o mesmo nome e o mesmo payload do MQTT** (`eventos/alerta/criado` → `alerta.criado`). Novo `NivelAtualizadoEvento` no OpenAPI para o payload que a Monitorização já publicava. Porquê: um só contrato para o MQTT e o browser, e o frontend usa os mesmos tipos do REST.
- **Cliente MQTT próprio no `experience`,** com sessão limpa (`clean: true`), client id `svc-experience-<HOSTNAME>` e QoS 1, sem `$share`, para cada réplica receber todos os eventos. Não estende o cliente da Monitorização; partilha só as constantes dos tópicos e o `lerObjetoJson`. Porquê: os eventos perdidos com um pod em baixo iam para browsers também desligados, que recarregam pelo REST; uma sessão persistente só deixaria sessões órfãs, como na KAN-83.
- **Mensagens inválidas registadas e descartadas:** JSON inválido, payload que não é objeto, tópico desconhecido, ou evento de rota ou recolha sem `operador_id` inteiro dão uma linha de log `mensagem_invalida`. Não são publicadas em `erros/leituras`. Porquê: o `svc-experience` não tem permissão para publicar, e quem publica já reporta os seus erros.
- **Sem `MQTT_URL`, o gateway aceita sockets** e avisa que os eventos em tempo real estão desligados, como a Monitorização. Cada ligação regista `socket_ligado` com o nome do pod.
- **Hook `useEventosTempoReal` no frontend:** um só socket por token, partilhado por todos os componentes que usam o hook (o mapa e os painéis da KAN-22 vão usá-lo). Aplica o `nivel.atualizado` à lista, mostra por cima dela os alertas recebidos com a página aberta, recarrega a lista depois de cada reconexão e termina a sessão quando o token é recusado. **O pedido a cada 5 segundos sai.** O estado (`NORMAL`, `AVISO`, `CRITICO`) é recalculado no browser com os limiares do `/exp/contentores` e a regra `>=`, porque o evento só traz o nível.
- **A lista de alertas só mostra os alertas recebidos com a página aberta:** depois de atualizar a página começa vazia, até a KAN-82 dar o `GET /exp/alertas`. Por isso a KAN-82 deixou de bloquear esta tarefa.
- **Testes por um só ponto de entrada:** o método do gateway que recebe cada mensagem MQTT. Os testes arrancam o gateway real numa porta aleatória e ligam sockets `socket.io-client` com tokens assinados com o segredo real, um por perfil e dois operadores. O cliente MQTT e o hook do frontend não têm testes próprios.
- **Teste de fumo `deploy/ws-smoke.sh` no k3d, à mão, fora do CI:** põe o `experience` com 2 réplicas, liga 8 sockets como supervisor, publica uma recolha e uma leitura crítica como sensor de desenvolvimento, e verifica que todos recebem `nivel.atualizado` e `alerta.criado` em menos de 5 s e que os dois pods serviram sockets. Mediu cerca de 300 ms no pior caso. O mapa sai do "Done when" desta tarefa e passa para a KAN-22.

---

Temas: [[MQTT]] · [[Segurança]] · [[Backend]] · [[Kubernetes]] · [[Decisões da Fase 3]]
