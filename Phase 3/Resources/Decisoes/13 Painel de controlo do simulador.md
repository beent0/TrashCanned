---
decisao: 13
data: 2026-11-30
tickets:
  - KAN-71
---

# 13. Painel de controlo do simulador

*KAN-71 · 2026-11-30*

**Porquê:** na apresentação final é preciso mudar os sensores simulados em direto (encher, esvaziar, calar, acelerar) sem editar o `.env` nem reiniciar o simulador, o que perderia os níveis atuais. Detalha o painel previsto na decisão [[07 Simulador de sensores|7]].

- **Âmbito completo da KAN-71:** por sensor, nível, zona, taxa própria, silêncio e esvaziar; global, pausa, `SPEED` e edição das zonas existentes. Sem criar nem apagar sensores ou zonas. Porquê: a edição de zonas é um formulário e um endpoint sobre o objeto `zonas` que já existe; criar sensores exige credenciais no broker e registo no Inventário.
- **Servidor só com `node:http`**, sem Express nem Fastify. Porquê: são cinco rotas e uma página estática, e o simulador continua com uma só dependência (`mqtt`).
- **API de controlo:** `GET /estado`, `PATCH /sensores/:id`, `PATCH /global`, `PUT /zonas/:nome` e `GET /` para a página. Erros 400 com mensagem em português, 404 para sensor, zona ou rota desconhecidos. Fica fora do `openapi_v5.yaml`. Porquê: é uma ferramenta de teste e demonstração, não faz parte da API do sistema.
- **Pausa congela só o enchimento;** os sensores continuam a publicar o mesmo nível. Porquê: parar a publicação faria a Monitorização levantar alertas falsos de sensor sem comunicação (UC18); para isso existe o silêncio.
- **Silêncio manual soma-se à janela configurada:** um sensor cala-se se o interruptor estiver ligado ou se estiver dentro de `{apos_min, duracao_min}`; o painel mostra as duas causas. Porquê: a janela fixa continua a dar uma demonstração repetível.
- **Esvaziar é um atalho para nível 0**, sem endpoint próprio. Definir o nível publica logo uma leitura, mesmo em pausa; um sensor em silêncio muda o nível mas não publica.
- **Validação:** nível 0–100, taxas ≥ 0 (a taxa própria aceita `null` para voltar à da zona), `SPEED` > 0 e ≤ 1000, picos com horas inteiras 0–24, `de < ate` e fator > 0; campos desconhecidos são recusados e um pedido recusado não muda nada.
- **Autenticação HTTP Basic** com a palavra-passe `SIM_ADMIN_PASSWORD` (qualquer utilizador), comparada em tempo constante, em todas as rotas, incluindo a página. Sem palavra-passe o painel não arranca, mas os sensores continuam; se a porta estiver ocupada, o painel desliga-se e os sensores continuam. Porquê: o painel nunca fica exposto sem proteção e nunca derruba o simulador.
- **Página única** em HTML com CSS e JS embutidos, sem build, em português, que consulta `GET /estado` a cada segundo e não reescreve um campo enquanto está a ser editado ou tem um valor por aplicar.
- **Exposição só no docker-compose:** porta `${SIM_HTTP_PORT:-8090}` no anfitrião; `SIM_ADMIN_PASSWORD`, `SIM_HTTP_PORT` e `SIM_PUBLIC_HOST` documentados no `.env.example`. O Deployment no Kubernetes e o subdomínio `sim.<domínio>` com HTTPS ficam para a KAN-75/KAN-78. Porquê: o simulador ainda não está na base Kubernetes, e o Basic auth envia a palavra-passe em claro, por isso fora do localhost só pode ser exposto atrás de HTTPS.
- **Testes em duas camadas** com `node --test`: o módulo de controlo (sem MQTT) e o servidor HTTP numa porta efémera com sensores e publicação falsos. A página é verificada à mão.

---

Temas: [[Simulador]] · [[Segurança]] · [[Decisões da Fase 3]]
