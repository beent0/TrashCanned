---
decisao: 25
data: 2026-12-08
tickets:
  - KAN-28
  - KAN-87
---

# 25. Geração de rotas com OpenRouteService e alternativa sem otimização

*KAN-28 · 2026-12-08*

**Porquê:** o UC19 ("Gerar rota automaticamente") estava no diagrama UC19_v3 e no `openapi_v5.yaml`, mas nada escrevia em `rotas`, `paragens` ou `depositos`. Não havia depósito, nem ligação ao OpenRouteService (ORS). Sem rotas, o resto do fluxo (aprovar, iniciar, registar recolhas: KAN-57) e a demonstração final não avançam.

- **ORS público com chave opcional:** o adaptador chama `api.openrouteservice.org/optimization` (VROOM) com a chave `ORS_API_KEY`, que vem do `.env` no docker-compose e do Secret opcional `trashcanned-ors` no Kubernetes. Sem chave, o adaptador responde 503 logo e a rota é gerada pela alternativa sem otimização. Porquê: alojar o ORS pede vários GB de RAM e um grafo dos Açores, pesado de mais para o docker-compose e o k3d; e assim o desenvolvimento, a CI e a demonstração funcionam sem chave.
- **Chamada ao ORS:** um só camião com o perfil `driving-hgv`, a partir do depósito e de volta a ele. Cada contentor é um job com `priority` 100 se estiver CRITICO e 0 se estiver AVISO. Não há capacidade nem janelas horárias. O adaptador converte `[lat, lng]` ↔ `[lng, lat]`, espera 10 s e não repete o pedido. Sem chave, timeout, erro de rede, resposta que não seja 2xx ou resposta incompleta (incluindo contentores por atribuir) → 503. Porquê: sem limite de capacidade, a prioridade não muda a rota de hoje, mas fica pronta se um dia houver limite; e o Process só precisa de um sinal para usar a alternativa.
- **Alternativa sem otimização (`otimizada = false`):** vizinho mais próximo a partir do depósito, pela distância em linha reta (haversine). Em caso de empate ganha o id de contentor menor, para o resultado ser sempre o mesmo. A distância é a volta completa até ao depósito, arredondada a 2 casas, e a duração fica `null`. Porquê: não há tempo de estrada real, por isso não se inventa um; o supervisor vê a rota marcada como não otimizada antes de a aprovar.
- **Depósitos:** um depósito no seed, perto dos contentores do simulador em Ponta Delgada, e só endpoints de leitura: `GET /system/depositos` e `GET /system/depositos/{id}`. Criar, alterar ou apagar depósitos fica de fora. O seed procura o depósito pelo nome e cria-o ou atualiza-o, em vez de `upsert` (decisão [[12 Base de dados migrações Prisma, utilizadores por serviço e seed no docker-compose|12]]). Porquê: a tabela não tem coluna única, e o seed continua a poder correr em cada `up`.
- **Depósito e data por omissão:** sem `deposito_id`, usa-se o depósito de menor id; sem depósitos, o pedido manual recebe 422 e o temporizador regista um erro. Sem `data`, usa-se o dia de hoje nos Açores (`Atlantic/Azores`). Datas impossíveis como `2026-02-30` dão 400. Porquê: o JavaScript passa-as para o dia seguinte em vez de as recusar.
- **Uma rota por data e depósito:** uma migração cria um índice único em `rotas (data, deposito_id)`. O `POST /system/rotas` grava numa só transação: sem rota, cria-a; com rota GERADA, substitui-a (apaga-a só se ainda estiver GERADA); com rota APROVADA, EM_CURSO ou CONCLUIDA, responde 409. Uma inserção concorrente também dá 409. O temporizador grava com `substituir: false`. Porquê: o supervisor pode voltar a gerar a rota mais tarde, com mais contentores cheios, mas nunca muda uma rota já entregue a um operador; e o temporizador nunca apaga uma rota feita à mão enquanto esperava pelo ORS.
- **Contentores elegíveis:** os que estão em AVISO ou CRITICO na Monitorização (nível ≥ `limiar_aviso`; sem leituras não há estado). Ficam de fora os que têm uma paragem por recolher numa rota APROVADA ou EM_CURSO, de qualquer data ou depósito; as rotas GERADA não contam. O Process lê esses contentores em `GET /system/rotas/contentores-pendentes` antes de otimizar, e a gravação volta a filtrá-los na transação. Se não sobrar nenhum, é 422 (manual) ou só um registo (temporizador). Porquê: dois camiões nunca vão ao mesmo contentor, a distância do ORS corresponde às paragens gravadas, e um rascunho esquecido não bloqueia contentores.
- **409 antes de ler os contentores:** o Process vê primeiro o estado da rota do dia. Porquê: os contentores de uma rota aprovada estão pendentes, e o supervisor recebia "nenhum contentor" em vez do 409. Até a KAN-87 trazer os endpoints de leitura de rotas, o Process lê esse estado diretamente no schema `core`, a única leitura que não passa pela System API.
- **Temporizador às 06:00 dos Açores:** `@Cron('0 6 * * *', { timeZone: 'Atlantic/Azores' })` no `core`. As duas réplicas disparam; cada execução abre uma transação com `pg_try_advisory_xact_lock(28, 1)` e quem não obtém o lock só regista `lock_ocupado`. A transação dura até 60 s, mais do que as quatro chamadas seguidas de até 15 s cada. Se o dia já tiver rota, em qualquer estado, o temporizador não chama o ORS. Porquê: com o pool do Prisma, um lock de sessão (`pg_try_advisory_lock`, o do texto original do ticket) podia ficar preso numa ligação; o de transação liberta-se no COMMIT ou ROLLBACK. O par `(28, 1)` não colide com os outros locks.
- **Chamadas entre serviços por HTTP:** o Process fala com a System API e com a Monitorização por HTTP, com o token interno, como o resto do `core` e como o UC19_v3 desenha. Cada chamada desiste ao fim de 15 s (502). O docker-compose passa a dar `MONITORIZACAO_URL` ao `core`.
- **Evento `rota.gerada`:** publicado em `eventos/rota/gerada` (QoS 1) depois do COMMIT, com a rota completa tal como o REST a devolve (`RotaEvento`, decisão [[20 WebSocket gateway e eventos em tempo real no dashboard|20]]), com `estado: GERADA` e `operador_id: null`. Se a publicação falhar, fica registada e o pedido devolve a rota na mesma. Porquê: a rota já está gravada; responder com erro levava o supervisor a gerá-la outra vez com outro id.
- **Rotas sem operador no gateway:** substitui uma regra da decisão [[20 WebSocket gateway e eventos em tempo real no dashboard|20]]. Num evento `eventos/rota/*`, `operador_id: null` vai só para `role:SUPERVISOR`; um inteiro vai para o supervisor e para esse operador, como antes; outro valor é registado como `mensagem_invalida` e descartado. Um `recolha.registada` continua a exigir um operador. Porquê: uma rota acabada de gerar ainda não tem operador e, com a regra antiga, nunca chegava ao supervisor.
- **Geração manual:** `POST /exp/rotas/gerar` só para SUPERVISOR, com `{data?, deposito_id?}`, encaminha para `POST /process/rotas/gerar` e devolve 201, 400, 409 ou 422. Os endpoints de leitura de rotas e o ecrã de rotas com o botão "Gerar rota" passaram para a **KAN-87**.
- **Verificação no docker-compose, com o `core` em 2 réplicas e sem chave do ORS:**
  - Sem contentores cheios, 422; como operador, 403; com uma data errada, 400.
  - Com o `Dumpster_01` a 97 % e o `Dumpster_02` a 85 %, a rota saiu GERADA, não otimizada, do depósito pelo `Dumpster_02` e pelo `Dumpster_01`, com 3,26 km (conferidos à mão). Gerar outra vez substituiu-a.
  - Com a rota APROVADA, 409; para o dia seguinte, 422, porque os contentores estão pendentes.
  - O `rota.gerada` chegou ao supervisor com a rota completa e não ao operador.
  - Com o temporizador a correr de minuto a minuto numa imagem temporária, só uma réplica gerou a rota e a outra registou `lock_ocupado`; no minuto seguinte, `rota_existente`.
  - O caminho otimizado com uma chave real do ORS só está coberto pelos testes, com um ORS falso.

---

Temas: [[Rotas]] · [[Backend]] · [[MQTT]] · [[Base de dados]] · [[Kubernetes]] · [[Decisões da Fase 3]]
