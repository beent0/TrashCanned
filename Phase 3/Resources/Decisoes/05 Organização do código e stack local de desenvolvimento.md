---
decisao: 5
data: 2026-11-23
tickets:
  - KAN-53
---

# 5. Organização do código e stack local de desenvolvimento

*KAN-53 · 2026-11-23*

**Porquê:** os três deployments partilham o cliente Prisma, os DTO e o cliente MQTT, e um só projeto evita três package.json e três pipelines de CI para uma equipa de cinco em quatro semanas; o docker-compose arranca o sistema inteiro com um comando antes de haver Kubernetes.

- Um só projeto NestJS (`main/backend`) para os três deployments. Cada deployment tem o seu módulo raiz (ExperienceModule, CoreModule, MonitorizacaoModule) e a variável de ambiente SERVICE escolhe qual arranca. Porquê: se for preciso separar um deployment, o módulo raiz já é a fronteira.
- Todos usam o prefixo /api/v1 e expõem GET /api/v1/health para as sondas do Kubernetes.
- Um só Dockerfile (`main/Dockerfile`) com um target por deployment (`--target experience`, `core` ou `monitorizacao`); cada target produz a sua imagem (NFR-13). A imagem do experience inclui o build do React em public/, servido pelo @nestjs/serve-static.
- `docker compose up --build` em `main/`: postgres 16, mosquitto 2, core, monitorizacao, experience (http://localhost:8080) e o simulador.
- Mosquitto em desenvolvimento: porta 1883, ligações anónimas, sem TLS nem dynamic security, persistence true. Fica assim até à KAN-56.
- O simulador corre dentro do compose (no Kubernetes corre fora do cluster).

---

Temas: [[Backend]] · [[Docker]] · [[Decisões da Fase 3]]
