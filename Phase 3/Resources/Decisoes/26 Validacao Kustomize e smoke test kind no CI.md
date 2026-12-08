---
decisao: 26
data: 2026-12-08
tickets:
  - KAN-76
---

# 26. Validação de manifestos Kustomize e smoke test em kind no CI

*KAN-76 · 2026-12-08*

**Porquê:** até aqui o CI validava o `docker-compose.yml` e construía as imagens Docker, mas erros nos manifestos Kustomize ou na sequência de arranque em Kubernetes só eram descobertos manualmente ao correr `deploy/local.sh` em `k3d`.

- **Validação estática em todos os PRs (`k8s-manifests`):** renderiza `deploy/base`, `deploy/overlays/local` e `deploy/overlays/homelab` (com `.env` temporário copiado de `.env.example`) via `kubectl kustomize` e valida os esquemas com `kubeconform -strict -summary`.
- **Smoke test em cluster real (`k8s-smoke` + `main/deploy/kind-smoke.sh`):** corre em `push` para `main`, PRs com a label `k8s-smoke` ou PRs que alterem `main/deploy/`, `main/Dockerfile`, `main/simulator/` ou o workflow de CI.
- **Imagens do próprio PR em `kind`:** após o job `images` aquecer a cache GHA, o job `k8s-smoke` carrega as 4 imagens recém-construídas (`core`, `monitorizacao`, `experience`, `migrate`) com tag `ci-smoke` e reescreve `imagePullPolicy: Always` para `IfNotPresent` ao aplicar `deploy/overlays/local`, garantindo que `kind` testa exatamente o código do PR em vez de `:latest` no GHCR.
- **Verificação ponta-a-ponta:** aguarda os Jobs `migrate` e `mosquitto-init` e todos os `StatefulSet`/`Deployment` ficarem prontos, verifica `GET /api/v1/health` no `experience` por `port-forward`, liga o simulador por TLS na porta `8883` (`port-forward` ao `mosquitto`) e confirma que pelo menos uma leitura chega a `monitorizacao.leituras` no PostgreSQL. Em caso de falha, recolhe `get all,events`, `describe pods` e os logs de todos os pods.

---

Temas: [[CI e imagens]] · [[Kubernetes]] · [[Decisões da Fase 3]]
