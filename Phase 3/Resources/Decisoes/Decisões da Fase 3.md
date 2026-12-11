# TrashCanned — Decisões da Fase 3

Só regista o que muda em relação ao SDD da Fase 2. Quando não coincidem, prevalece este documento.

Cada decisão é uma nota. Os temas são notas-eixo: abre a vista de grafo do Obsidian para ver as ligações.

## Decisões

1. [[01 Só MQTT, com o Eclipse Mosquitto|Só MQTT, com o Eclipse Mosquitto]] — *KAN-44 · 2026-11-23*
2. [[02 Três deployments no Kubernetes|Três deployments no Kubernetes]] — *KAN-33 · 2026-11-23*
3. [[03 Integração com a Câmara Municipal continua PINNED|Integração com a Câmara Municipal continua PINNED]] — *KAN-64 · 2026-11-23*
4. [[04 Sensor de volume mensagem, contentor e calibração|Sensor de volume: mensagem, contentor e calibração]] — *KAN-47 · 2026-11-23*
5. [[05 Organização do código e stack local de desenvolvimento|Organização do código e stack local de desenvolvimento]] — *KAN-53 · 2026-11-23*
6. [[06 Requisitos não funcionais alterados|Requisitos não funcionais alterados]] — *KAN-44, KAN-33 · 2026-11-23*
7. [[07 Simulador de sensores|Simulador de sensores]] — *KAN-48 · 2026-11-23*
8. [[08 Imagens Docker no GitHub Container Registry e cluster local|Imagens Docker no GitHub Container Registry e cluster local]] — *KAN-73 · 2026-11-30*
9. [[09 Manifestos Kubernetes base Kustomize|Manifestos Kubernetes: base Kustomize]] — *KAN-51 · 2026-11-30*
10. [[10 docker-compose com as imagens do GHCR e fins de linha LF|docker-compose com as imagens do GHCR e fins de linha LF]] — *KAN-80 · 2026-11-30*
11. [[11 Overlays Kustomize (local e homelab) e cluster k3d com um só comando|Overlays Kustomize (local e homelab) e cluster k3d com um só comando]] — *KAN-75 · 2026-12-05*
12. [[12 Base de dados migrações Prisma, utilizadores por serviço e seed no docker-compose|Base de dados: migrações Prisma, utilizadores por serviço e seed no docker-compose]] — *KAN-54 · 2026-12-05*
13. [[13 Painel de controlo do simulador|Painel de controlo do simulador]] — *KAN-71 · 2026-11-30*
14. [[14 Mosquitto com TLS, dynamic security e papéis por cliente|Mosquitto com TLS, dynamic security e papéis por cliente]] — *KAN-56 · 2026-12-03*
15. [[15 Consumidor de leituras da Monitorização|Consumidor de leituras da Monitorização]] — *KAN-27 · 2026-12-05*
16. [[16 Autenticacao JWT e controlo de acesso RBAC|Autenticação JWT e controlo de acesso RBAC]] — *KAN-26 · 2026-12-06*
17. [[16 Alertas de enchimento|Alertas de enchimento]] — *KAN-45 · 2026-12-06*
19. [[19 Testes de carga e verificacao de NFR|Testes de carga e verificação de NFR]] — *KAN-62 · 2026-12-07*
18. [[18 Nível dos contentores na API|Nível dos contentores na API]] — *KAN-84 · 2026-12-07*
20. [[20 Sessão MQTT da Monitorização apagada no encerramento|Sessão MQTT da Monitorização apagada no encerramento]] — *KAN-83 · 2026-12-07*
21. [[20 WebSocket gateway e eventos em tempo real no dashboard|WebSocket gateway e eventos em tempo real no dashboard]] — *KAN-46 · 2026-12-07*
23. [[23 Sincronização da cópia dos contentores|Sincronização da cópia dos contentores]] — *KAN-81 · 2026-12-07*
22. [[22 Migrações da base de dados no Kubernetes|Migrações da base de dados no Kubernetes]] — *KAN-85 · 2026-12-07*

24. [[24 Endpoints REST de alertas|Endpoints REST de alertas]] — *KAN-82 · 2026-12-08*

