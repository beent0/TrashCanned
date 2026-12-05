---
decisao: 8
data: 2026-11-30
tickets:
  - KAN-73
---

# 8. Imagens Docker no GitHub Container Registry e cluster local

*KAN-73 · 2026-11-30*

**Porquê:** com as imagens num registo, a equipa, o cluster local (k3d) e o homelab só têm de fazer pull, sem build local; o CI passa a construir cada imagem uma só vez.

- **Um ticket, um ramo, um PR:** KAN-73 (imagens no GHCR), depois KAN-51 reduzida ao necessário para correr localmente (sem TLS nem NetworkPolicy, que passam para a KAN-79), depois KAN-75 (k3d). A KAN-76 (smoke test em kind no CI) fica para depois. Porquê: o CLAUDE.md pede um ramo por ticket e cada PR fica revisível sozinho.
- **Cluster local com k3d** (k3s dentro do Docker), instalado com `paru -S k3d-bin` e `sudo pacman -S kubectl`. Porquê: é descartável, não deixa um serviço systemd no portátil e é o que a KAN-75 já prevê.
- **Job de CI em matriz** (`core`, `monitorizacao`, `experience`, `simulator`) com `docker/build-push-action`: faz push só em push para `main`; nos PR só constrói. Substitui o `docker compose build`; o `docker compose config --quiet` mantém-se. Porquê: evita construir cada imagem duas vezes.
- **Pacotes públicos** `ghcr.io/beent0/trashcanned-<serviço>`, tornados públicos à mão nas definições do pacote depois do primeiro push (o `GITHUB_TOKEN` não muda a visibilidade). Porquê: o repositório já é público e as imagens não têm segredos; assim ninguém precisa de PAT para fazer pull.
- **Só `linux/amd64`.** Porquê: o arm64 com QEMU torna o CI 3 a 5 vezes mais lento e nenhum ambiente da equipa precisa dele por agora.
- **Tags:** SHA curto (`sha-abc1234`) e `latest` em `main`; sem tags semver por agora.

---

Temas: [[CI e imagens]] · [[Docker]] · [[Kubernetes]] · [[Decisões da Fase 3]]
