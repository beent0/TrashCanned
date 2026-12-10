---
decisao: 34
data: 2026-12-09
tickets:
  - KAN-74
---

# 34. Smoke test kind com readiness, recuperação e rollout

*KAN-74 · 2026-12-09*

**Porquê:** a KAN-74 só fica feita quando os serviços arrancam por qualquer ordem e matar um pod não perde pedidos. O smoke test em kind da decisão [[26 Validacao Kustomize e smoke test kind no CI|26]] só verificava o `GET /api/v1/health` da Experience.

- **Pedidos de dentro do cluster:** o `kind-smoke.sh` faz os pedidos com `kubectl exec` e `node`. Porquê: um `port-forward` fica preso a um só pod e não mostraria o que o Service faz durante um rollout.
- **Verificação 1:** a `ready` ([[30 Sondas live e ready nos serviços do backend|30]]) responde 200 no core, na Monitorização e na Experience. Substitui o `GET /api/v1/health` só na Experience da decisão 26.
- **Verificação 2:** o PostgreSQL passa a 0 réplicas e volta a 1. O core e a Monitorização ficam não prontos e voltam a ficar prontos, e a lista dos seus pods com o número de reinícios fica igual. Porquê escalar a 0 e não apagar o pod: o pod novo pode voltar antes de a sonda falhar três vezes, e o teste não veria a passagem a não pronto. Prova o arranque em qualquer ordem ([[31 Arranque dos serviços em qualquer ordem|31]]).
- **Verificação 3:** um ciclo de pedidos à `live` da Experience, através do Service, enquanto corre `kubectl rollout restart deploy/experience`. Falha com qualquer resposta que não seja 2xx ou se nenhum pedido passar. Prova o encerramento gracioso ([[32 Encerramento gracioso dos serviços do backend|32]]).
- **As sondas dos manifestos** apontam para `health/live` e `health/ready` nos três Deployments.
- **Verificação local:** o kind não estava instalado. O script só foi validado com `sh -n`; a primeira execução real é no CI.

---

Temas: [[Kubernetes]] · [[CI e imagens]] · [[Decisões da Fase 3]]
