---
decisao: 54
data: 2026-12-10
tickets:
  - KAN-112
---

# 54. ADMIN recebe o nível dos contentores em tempo real

*KAN-112 · 2026-12-10*

**Porquê:** o WebSocket gateway ([[20 WebSocket gateway e eventos em tempo real no dashboard|20]]) só entregava `nivel.atualizado` a SUPERVISOR, OPERADOR e TECNICO, e o ADMIN não recebia eventos em tempo real. Mas o ADMIN também tem o mapa ("Visão Geral (Mapa)"), que por isso ficava parado até recarregar a página.

- **Só o nível:** a sala `role:ADMIN` passa a receber `nivel.atualizado`. Os alertas (`alerta.*`), as rotas (`rota.*`) e `recolha.registada` continuam sem ir para o ADMIN. Substitui a regra "ADMIN não recebe eventos em tempo real" da decisão 20.
- **Sem mudança no frontend:** o dashboard já abre o socket para qualquer perfil e atualiza a lista de contentores, o mapa e o detalhe quando chega `nivel.atualizado`.
- **Documentação:** o `openapi_v5.yaml` passa a dizer que o ADMIN só recebe `nivel.atualizado`. Os dois parágrafos repetidos sobre o gateway, que se contradiziam sobre os alertas, passam a um só, com os alertas encaminhados por tipo.
- **Testes:** o teste do gateway verifica que o ADMIN recebe `nivel.atualizado` e continua a verificar que não recebe alertas, rotas nem recolhas.

---

Temas: [[Segurança]] · [[Backend]] · [[Decisões da Fase 3]]
