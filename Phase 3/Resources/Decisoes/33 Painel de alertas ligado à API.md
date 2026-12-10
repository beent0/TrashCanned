---
decisao: 33
data: 2026-12-09
tickets:
  - KAN-93
---

# 33. Painel de alertas ligado à API

*KAN-93 · 2026-12-09*

**Porquê:** o painel de alertas do dashboard começava com alertas simulados (`ALERTAS_MOCK`) e nunca chamava `GET /api/v1/exp/alertas` ([[24 Endpoints REST de alertas|24]]). Só apareciam os alertas criados depois do login, pelo WebSocket ([[20 WebSocket gateway e eventos em tempo real no dashboard|20]]). Os botões **Reconhecer** e **Resolver** só mudavam o estado local, por isso o alerta voltava ao recarregar a página.

- **Carregar os alertas abertos:** depois do login, quando o token muda e quando o WebSocket volta a ligar (`religado`), o dashboard pede `GET /api/v1/exp/alertas?estado=ATIVO,RECONHECIDO&limit=100` e substitui a lista. Segue o mesmo padrão do carregamento dos contentores. Mais de 100 alertas abertos não são paginados; fica marcado com um comentário `shortcut:`.
- **Botões pela API:** **Reconhecer** e **Resolver** chamam `PATCH /api/v1/exp/alertas/:id/reconhecer` e `.../resolver` e trocam o alerta pelo que a API devolve. Um `401` termina a sessão, como nos outros ecrãs. Outro erro mostra a `message` da API na faixa de erro e o alerta fica como estava. Porquê: o ecrã nunca mostra uma mudança que o servidor recusou.
- **Um só mapeamento:** a lista, a resposta do `PATCH` e o evento `alerta` do WebSocket têm a mesma forma, por isso usam a mesma função de mapeamento. Esta passa a usar a data do próprio alerta em vez da hora a que chegou ao browser.
- **Alertas simulados só no modo offline:** com sessão iniciada, a lista começa vazia. O logout e a sessão expirada também a esvaziam, em vez de repor os alertas simulados. Porquê: o utilizador seguinte nunca vê alertas simulados nem os do utilizador anterior. No modo offline os botões continuam a mudar só o estado local.
- **Filtro de tipo corrigido:** a opção `AVISO_ENCHIMENTO`, que nenhum alerta real tem, passa a `CONTENTOR_QUASE_CHEIO`.
- **Fora de âmbito:** respostas atrasadas de uma sessão anterior (depois de logout ou troca de token) ainda podem alterar o estado ou terminar a nova sessão. Afeta também os contentores e as rotas e fica no KAN-107. A resolução local de alertas no fluxo de rotas simuladas não muda.
- **Testes:** as duas chamadas à API ficam num módulo pequeno, `alertasApi`, testado com `vitest` e `fetch` simulado (URL, token, mapeamento, `401` e mensagem de erro), sem novas dependências. A ligação no `App` verifica-se à mão.

---

Temas: [[WebSocket]] · [[Monitorização]] · [[Decisões da Fase 3]]
