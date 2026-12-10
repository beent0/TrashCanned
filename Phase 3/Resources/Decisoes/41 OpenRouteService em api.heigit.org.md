---
decisao: 41
data: 2026-12-10
tickets:
  - KAN-108
---

# 41. OpenRouteService em api.heigit.org

*KAN-108 · 2026-12-10*

**Porquê:** o adaptador de otimização ([[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]]) chamava `https://api.openrouteservice.org/optimization`. A HeiGIT anunciou o fim desse domínio a 28 de abril de 2026 e desligou-o em novembro de 2026. Com o domínio desligado, cada geração de rotas falhava no ORS e caía sempre na alternativa sem otimização, mesmo com `ORS_API_KEY`.

- **Novo URL:** o adaptador chama `https://api.heigit.org/vroom/v0`, o substituto que a HeiGIT indica para `/optimization`. A chave, o cabeçalho `Authorization` e o corpo do pedido e da resposta (VROOM) não mudam; a chave antiga já tem acesso ao novo domínio.
- **Continua fixo no código, sem variável `ORS_URL`:** mantém-se a escolha da [[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]] de não ter um URL configurável. Porquê: só existe um ORS em uso, e uma variável a mais é configuração que ninguém muda.
- **Corrigido no ramo da KAN-108:** a mudança é pequena e não tem a ver com calibrações, mas foi feita aqui para a geração de rotas voltar a otimizar sem esperar por outro ticket.
- **`/directions` (KAN-91):** passa a `https://api.heigit.org/openrouteservice/v2/directions`. O ramo da KAN-91 ainda usa o domínio antigo e tem de mudar antes de entrar no `main`.
- **Testes:** o teste do adaptador confirma o novo URL. Não houve teste contra o serviço real.

Fonte: [anúncio da HeiGIT](https://ask.openrouteservice.org/t/deprecating-api-openrouteservice-org-in-favour-of-api-heigit-org/7912).

---

Temas: [[Rotas]] · [[Backend]] · [[Decisões da Fase 3]]
