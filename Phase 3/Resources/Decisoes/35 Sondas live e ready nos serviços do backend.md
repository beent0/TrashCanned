---
decisao: 35
data: 2026-12-09
tickets:
  - KAN-74
---

# 35. Sondas live e ready nos serviços do backend

*KAN-74 · 2026-12-09*

**Porquê:** o core, a Monitorização e a Experience tinham um só `GET /api/v1/health` estático, usado pelas sondas de readiness e liveness ([[05 Organização do código e stack local de desenvolvimento|5]], [[09 Manifestos Kubernetes base Kustomize|9]]). Respondia 200 mesmo com o PostgreSQL ou o broker em baixo, e o Kubernetes mandava tráfego para pods que só podiam falhar.

- **Dois endpoints por serviço:** `GET /api/v1/health/live` (o processo responde) e `GET /api/v1/health/ready` (as dependências do próprio serviço respondem). O `GET /api/v1/health` fica como alias do `live`, com o mesmo corpo `{ status, service }`, para o docker-compose e o CI. Substitui a sonda única das decisões 5 e 9.
- **Liveness não verifica nada externo.** Porquê: uma falha do PostgreSQL ou do broker não deve reiniciar o pod, só tirá-lo do tráfego.
- **`ready` usa o `@nestjs/terminus`; `live` é um handler simples.** Porquê: depois do SIGTERM o terminus responde 503 a todas as verificações, e só a `ready` deve mudar.
- **Matriz de readiness:** core e Monitorização verificam PostgreSQL e MQTT; a Experience só MQTT, porque não usa base de dados. Nenhum serviço verifica outro serviço nosso por HTTP. Porquê: uma falha num serviço tiraria os três do tráfego ao mesmo tempo; as chamadas entre serviços já devolvem 502 sozinhas.
- **PostgreSQL:** um `SELECT 1` com o utilizador da base de dados do próprio serviço ([[22 Migrações da base de dados no Kubernetes|22]]). Esse utilizador só tem password depois do Job `migrate`, por isso passar a verificação quer dizer também que as migrações correram.
- **MQTT:** um indicador que lê se o cliente MQTT do serviço está ligado. Cada serviço MQTT expõe só isso (`EstadoMqtt`), e o indicador não mexe no cliente.
- **Cada verificação desiste ao fim de 2 s** e a `ready` responde 503, com o corpo do terminus a dizer qual falhou e o erro da base de dados.
- **Uma verificação da base de dados de cada vez:** o timeout não cancela a consulta, que fica com a sua ligação do pool. Enquanto um `SELECT 1` está pendurado, as verificações seguintes falham logo, em vez de ocuparem mais ligações. A verificação é um só provider no módulo Prisma global, partilhado pela readiness e pelo consumidor da Monitorização ([[36 Arranque dos serviços em qualquer ordem|36]]).
- **Sem `startupProbe`:** o arranque não bloqueia, por isso não é preciso.
- **Atalho:** uma consulta que nunca termina (por exemplo, uma ligação TCP meio aberta) deixa a `ready` em baixo até terminar. Fica na KAN-109, que limita a própria consulta e o `$disconnect()`.
- **Testes:** os três serviços arrancam nos testes e2e com o Prisma e o `mqtt` simulados. A `live` responde 200 com tudo em baixo, a `ready` segue a matriz, e uma base de dados pendurada dá 503 em menos de 3 s sem abrir uma segunda consulta.

---

Temas: [[Kubernetes]] · [[Backend]] · [[Base de dados]] · [[MQTT]] · [[Decisões da Fase 3]]