25. [[25 Geração de rotas com OpenRouteService e alternativa sem otimização|Geração de rotas com OpenRouteService e alternativa sem otimização]] — *KAN-28 · 2026-12-08*


26. [[26 Validacao Kustomize e smoke test kind no CI|Validação de manifestos Kustomize e smoke test em kind no CI]] — *KAN-76 · 2026-12-08*
27. [[27 Testes dos repositórios contra PostgreSQL no CI|Testes dos repositórios contra PostgreSQL no CI]] — *KAN-86 · 2026-12-08*
28. [[28 Imagens publicas puxadas pelo kind no smoke test|Imagens públicas puxadas pelo próprio kind no smoke test]] — *KAN-89 · 2026-12-08*
29. [[29 Segredos do homelab cifrados com SOPS e age|Segredos do homelab cifrados com SOPS e age]] — *KAN-77 · 2026-12-08*

25. [[25 Hardening Kubernetes TLS Ingress 8883 e NetworkPolicy|Hardening Kubernetes: TLS no Ingress, Service 8883 e NetworkPolicy na 1883]] — *KAN-79 · 2026-12-08*
29. [[29 Leitura de rotas e vista em tempo real no dashboard|Leitura de rotas na API e vista de rotas em tempo real]] — *KAN-87 · 2026-12-08*
30. [[30 Ciclo de vida das rotas aprovar, ajustar, iniciar e registar recolhas|Ciclo de vida das rotas: aprovar, ajustar, iniciar e registar recolhas]] — *KAN-57 · 2026-12-08*

