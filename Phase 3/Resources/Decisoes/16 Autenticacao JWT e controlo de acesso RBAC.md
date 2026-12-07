---
decisao: 16
data: 2026-12-06
tickets:
  - KAN-26
---

# 16. Autenticação JWT e controlo de acesso RBAC

*KAN-26 · 2026-12-06*

**Porquê:** o endpoint temporário `GET /api/v1/contentores` da decisão [[12 Base de dados migrações Prisma, utilizadores por serviço e seed no docker-compose|12]] estava aberto sem autenticação e o `seed.mts` tinha uma hash fictícia que impedia qualquer login. Era necessário proteger a Experience API por perfil (`ADMIN`, `SUPERVISOR`, `OPERADOR`, `TECNICO`) e fechar os endpoints internos `/api/v1/process/*`.

- **Apenas `access_token` JWT (`Bearer`, `expires_in: 3600`), sem refresh token**, alinhado com o `openapi_v5.yaml`. Porquê: mantém o fluxo simples e sem estado no servidor durante a Fase 3.
- **Hashing com `bcryptjs`:** substitui o placeholder do `seed.mts` pela hash real da palavra-passe de desenvolvimento (`trashcanned`) nos quatro utilizadores de teste (`admin@trashcanned.pt`, `supervisor@trashcanned.pt`, `operador@trashcanned.pt`, `tecnico@trashcanned.pt`). A comparação usa uma hash fictícia quando o e-mail não existe para manter o tempo de resposta constante, e contas com `ativo = false` recebem `401`.
- **Rate limiting em memória no `experience` (`POST /api/v1/exp/auth/login`):** bloqueia com `429 Too Many Requests` após 5 tentativas falhadas (`401`) numa janela deslizante de 60 segundos por IP, limpando o contador após um login bem-sucedido. Porquê: evita introduzir Redis na stack apenas para o limite de tentativas.
- **Guards globais por serviço:** `JwtAuthGuard` + `RolesGuard` registados via `APP_GUARD` no `ExperienceModule`, e `ServiceAuthGuard` (`Authorization: Bearer <INTERNAL_SERVICE_TOKEN>`) registado via `APP_GUARD` no `CoreModule` e `MonitorizacaoModule`. Rotas públicas (`GET /api/v1/health` e `POST /api/v1/*/auth/login`) são explicitamente marcadas com `@Public()`.
- **Remoção do atalho `GET /api/v1/contentores`:** substituído por `GET /api/v1/exp/contentores` (protegido por JWT para os 4 perfis) → `GET /api/v1/process/contentores` (protegido por token de serviço), atualizando o `compose-smoke.sh` para autenticar primeiro.
- **Segredos de desenvolvimento:** `JWT_SECRET` e `INTERNAL_SERVICE_TOKEN` definidos com valores por omissão no `docker-compose.yml` (`.env.example`) e no Secret `trashcanned-auth` da base Kustomize.

---

Temas: [[Segurança]] · [[Backend]] · [[Base de dados]] · [[Decisões da Fase 3]]
