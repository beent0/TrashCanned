---
decisao: 56
data: 2026-12-10
tickets:
  - KAN-112
---

# 56. Selecionar no mapa a localização de um contentor

*KAN-112 · 2026-12-10*

**Porquê:** no formulário de contentores do administrador só se podia escrever a latitude e a longitude à mão, o que obrigava a procurar as coordenadas noutro sítio.

- **Os dois caminhos:** os campos de latitude e longitude ficam como estavam. O botão **Selecionar no mapa**, ao criar e ao editar, abre um modal com um mapa Leaflet.
- **Centro inicial:** as coordenadas do formulário quando são válidas (zoom 16), senão Ponta Delgada (zoom 14). Um campo vazio conta como inválido, não como 0.
- **Contexto:** os outros contentores aparecem como marcadores cinzentos; o contentor em edição aparece como pino inicial.
- **Escolher:** um clique põe ou move um só pino e mostra as coordenadas. **Confirmar** preenche os campos arredondados a 6 casas decimais; **Cancelar**, Escape ou um clique fora fecham sem mudar nada.
- **Lógica pura:** validação, arredondamento e centro inicial ficam em `coordenadas.ts`, com testes unitários; o mapa do dashboard passa a usar o mesmo centro por omissão.
- **Fora de âmbito:** procurar por morada (geocodificação).
- **Testes:** testes unitários das coordenadas. O modal é verificado à mão no browser, porque o frontend não tem ambiente de testes de DOM.

---

Temas: [[Decisões da Fase 3]]
