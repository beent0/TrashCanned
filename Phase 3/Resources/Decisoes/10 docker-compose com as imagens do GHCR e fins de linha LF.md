---
decisao: 10
data: 2026-11-30
tickets:
  - KAN-80
---

# 10. docker-compose com as imagens do GHCR e fins de linha LF

*KAN-80 · 2026-11-30*

**Porquê:** os colegas devem conseguir correr o sistema no Docker Desktop (Windows ou Mac) só com `git clone` e o docker-compose, sem construir imagens que o CI já publica (decisão [[08 Imagens Docker no GitHub Container Registry e cluster local|8]]) e sem ficheiros estragados por fins de linha CRLF.

- **`image: ghcr.io/beent0/trashcanned-<serviço>:latest` ao lado do `build:`** nos quatro serviços da aplicação (`core`, `monitorizacao`, `experience`, `simulator`); o PostgreSQL e o Mosquitto não mudam. Porquê: `docker compose pull` traz as imagens do último `main` sem login, e `docker compose up --build` continua a construir a partir do código local.
- **`pull_policy` por omissão (`missing`).** Porquê: `always` torna cada `up` mais lento e falha sem rede; `build` voltava a construir sempre. O README explica que uma imagem construída com `--build` fica com a mesma tag e esconde a do GHCR até ao próximo `docker compose pull`.
- **Tag fixa `:latest`**, sem variável `${TAG}`. Porquê: ninguém precisa de fixar uma versão no docker-compose por agora; os overlays do Kubernetes já fixam `sha-<SHA curto>` (decisão [[09 Manifestos Kubernetes base Kustomize|9]]).
- **`.gitattributes` na raiz com `* text=auto eol=lf`**, com `git add --renormalize .` no mesmo commit (hoje não havia ficheiros com CRLF). Porquê: com `core.autocrlf=true` no Windows, ficheiros como o `mosquitto.conf` chegavam aos contentores Linux com CRLF; o Git deteta os binários (PDF, PNG, XLSX) e não os converte.
- **Independente da KAN-51.** Porquê: não mexe na montagem do `mosquitto.conf` nem nos manifestos, por isso os dois ramos não entram em conflito.

---

Temas: [[Docker]] · [[CI e imagens]] · [[Decisões da Fase 3]]