30. [[30 Ciclo de vida das rotas aprovar, ajustar, iniciar e registar recolhas|Ciclo de vida das rotas: aprovar, ajustar, iniciar e registar recolhas]] — *KAN-57 · 2026-12-08*
30  [[Desativação lógica de utilizadores (sem `DELETE`), trilha de auditoria e credenciais MQTT únicas de sensores *KAN-59  · 2026-12-09*.]]
31. [[31 Simulador do operador na rota em curso|Simulador do operador na rota em curso]] — *KAN-72 · 2026-12-09*
30. [[30 Testes de detecao de sensores sem comunicacao em PostgreSQL|Testes de deteção de sensores sem comunicação em PostgreSQL]] — *KAN-88 · 2026-12-09*
32. [[32 Limite de login por cliente atrás do Ingress|Limite de login por cliente atrás do Ingress]] — *KAN-94 · 2026-12-09*
33. [[33 Painel de alertas ligado à API|Painel de alertas ligado à API]] — *KAN-93 · 2026-12-09*
34. [[34 Registo de calibrações de sensores|Registo de calibrações de sensores]] — *KAN-92 · 2026-12-09*
35. [[35 Sondas live e ready nos serviços do backend|Sondas live e ready nos serviços do backend]] — *KAN-74 · 2026-12-09*
36. [[36 Arranque dos serviços em qualquer ordem|Arranque dos serviços em qualquer ordem]] — *KAN-74 · 2026-12-09*
37. [[37 Encerramento gracioso dos serviços do backend|Encerramento gracioso dos serviços do backend]] — *KAN-74 · 2026-12-09*
38. [[38 Drenagem das leituras da Monitorização no encerramento|Drenagem das leituras da Monitorização no encerramento]] — *KAN-74 · 2026-12-09*
39. [[39 Smoke test kind com readiness, recuperação e rollout|Smoke test kind com readiness, recuperação e rollout]] — *KAN-74 · 2026-12-09*
35. [[35 Aprovação de rotas recusa contentores já numa rota ativa|Aprovação de rotas recusa contentores já numa rota ativa]] — *KAN-95 · 2026-12-10*
40. [[40 Remoção de sensores revoga as credenciais MQTT antes de apagar|Remoção de sensores revoga as credenciais MQTT antes de apagar]] — *KAN-99 · 2026-12-10*
36. [[36 Zona dos contentores decidida só pelo core|Zona dos contentores decidida só pelo core]] — *KAN-96 · 2026-12-10*
40. [[40 Correção da calibração acompanha o sensor|Correção da calibração acompanha o sensor]] — *KAN-108 · 2026-12-10*
41. [[41 OpenRouteService em api.heigit.org|OpenRouteService em api.heigit.org]] — *KAN-108 · 2026-12-10*
42. [[42 Distância e duração por estrada ao ajustar rotas com ORS directions|Distância e duração por estrada ao ajustar rotas com ORS directions]] — *KAN-91 · 2026-12-10*
43. [[43 Câmara Municipal API de integração só de leitura (KAN-64)|Câmara Municipal: API de integração só de leitura]] — *KAN-64 · 2026-12-09*
44. [[44 Trajeto das rotas pelas ruas com ORS directions|Trajeto das rotas pelas ruas com ORS directions]] — *KAN-110 · 2026-12-10*
45. [[45 Mapa da rota com paragens numeradas e depósito S|Mapa da rota com paragens numeradas e depósito S]] — *KAN-110 · 2026-12-10*
46. [[46 Trajeto pedido só quando a rota ou a ordem mudam|Trajeto pedido só quando a rota ou a ordem mudam]] — *KAN-110 · 2026-12-10*
47. [[47 Modo de teste ROTAS_TESTE para gerar rotas repetidas no mesmo dia|Modo de teste ROTAS_TESTE para gerar rotas repetidas no mesmo dia]] — *KAN-111 · 2026-12-10*
48. [[48 Mensagem de conflito da rota do dia com data DD-MM-AAAA e estado legível|Mensagem de conflito da rota do dia com data DD/MM/AAAA e estado legível]] — *KAN-111 · 2026-12-10*
49. [[49 Ações sobre alertas respeitam os tipos visíveis ao perfil|Ações sobre alertas respeitam os tipos visíveis ao perfil]] — *KAN-101 · 2026-12-10*
50. [[50 Reconhecer e resolver alertas com update condicional|Reconhecer e resolver alertas com update condicional]] — *KAN-100 · 2026-12-10*
51. [[51 Limites de tempo no pool do Postgres e fim do Prisma limitado|Limites de tempo no pool do Postgres e fim do Prisma limitado]] — *KAN-109 · 2026-12-10*
52. [[52 Remover um contentor resolve os seus alertas abertos|Remover um contentor resolve os seus alertas abertos]] — *KAN-104 · 2026-12-10*
53. [[53 Um só alerta de enchimento aberto por contentor|Um só alerta de enchimento aberto por contentor]] — *KAN-112 · 2026-12-10*
54. [[54 ADMIN recebe o nível dos contentores em tempo real|ADMIN recebe o nível dos contentores em tempo real]] — *KAN-112 · 2026-12-10*
55. [[55 Painel do simulador com o estilo do dashboard e mapa ao vivo|Painel do simulador com o estilo do dashboard e mapa ao vivo]] — *KAN-112 · 2026-12-10*
56. [[56 Selecionar no mapa a localização de um contentor|Selecionar no mapa a localização de um contentor]] — *KAN-112 · 2026-12-10*
57. [[57 Adicionar contentores ao simulador com a password MQTT do sensor|Adicionar contentores ao simulador com a password MQTT do sensor]] — *KAN-113 · 2026-12-10*
58. [[58 Mapa da rota só se reenquadra quando a rota ou as paragens mudam|Mapa da rota só se reenquadra quando a rota ou as paragens mudam]] — *KAN-114 · 2026-12-10*
59. [[59 Tabela de sensores do simulador com scroll próprio à altura do mapa|Tabela de sensores do simulador com scroll próprio à altura do mapa]] — *KAN-115 · 2026-12-10*
60. [[60 Trajeto da rota fica verde troço a troço com as recolhas|Trajeto da rota fica verde troço a troço com as recolhas]] — *KAN-116 · 2026-12-11*

## Temas

- [[MQTT]]
- [[Segurança]]
- [[Kubernetes]]
- [[Docker]]
- [[CI e imagens]]
- [[Base de dados]]
- [[Backend]]
- [[Monitorização]]
- [[Sensores]]
- [[Simulador]]
- [[Rotas]]
- [[Requisitos e âmbito]]

