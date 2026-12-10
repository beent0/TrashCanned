---
decisao: 32
data: 2026-12-09
tickets:
  - KAN-94
---

# 32. Limite de login por cliente atrás do Ingress

*KAN-94 · 2026-12-09*

**Porquê:** o limite de tentativas de login ([[16 Autenticacao JWT e controlo de acesso RBAC|16]]) conta as falhas por IP. Atrás do Ingress Traefik ([[25 Hardening Kubernetes TLS Ingress 8883 e NetworkPolicy|25]]), o Express não confiava no proxy, por isso `req.ip` era o IP do pod do Ingress para todos os clientes. Bastavam 5 palavras-passe erradas num minuto, vindas de qualquer pessoa, para todos os utilizadores receberem `429` durante 1 minuto.

- **Confiar em exatamente 1 salto (`trust proxy` = 1):** o Traefik encaminha diretamente para o serviço `experience`, sem mais nenhum proxy à frente. O IP do cliente passa a ser a última entrada do `X-Forwarded-For`, que é a que o Traefik acrescenta. O valor é fixo, sem variável de ambiente. Porquê: só há um salto em todos os ambientes Kubernetes, e o Traefik substitui o `X-Forwarded-For` enviado por clientes não confiáveis, por isso um cliente não consegue escolher o próprio balde.
- **Aplicado aos três serviços:** a configuração HTTP (prefixo `api/v1` e `trust proxy`) saiu do `bootstrap` para uma função exportada, `configurarApp`, chamada para qualquer `SERVICE`. Só o `experience` lê o IP do cliente; nos outros é inofensivo. O `LoginRateLimiter` e o controlador de login não mudaram.
- **Falha aceite no docker-compose:** aí o `experience` está exposto diretamente em `:8080`, por isso um cliente pode forjar o `X-Forwarded-For` e fugir ao limite. Aceite por ser só de desenvolvimento e marcado com um comentário `shortcut:`. Ficam fora de âmbito um armazenamento partilhado do limite entre réplicas e um número de saltos configurável.
- **Testes:** um teste supertest monta a app com `configurarApp`, simula o login do core com `401` e verifica que 5 falhas do cliente A dão `429` ao A mas não ao B. Verifica também que um `X-Forwarded-For` forjado à frente do IP real não muda o balde.

---

Temas: [[Segurança]] · [[Backend]] · [[Kubernetes]] · [[Decisões da Fase 3]]
