---
decisao: 31
data: 2026-12-09
tickets:
  - KAN-72
---

# 31. Simulador do operador na rota em curso

*KAN-72 · 2026-12-09*

**Porquê:** numa demonstração ou num arranque local ninguém conduz um camião. O ecrã "Rota em curso" do `OPERADOR` ([[29 Leitura de rotas e vista em tempo real no dashboard|29]]) só mostrava a próxima paragem e o botão **Confirmar recolha**, e não se via a rota a ser percorrida. Por isso, o ciclo recolha → reposição do sensor → atualização do mapa era difícil de seguir.

- **Âmbito separado do KAN-90:** o KAN-72 só desenha o camião e o interruptor de demonstração. Ligar o botão **Confirmar recolha** (e os restantes do ciclo de vida da rota) aos endpoints reais `/exp/rotas/...` fica no KAN-90. O camião usa a prop `onRegistarRecolha` que já existe. Porquê: evita duas pessoas a mexer nos mesmos botões. Ficou registado num comentário no KAN-90.
- **Trajeto em linha reta entre paragens:** o camião segue a mesma linha que o mapa já desenha, do depósito às paragens por ordem. A geometria de estrada do ORS ([[25 Geração de rotas com OpenRouteService e alternativa sem otimização|25]]) não é guardada. Porquê: é só para demonstração, a rota de alternativa não tem geometria, e a distância real fica para o KAN-91.
- **Movimento:** cada troço vai da posição atual do camião até à próxima paragem por recolher e dura cerca de 3 s, seja qual for a distância. O camião espera na paragem até à recolha e depois segue para a próxima. Não há regresso ao depósito: a última recolha põe a rota em `CONCLUIDA`, o ecrã "Rota em curso" sai, e esse troço nunca se veria.
- **Posição só no browser:** a posição do camião não é guardada nem enviada ao backend. Ao recarregar, recomeça na última paragem recolhida (ou no depósito). O troço em curso fica num `ref`, porque cada evento de sensor recria os objetos da rota e reexecutaria o efeito, o que faria recomeçar o troço.
- **Visibilidade:** só para o perfil `OPERADOR`, só numa rota `EM_CURSO` e só com o simulador ligado. O `SUPERVISOR` nunca vê o camião.
- **Interruptor em tempo de execução, não de build:** a variável `SIMULADOR_OPERADOR` no serviço Experience liga o simulador, e só o valor `true` conta. O frontend lê-a uma vez no arranque em `GET /api/v1/exp/config` (público, sem JWT), que devolve `{ simulador_operador }`. Se o pedido falhar, fica desligado. Está ligada no overlay local e no `docker-compose.yml` e fica por definir (desligada) na base e no homelab. Porquê: o CI publica uma só imagem `experience`, usada pelo homelab e pelo overlay local. Uma variável `VITE_` de build ficaria desligada em todas as imagens publicadas, incluindo a da demonstração. Segue o mesmo padrão do `DB_DEV_SEED` ([[12 Base de dados migrações Prisma, utilizadores por serviço e seed no docker-compose|12]]).
- **Reposição do sensor sem alterações:** o cliente `sim-observador` do simulador de sensores ([[07 Simulador de sensores|7]]) já repõe o sensor a 0 % quando recebe `recolha.registada`.
- **Testes:** o frontend passa a ter `vitest` (com o script `npm test`, que corre no CI). A posição vem de uma função pura, `posicaoNoTrajeto(pontos, fracao)`, que reparte a fração pelo comprimento da linha e limita-a a 0–1. O endpoint de configuração tem um teste jest. O marcador Leaflet verifica-se à mão.

---

Temas: [[Simulador]] · [[Rotas]] · [[Backend]] · [[Kubernetes]] · [[Decisões da Fase 3]]
