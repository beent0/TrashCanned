---
decisao: 60
data: 2026-12-11
tickets:
  - KAN-116
---

# 60. Trajeto da rota fica verde troço a troço com as recolhas

*KAN-116 · 2026-12-11*

**Porquê:** no mapa da rota ([[45 Mapa da rota com paragens numeradas e depósito S|45]]) as paragens recolhidas ficavam verdes, mas o trajeto ficava todo laranja até ao fim, por isso não se via que parte da rota já estava feita.

- **Um troço por paragem:** o trajeto (pelas ruas com ORS, [[44 Trajeto das rotas pelas ruas com ORS directions|44]], ou em linhas retas) é dividido em troços: depósito → paragem 1, paragem 1 → paragem 2, …, última paragem → depósito.
- **Corte no ponto mais próximo, sempre para a frente:** cada paragem corta o trajeto no ponto mais próximo dela, procurado só depois do corte anterior. Porquê: o trajeto pelas ruas não passa exatamente nas coordenadas das paragens e pode passar perto de uma paragem antes de a visitar.
- **Verde quando a paragem de chegada está recolhida:** cada troço fica verde (`#9cd35e`, a cor das paragens recolhidas) quando a paragem onde termina está recolhida; o regresso ao depósito fica verde quando todas estão. Funciona também se as paragens forem recolhidas fora de ordem.
- **Reenquadramento:** o mapa a reenquadrar-se a cada leitura vinha da imagem antiga no k3d (pod `experience` de antes da correção da [[58 Mapa da rota só se reenquadra quando a rota ou as paragens mudam|58]]), não de código novo.
- **Testes:** testes unitários de `dividirEmTrocos` (linhas retas, trajeto pelas ruas com pontos intermédios, paragem visitada depois de o trajeto já ter passado perto dela, trajeto vazio).

---

Temas: [[Rotas]] · [[Decisões da Fase 3]]
