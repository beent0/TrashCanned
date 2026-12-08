---
decisao: 28
data: 2026-12-08
tickets:
  - KAN-89
---

# 28. Imagens públicas puxadas pelo próprio `kind` no smoke test

*KAN-89 · 2026-12-08*

**Porquê:** o job `k8s-smoke` ([[26 Validacao Kustomize e smoke test kind no CI|26]]) falhava no passo "Load images into kind" com `ctr: content digest sha256:8e23b8ba…: not found`. Esse digest é o manifesto `linux/arm/v6` de `postgres:16-alpine`: o `docker pull` no runner só descarrega `linux/amd64`, mas o `kind load docker-image` importa com `--all-platforms` e procura as plataformas que nunca foram descarregadas. O `eclipse-mosquitto:2` é igualmente multi-plataforma e está exposto à mesma falha.

- **Deixar de pré-carregar as imagens públicas:** o passo "Pull infrastructure images" sai do CI e `postgres:16-alpine` e `eclipse-mosquitto:2` saem do `kind load`. O nó do `kind` puxa-as do Docker Hub, porque não declaram `imagePullPolicy` e usam uma tag que não é `latest`, o que dá `IfNotPresent`. Porquê: é a correção que remove código em vez de acrescentar.
- **Só as 4 imagens `ci-smoke` continuam pré-carregadas** (`core`, `monitorizacao`, `experience`, `migrate`): são de plataforma única e não estão em nenhum registo, por isso o `kind` continua a testar exatamente o código do PR ([[26 Validacao Kustomize e smoke test kind no CI|26]]).
- **Alternativas rejeitadas:** `docker pull --platform linux/amd64`, porque com o image store containerd do Docker o índice multi-plataforma fica e o import falharia na mesma; `docker save --platform` + `kind load image-archive`, que funciona mas acrescenta passos sem ganho.
- **Risco aceite:** o smoke test passa a depender do Docker Hub estar acessível a partir do nó do `kind` e do limite de pulls anónimos (2 pulls por execução).
- **Perfil AppArmor do `mosquitto` descarregado no runner:** com as imagens já carregadas, o broker em `kind` falhava com `Error: Unable to open config file '/mosquitto/config/mosquitto.conf'` e o Job `mosquitto-init` esgotava o tempo. O AppArmor do runner (Ubuntu 26.04) traz um perfil `mosquitto` associado a `/usr/sbin/mosquitto` que só deixa ler `/etc/mosquitto`. Os pods do `kind` correm sem perfil próprio, por isso o broker apanha esse perfil. O job `k8s-smoke` corre `sudo apparmor_parser -R /etc/apparmor.d/mosquitto` antes de criar o cluster. Porquê: o problema é do anfitrião do CI e não dos manifestos (em `k3d` e num `kind` local sem AppArmor o broker arranca). O passo falha de propósito se o perfil deixar de existir, para não esconder uma mudança no runner.
- **Âmbito só no CI:** o `kind-smoke.sh`, os manifestos Kustomize e o fluxo local em `k3d` ficam iguais.
- **Verificação:** o `k8s-smoke` tem de passar no PR (corre sozinho porque o PR altera o workflow) e na primeira execução em `main` depois do merge.

---

Temas: [[CI e imagens]] · [[Kubernetes]] · [[Decisões da Fase 3]]
