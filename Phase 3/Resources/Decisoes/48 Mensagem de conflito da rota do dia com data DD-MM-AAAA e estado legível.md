---
decisao: 48
data: 2026-12-10
tickets:
  - KAN-111
---

# 48. Mensagem de conflito da rota do dia com data DD/MM/AAAA e estado legível

*KAN-111 · 2026-12-10*

**Porquê:** o 409 mostrava `A rota de 2026-12-10 já está CONCLUIDA…`, com a data em ISO e o estado como nome do enum, e o supervisor lê isto no ecrã.

- **Formato:** `A rota de 10/12/2026 já está concluída e não pode ser substituída.`, com os estados `gerada`, `aprovada`, `em curso` e `concluída`.
- **Todos os 409 da gravação da rota do dia:** `foi alterada entretanto` e `Já existe uma rota para … neste depósito` também mostram a data em DD/MM/AAAA. Porquê: vêm do mesmo pedido, e uma data em dois formatos confunde.
- O código HTTP e o contrato da API ficam iguais; só muda o texto.

---

Temas: [[Rotas]] · [[Decisões da Fase 3]]
