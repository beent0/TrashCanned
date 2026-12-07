---
decisao: 18
data: 2026-12-07
tickets:
  - KAN-84
---

# 18. Nível dos contentores na API

*KAN-84 · 2026-12-07*

**Porquê:** a Monitorização já guarda o nível de cada contentor na `copia_contentores` ([[15 Consumidor de leituras da Monitorização|15]]), mas nenhuma API o expunha. O `GET /exp/contentores` só reencaminhava o core, que não tem nível, por isso o dashboard mostrava os contentores sem percentagem. O WebSocket gateway (KAN-46) envia as mudanças de nível; faltava o valor inicial ao abrir ou ao reconectar.

- **O core é a fonte da lista, a Monitorização é a fonte do nível:** o `GET /exp/contentores` pede os contentores ao core (`/process/contentores`) e os níveis à Monitorização (`/process/monitorizacao/contentores`) e junta-os por `id`. Porquê: a cópia da Monitorização não tem `capacidade_l` e só é sincronizada com o core na KAN-81; um contentor novo no core aparece logo, ainda sem nível.
- **Novo `GET /process/monitorizacao/contentores`,** como no OpenAPI: lista da `copia_contentores` com `localizacao`, limiares, `ultima_recolha`, `sensor_id`, `nivel_atual` e `nivel_estado`, filtrável por `estado` (lista separada por vírgulas) e `zona`. Sem paginação e sem `capacidade_l`, que só o core tem.
- **`nivel_estado` calculado na Monitorização** com os limiares da cópia e a mesma regra `>=` dos alertas ([[16 Alertas de enchimento|17]]): `NORMAL` abaixo de `limiar_aviso`, `AVISO` a partir dele, `CRITICO` a partir de `limiar_critico`. Porquê: os limiares e o nível estão na mesma linha, e quem gera rotas também precisa deste estado.
- **Sem leituras, sem nível:** `nivel_atual` e `nivel_estado` vêm a `null` quando a cópia ainda não tem `ultima_comunicacao`, e também quando o contentor não existe na cópia. Porquê: a coluna `nivel_atual` começa a 0, e mostrar 0 % num contentor nunca lido seria falso.
- **`/exp/contentores` segue o OpenAPI:** página `{ total, page, limit, items }` com `Contentor` em snake_case (`localizacao: [lat, lon]`, `capacidade_l`, `nivel_atual`, `nivel_estado`, `limiar_aviso`, `limiar_critico`, `ultima_recolha`, `sensor_id`). `page` e `limit` com as regras das leituras (20 por omissão, máximo 100). O `App.tsx` passa a ler `items`. O estado do sensor sai da lista, porque o `Contentor` só tem `sensor_id`.
- **Filtros e paginação na Experience, em memória, depois da junção:** `zona` e `estado` filtram a lista já junta; um filtro `estado` exclui os contentores sem nível. Fica um comentário `shortcut:`: com milhares de contentores, os filtros passam para os serviços.
- **Valor de `estado` inválido dá 400** nos dois endpoints.
- **Monitorização indisponível dá 502,** como já acontecia com o core. Porquê: igual ao que existe e mais simples do que devolver a lista sem níveis.
- **`estado` repetido na query dá 400:** `?estado=AVISO&estado=CRITICO` chega como array; a lista vem numa só vez, separada por vírgulas.
- **Validação da query partilhada:** `inteiro`, `lerEstados` e o tipo `NivelEstado` ficam num só módulo do backend, usado pelas leituras e pelos dois endpoints de contentores.
- **`ServiceAuthGuard` registado na Monitorização:** a decisão [[16 Autenticacao JWT e controlo de acesso RBAC|16]] previa-o, mas o `MonitorizacaoModule` não o registava, e os `/process/monitorizacao/*` respondiam sem token. Corrigido na revisão desta tarefa.
- **O dashboard só lê a primeira página (100 contentores):** comentário `shortcut:` no `App.tsx`; a paginação fica para a KAN-22. Um erro ao carregar aparece por cima da lista e desaparece no pedido seguinte que corra bem.
- **O dashboard volta a pedir a lista a cada 5 segundos:** comentário `shortcut:` no `App.tsx`; sai quando a KAN-46 enviar o `nivel.atualizado` pelo Socket.IO.
- **Testes pelos dois controladores:** o da Monitorização com um Prisma falso, como o das leituras, e o da Experience com um `fetch` falso para o core e a Monitorização. O cálculo do estado e a junção são testados através deles, sem testes próprios. Porquê: menos pontos de teste, e os testes não dependem de como o código está dividido por dentro. A ligação real foi verificada no docker-compose com o simulador.

---

Temas: [[Monitorização]] · [[Backend]] · [[Segurança]] · [[Decisões da Fase 3]]
