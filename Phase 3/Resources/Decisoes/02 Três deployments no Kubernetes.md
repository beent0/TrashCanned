---
decisao: 2
data: 2026-11-23
tickets:
  - KAN-33
---

# 2. Três deployments no Kubernetes

*KAN-33 · 2026-11-23*

**Porquê:** a Monitorização recebe a maior parte das mensagens e tem de escalar sozinha; a System API só é chamada pela Process API, por isso separá-las não dá ganho de escala e custa mais uma imagem para uma equipa de cinco em quatro semanas.

| Deployment | Contém | Réplicas |
|----|----|----|
| experience | Web Experience API, WebSocket gateway (Socket.IO) e o build do React, servido como estático pelo NestJS | 2 |
| core | Process APIs (Contas e acessos, Inventário, Rotas com o cron das 06:00, Relatórios) e System APIs (incluindo o adaptador do OpenRouteService) | 2 |
| monitorizacao | Monitorização e Alertas: leituras, limiares, alertas e deteção de sensores sem comunicação | 2 ou mais (HPA) |

- Mosquitto e PostgreSQL correm como **StatefulSets** com volumes persistentes. O simulador corre fora do cluster, como os sensores reais.
- No core, Process e System continuam módulos NestJS separados (/api/v1/process, /api/v1/system). A Process API chama a System API por HTTP, com o token de serviço, para manter o padrão API-led e poder voltar a separá-las sem mudar código.
- Tarefas agendadas (geração das 06:00, verificação de sensores sem comunicação) usam pg_try_advisory_lock, para que só uma réplica as execute.
- Ingress NGINX: /api/v1/exp, /ws e / vão para o experience. É o único ponto de entrada HTTP.
- A porta 8883 do Mosquitto é exposta por um Service LoadBalancer (NodePort no cluster local).
- As Process APIs da Monitorização são chamadas pelo experience e pelo core através do Service interno do monitorizacao.

---

Temas: [[Kubernetes]] · [[Backend]] · [[Decisões da Fase 3]]
