---
decisao: 59
data: 2026-12-10
tickets:
  - KAN-115
---

# 59. Tabela de sensores do simulador com scroll próprio à altura do mapa

*KAN-115 · 2026-12-10*

**Porquê:** com muitos sensores (sobretudo depois de [[57 Adicionar contentores ao simulador com a password MQTT do sensor|57]]), o cartão **Sensores** do painel ([[55 Painel do simulador com o estilo do dashboard e mapa ao vivo|55]]) crescia para lá do mapa e empurrava **Zonas** para baixo.

- **Mesma altura que o mapa:** a altura do mapa passa a ser a variável CSS `--altura-mapa`; o cartão Sensores tem `max-height` igual à do cartão do mapa (`--altura-mapa` + 80px de padding, borda e cabeçalho) e `overflow: auto`.
- **Cabeçalho fixo:** os `th` da tabela ficam `sticky` no topo do cartão durante o scroll.
- **Ecrãs estreitos:** abaixo de 1000px o layout continua empilhado; o mapa tem 420px e o cartão Sensores acompanha.
- **Só CSS:** sem mudanças no servidor nem no JS do painel.
- **Testes:** verificado com Chromium headless e 40 sensores: os dois cartões têm a mesma altura e o cabeçalho fica visível com scroll.

---

Temas: [[Simulador]] · [[Decisões da Fase 3]]
