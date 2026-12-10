---
decisao: 42
data: 2026-12-10
tickets:
  - KAN-91
---

# 42. Distância e duração por estrada ao ajustar rotas com ORS directions

*KAN-91 · 2026-12-10*

**Porquê:** o ajuste de paragens da rota ([[30 Ciclo de vida das rotas aprovar, ajustar, iniciar e registar recolhas|30]]) preservava a ordem definida pelo supervisor, mas recalculava a distância em linha reta (haversine) e deixava `duracao_estimada_min` a `null`. O supervisor via métricas menos precisas após reordenar ou remover paragens do que na geração inicial da rota ([[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]]).

- **Endpoint interno na System API (`POST /system/otimizacao/direcoes`):** o adaptador `OtimizacaoOrs` passa a expor `direcoes()`, que chama `POST https://api.heigit.org/openrouteservice/v2/directions/driving-hgv` (domínio da [[41 OpenRouteService em api.heigit.org|41]]) com o circuito fechado `[depósito, ...paragens, depósito]` convertido para `[lng, lat]`, `instructions: false` e `geometry: false`. A ordem enviada é respeitada sem reotimização.
- **Sinal único de indisponibilidade (`503`):** tal como em `/system/otimizacao/calcular` ([[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]]), ausência de `ORS_API_KEY`, timeout de 10 s, erro de rede, resposta não-2xx ou ausência de `routes[0].summary` devolvem `503 ServiceUnavailableException`.
- **Fallback automático no `CicloVidaRotas.ajustar`:** o Process chama `POST /system/otimizacao/direcoes` antes de gravar as paragens ajustadas. Quando o ORS responde, a rota guarda `distancia_estimada_km` e `duracao_estimada_min` reais por estrada com `otimizada: false` (porque a sequência foi escolhida pelo supervisor). Quando devolve `503` ou `502`, regista `fallback_direcoes_rota` e calcula `distanciaCircuitoKm` em linha reta com `duracao_estimada_min: null`.
- **Sem alterações no frontend:** a `VistaRotas` já apresenta `distancia_estimada_km` e `duracao_estimada_min` devolvidos pela API após o `PUT /exp/rotas/{id}/ajustar`.

---

Temas: [[Rotas]] · [[Backend]] · [[Decisões da Fase 3]]