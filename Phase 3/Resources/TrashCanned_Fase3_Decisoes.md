# TrashCanned — Decisões da Fase 3

Só regista o que muda em relação ao SDD da Fase 2. Quando não coincidem, prevalece este documento.

## 1. Só MQTT, com o Eclipse Mosquitto

*KAN-44 · 2026-11-23*

**Porquê:** um só protocolo e um só cliente (MQTT.js) para sensores e serviços, um broker leve que corre igual no docker-compose e no Kubernetes, e credenciais por sensor criadas em tempo de execução; as subscrições partilhadas e as sessões persistentes cobrem o que o AMQP fazia neste projeto.

- Todas as mensagens assíncronas são MQTT: leituras dos sensores e eventos entre serviços. O RabbitMQ e o AMQP saem da arquitetura.
- Broker: **Eclipse Mosquitto 2**, com o plugin **dynamic security** para autenticação e controlo de acessos.
- Todas as publicações usam **QoS 1**. Os consumidores usam **sessões persistentes** (clean start = false, session expiry de 24 h) e o Mosquitto tem persistence true num volume persistente.
- Os nomes lógicos dos eventos mantêm-se no OpenAPI (x-eventos-publicados); cada um corresponde a um tópico MQTT.

### Tópicos

| Evento | Tópico | Publicado por | Subscrito por (filtro) |
|----|----|----|----|
| leitura.recebida | sensores/{sensor_id}/leitura | Sensor / simulador | Monitorização: \$share/monitorizacao/sensores/+/leitura |
| contentor.atualizado | eventos/contentor/atualizado | Inventário (core) | Monitorização: \$share/monitorizacao/eventos/contentor/# |
| recolha.registada | eventos/recolha/registada | Rotas (core) | Monitorização (\$share) e WebSocket gateway |
| nivel.atualizado | eventos/nivel/atualizado | Monitorização | WebSocket gateway |
| alerta.criado / alerta.atualizado | eventos/alerta/criado, eventos/alerta/atualizado | Monitorização | WebSocket gateway: eventos/alerta/# |
| rota.gerada / rota.atualizada | eventos/rota/gerada, eventos/rota/atualizada | Rotas (core) | WebSocket gateway: eventos/rota/# |
| leitura inválida | erros/leituras | Monitorização | Registo e observação (substitui a DLQ) |

- A Monitorização usa **subscrições partilhadas** (\$share/monitorizacao/…): cada mensagem vai para uma só réplica.
- Cada réplica do WebSocket gateway subscreve sem \$share e recebe todos os eventos, porque cada uma tem os seus browsers ligados. Não se usa o adaptador Redis do Socket.IO.
- A Monitorização consome as leituras em modo de confirmação manual (customHandleAcks): o PUBACK só é enviado depois do COMMIT, para que nenhuma leitura se perca se o pod cair.
- Leituras repetidas são detetadas pela chave (sensor_id, data_hora) e ignoradas, porque QoS 1 pode entregar duas vezes.
- Uma leitura inválida é confirmada, registada no log em JSON e publicada em erros/leituras com o motivo. Não há reprocessamento, porque uma leitura inválida não tem conserto.
- Observação do broker pelos tópicos \$SYS/#.

### Segurança

- **Sensores:** MQTT sobre TLS na porta 8883, exposta por um Service próprio (não passa pelo Ingress). Cada sensor é um cliente do dynamic security que só pode publicar em sensores/{o seu id}/leitura.
- **Serviços:** porta 1883 só dentro do cluster, com NetworkPolicy. Um cliente por deployment (svc-core, svc-monitorizacao, svc-experience), cada um só com os tópicos de que precisa.
- Só o svc-core (Inventário) publica em \$CONTROL/dynamic-security/v1, para criar e revogar as credenciais dos sensores (FR-04).
- Palavras-passe em Secrets do Kubernetes. Ligações anónimas desativadas.

## 2. Três deployments no Kubernetes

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

## 3. Integração com a Câmara Municipal continua PINNED

*KAN-64 · 2026-11-23*

**Porquê:** a equipa ainda não decidiu que dados expõe nem como os demonstra.

- Fora do âmbito da Fase 3. /exp/parceiro/contentores e /exp/parceiro/indicadores ficam no OpenAPI com x-pinned: true, sem implementação.
- UC05, FR-13 e NFR-20 ficam fora da Fase 3. A X-API-Key fica reservada a esta integração.

## 4. Sensor de volume: mensagem, contentor e calibração

*KAN-47 · 2026-11-23*

**Porquê:** fecha o retorno da Entrega 1 (como os sensores são instalados e que dados produzem) e os pontos que a secção "Sensores e dados recolhidos" do SDD deixou em aberto.

- **Transporte:** Mosquitto (não RabbitMQ, como diz o SDD), por 4G (LTE-M), MQTT sobre TLS na porta 8883, QoS 1. Porquê: segue a decisão 1.
- **A mensagem não leva o contentor:** `{"sensor_id", "nivel_enchimento", "data_hora"}`. A Monitorização obtém o contentor pela associação sensor–contentor (UC04). Porquê: o contentor é um dado do registo, não do dispositivo; mudar o sensor de contentor não obriga a reconfigurá-lo.
- **sensor_id da mensagem diferente do do tópico:** leitura inválida, publicada em erros/leituras. Porquê: o tópico é o que o broker autentica (NFR-34).
- **A Leitura guarda contentor_id e nivel_medido:** contentor_id é resolvido na receção; nivel_medido é o valor enviado pelo sensor, e nivel_enchimento o valor corrigido. Porquê: o histórico de um contentor não muda quando o sensor muda de contentor ou é substituído, e a recalibração precisa do valor bruto.
- **Mudança de contentor:** o sensor pode mudar de contentor. O Sensor guarda associado_em, atualizado quando contentor_id muda. Leituras com data_hora anterior a associado_em são descartadas e publicadas em erros/leituras. Porquê: leituras guardadas no sensor antes da mudança pertencem ao contentor antigo; descartá-las evita guardar o histórico de associações.
- **Sensor avariado:** o substituto é registado com um novo sensor_id no mesmo contentor e o antigo é desativado. Porquê: as credenciais e a calibração pertencem ao dispositivo físico, e o UC04 já cria as credenciais no registo.
- **A correção de calibração é aplicada pela Monitorização, não pelo sensor:** `nivel_enchimento = min(100, max(0, nivel_medido + correcao_pp))`, com a correcao_pp da última calibração conhecida no momento do processamento, também para leituras reenviadas. Substitui a fórmula do SDD. Porquê: os sensores só publicam (NFR-34), não há forma de lhes enviar configuração; usar a última calibração evita guardar o histórico de calibrações na Monitorização.
- **A calibração chega à Monitorização pelo evento contentor.atualizado**, com sensor_id e correcao_pp. Porquê: a Monitorização já mantém a cópia local com esse evento; não é preciso um tópico novo.
- **Calibração (UC16):** com o contentor vazio, leitura_referencia = último nivel_medido do sensor e correcao_pp = −leitura_referencia. O técnico confirma que a leitura seguinte aparece a 0 %. Porquê: partir do valor bruto torna a recalibração independente da correção anterior.
- **Recalibração obrigatória:** depois de instalar, mudar de contentor ou reparar o sensor; a cada 6 meses; quando um contentor esvaziado continua acima de 5 % depois da recolha. O técnico verifica manualmente (ultima_calibracao, níveis depois da recolha); não há alerta automático na Fase 3. Porquê: um alerta novo (tipo, enum e ecrã) não cabe no Sprint 1.

## 5. Organização do código e stack local de desenvolvimento

*KAN-53 · 2026-11-23*

**Porquê:** os três deployments partilham o cliente Prisma, os DTO e o cliente MQTT, e um só projeto evita três package.json e três pipelines de CI para uma equipa de cinco em quatro semanas; o docker-compose arranca o sistema inteiro com um comando antes de haver Kubernetes.

- Um só projeto NestJS (`main/backend`) para os três deployments. Cada deployment tem o seu módulo raiz (ExperienceModule, CoreModule, MonitorizacaoModule) e a variável de ambiente SERVICE escolhe qual arranca. Porquê: se for preciso separar um deployment, o módulo raiz já é a fronteira.
- Todos usam o prefixo /api/v1 e expõem GET /api/v1/health para as sondas do Kubernetes.
- Um só Dockerfile (`main/Dockerfile`) com um target por deployment (`--target experience`, `core` ou `monitorizacao`); cada target produz a sua imagem (NFR-13). A imagem do experience inclui o build do React em public/, servido pelo @nestjs/serve-static.
- `docker compose up --build` em `main/`: postgres 16, mosquitto 2, core, monitorizacao, experience (http://localhost:8080) e o simulador.
- Mosquitto em desenvolvimento: porta 1883, ligações anónimas, sem TLS nem dynamic security, persistence true. Fica assim até à KAN-56.
- O simulador corre dentro do compose (no Kubernetes corre fora do cluster).

## 6. Requisitos não funcionais alterados

*KAN-44, KAN-33 · 2026-11-23*

**Porquê:** estes requisitos referiam o RabbitMQ ou os quatro deployments.

| ID | Texto da Fase 3 |
|----|----|
| NFR-05 | Nenhuma leitura confirmada pelo broker se perde num reinício do Mosquitto ou da Monitorização. Leituras repetidas não criam alertas duplicados. Leituras inválidas são registadas e publicadas em erros/leituras. |
| NFR-09 | 50 leituras/s durante 5 min sem crescimento contínuo das mensagens guardadas no Mosquitto (\$SYS/broker/store/messages/count). A Monitorização escala para 2 ou mais réplicas sem alterações de código. |
| NFR-13 | Substituir o OpenRouteService obriga a alterar só o adaptador de otimização. Cada um dos três deployments tem a sua imagem Docker. |
| NFR-34 (novo) | Cada sensor só consegue publicar no seu tópico sensores/{sensor_id}/leitura; o broker recusa publicações noutros tópicos. |

## 7. Simulador de sensores

*KAN-48 · 2026-11-23*

**Porquê:** a demonstração precisa de contentores que encham de forma credível, de sensores que se calam e de recolhas que esvaziam os contentores, sem hardware real.

- **Um cliente MQTT por sensor**, com o sensor_id como client id e utilizador. Porquê: o broker autentica e autoriza por ligação (NFR-34); um cliente partilhado não teria as credenciais de cada sensor.
- **Configuração:** variáveis de ambiente (`MQTT_URL`, `MQTT_CA`, `INTERVAL_MS`, `SPEED`) e `SENSORS_JSON` com, por sensor, id, palavra-passe, zona, `taxa_pct_h` opcional e janela de silêncio opcional. Sem `SENSORS_JSON`, `SENSORS=N` cria `SNS-SIM-001..N` com zonas alternadas. O TLS e as credenciais ligam-se pelo ambiente; até à KAN-56 o simulador usa a porta 1883 sem autenticação.
- **As coordenadas ficam no contentor (Inventário), não no simulador.** Porquê: a leitura não leva o contentor (decisão 4); o simulador só conhece sensores.
- **Zonas:** `turistica` (3 pp/h, ×2,5 das 10h às 19h) e `residencial` (2 pp/h, ×1,5 das 7h às 9h e das 19h às 22h), na hora dos Açores. São valores por omissão, alteráveis por `ZONAS_JSON` e, em tempo de execução, pelo painel (KAN-71). Porquê: o enunciado pede enchimento mais rápido nas horas de maior afluência turística, só nalguns contentores.
- **`SPEED` só acelera o enchimento;** data_hora é sempre a hora real. Porquê: a Monitorização trata as leituras como atuais e a deteção de sensores sem comunicação usa o tempo real.
- **Sem ruído nem leituras inválidas** nesta fase.
- **Recolhas:** o nível para nos 100 % até chegar uma recolha. Os sensores não subscrevem (NFR-34), por isso um cliente só de teste, `sim-observador`, subscreve eventos/recolha/registada e repõe a 0 % o sensor indicado. O payload passa a levar sensor_id e contentor_id (RecolhaRegistadaEvento no OpenAPI). O papel do `sim-observador` existe só em desenvolvimento e teste (KAN-56). Porquê: o simulador reage a qualquer recolha registada, pelo operador real ou pelo simulador de operador (KAN-72), sem código de teste no backend.
- **Sensores em silêncio:** janelas fixas `{apos_min, duracao_min}` em minutos reais, independentes de `SPEED`. Porquê: demonstração repetível do alerta de sensor sem comunicação.
- **Broker em baixo:** cada sensor guarda até 500 leituras em memória e envia-as por ordem ao religar; religação com espera exponencial de 1 s a 60 s, com jitter. As leituras em memória perdem-se se o contentor do simulador reiniciar, como num sensor real.
- **Teste NFR-34:** `main/simulator/test/nfr34.test.js` liga-se como um sensor em MQTT 5, publica no tópico de outro e espera PUBACK 0x87 (não autorizado). Fica desativado até a KAN-56 configurar o broker.
- **Painel do simulador (KAN-71):** API de controlo e página estática servidas pelo simulador, protegidas por uma palavra-passe no `.env` (HTTP Basic), expostas como subdomínio pelo proxy do ambiente com HTTPS. O estado só existe em memória.

## 8. Imagens Docker no GitHub Container Registry e cluster local

*KAN-73 · 2026-11-30*

**Porquê:** com as imagens num registo, a equipa, o cluster local (k3d) e o homelab só têm de fazer pull, sem build local; o CI passa a construir cada imagem uma só vez.

- **Um ticket, um ramo, um PR:** KAN-73 (imagens no GHCR), depois KAN-51 reduzida ao necessário para correr localmente (sem TLS nem NetworkPolicy, que passam para a KAN-79), depois KAN-75 (k3d). A KAN-76 (smoke test em kind no CI) fica para depois. Porquê: o CLAUDE.md pede um ramo por ticket e cada PR fica revisível sozinho.
- **Cluster local com k3d** (k3s dentro do Docker), instalado com `paru -S k3d-bin` e `sudo pacman -S kubectl`. Porquê: é descartável, não deixa um serviço systemd no portátil e é o que a KAN-75 já prevê.
- **Job de CI em matriz** (`core`, `monitorizacao`, `experience`, `simulator`) com `docker/build-push-action`: faz push só em push para `main`; nos PR só constrói. Substitui o `docker compose build`; o `docker compose config --quiet` mantém-se. Porquê: evita construir cada imagem duas vezes.
- **Pacotes públicos** `ghcr.io/beent0/trashcanned-<serviço>`, tornados públicos à mão nas definições do pacote depois do primeiro push (o `GITHUB_TOKEN` não muda a visibilidade). Porquê: o repositório já é público e as imagens não têm segredos; assim ninguém precisa de PAT para fazer pull.
- **Só `linux/amd64`.** Porquê: o arm64 com QEMU torna o CI 3 a 5 vezes mais lento e nenhum ambiente da equipa precisa dele por agora.
- **Tags:** SHA curto (`sha-abc1234`) e `latest` em `main`; sem tags semver por agora.

## 9. Manifestos Kubernetes: base Kustomize

*KAN-51 · 2026-11-30*

**Porquê:** a equipa precisa de levantar o sistema inteiro num cluster com um só comando, e a KAN-75 (overlays e k3d) e a KAN-76 (smoke test no CI) precisam de uma base sobre a qual construir.

- **Base Kustomize em `main/deploy/base/`**, em YAML simples, um ficheiro por componente, aplicada com `kubectl apply -k`. Tudo no namespace `trashcanned`. Porquê: a KAN-75 só acrescenta `overlays/local` e `overlays/homelab` sem mexer na base, e um namespace próprio apaga-se de uma vez.
- **TLS e NetworkPolicy saem da KAN-51 para a KAN-79** (TLS no Ingress, Service do Mosquitto na 8883, NetworkPolicy na 1883). Porquê: a 8883 depende da configuração TLS e do dynamic security da KAN-56, que ainda não existe.
- **Ingress no Traefik do k3s, não no NGINX.** Substitui o "Ingress NGINX" da decisão 2. O Ingress é `networking.k8s.io/v1`, sem host e sem anotações de controlador; /api/v1/exp, /ws e / vão para o experience. Porquê: o projeto ingress-nginx foi descontinuado pelo Kubernetes em março de 2026, o k3s já traz o Traefik e o Traefik passa o upgrade de WebSocket sem anotações. Sem anotações, o controlador pode mudar sem alterar o Ingress.
- **Mosquitto sem acesso de fora do cluster** até à KAN-79; para testes, `kubectl -n trashcanned port-forward svc/mosquitto 1883`. Porquê: a 1883 aceita ligações anónimas e não pode ficar num NodePort.
- **Um só `mosquitto.conf`**, movido para `main/deploy/base/`. O docker-compose monta-o daí e o Kubernetes gera o ConfigMap com `configMapGenerator`. Porquê: o Kustomize não lê ficheiros fora da sua pasta, e duas cópias acabariam diferentes.
- **Configuração:** ConfigMap `trashcanned-config` (`MQTT_URL`, `CORE_URL`, `MONITORIZACAO_URL`) carregado com `envFrom` nos três deployments. O Secret `trashcanned-db` tem as credenciais de desenvolvimento do docker-compose e o overlay do homelab substitui-o. O `DATABASE_URL` é composto no pod a partir do Secret. Porquê: as mesmas variáveis do docker-compose e a palavra-passe num só sítio.
- **Imagens `ghcr.io/beent0/trashcanned-<serviço>:latest` com `imagePullPolicy: Always`** na base; os overlays fixam `sha-<SHA curto>` com `images:`. Porquê: a base corre sempre o último `main` publicado (decisão 8).
- **Deployments:** experience e core com 2 réplicas; monitorizacao sem número fixo, gerida por um HPA (`autoscaling/v2`, 2 a 5 réplicas, 70 % de CPU). Sondas de readiness e liveness em `GET /api/v1/health`. Pedidos de 100m de CPU e 128Mi, limite de 256Mi de memória, sem limite de CPU. Porquê: o HPA precisa de um pedido de CPU como referência, e um limite de CPU estrangularia o Node.js nos picos.
- **StatefulSets:** `postgres:16-alpine` e `eclipse-mosquitto:2`, uma réplica cada, com PVC de 1Gi na StorageClass por omissão e Services headless. O PostgreSQL usa `PGDATA` numa subpasta do volume. Porquê: o `initdb` recusa uma pasta de montagem não vazia, e um Service headless dá DNS estável por pod ao StatefulSet.
- **Verificação manual em k3d** nesta tarefa: todos os pods Ready e `/api/v1/health` e `/` com 200 através do Ingress. A validação automática fica na KAN-76. Porquê: a KAN-76 já prevê um smoke test em kind no CI.

## 10. docker-compose com as imagens do GHCR e fins de linha LF

*KAN-80 · 2026-11-30*

**Porquê:** os colegas devem conseguir correr o sistema no Docker Desktop (Windows ou Mac) só com `git clone` e o docker-compose, sem construir imagens que o CI já publica (decisão 8) e sem ficheiros estragados por fins de linha CRLF.

- **`image: ghcr.io/beent0/trashcanned-<serviço>:latest` ao lado do `build:`** nos quatro serviços da aplicação (`core`, `monitorizacao`, `experience`, `simulator`); o PostgreSQL e o Mosquitto não mudam. Porquê: `docker compose pull` traz as imagens do último `main` sem login, e `docker compose up --build` continua a construir a partir do código local.
- **`pull_policy` por omissão (`missing`).** Porquê: `always` torna cada `up` mais lento e falha sem rede; `build` voltava a construir sempre. O README explica que uma imagem construída com `--build` fica com a mesma tag e esconde a do GHCR até ao próximo `docker compose pull`.
- **Tag fixa `:latest`**, sem variável `${TAG}`. Porquê: ninguém precisa de fixar uma versão no docker-compose por agora; os overlays do Kubernetes já fixam `sha-<SHA curto>` (decisão 9).
- **`.gitattributes` na raiz com `* text=auto eol=lf`**, com `git add --renormalize .` no mesmo commit (hoje não havia ficheiros com CRLF). Porquê: com `core.autocrlf=true` no Windows, ficheiros como o `mosquitto.conf` chegavam aos contentores Linux com CRLF; o Git deteta os binários (PDF, PNG, XLSX) e não os converte.
- **Independente da KAN-51.** Porquê: não mexe na montagem do `mosquitto.conf` nem nos manifestos, por isso os dois ramos não entram em conflito.

## 11. Overlays Kustomize (local e homelab) e cluster k3d com um só comando

*KAN-75 · 2026-12-05*

**Porquê:** a equipa deve conseguir testar o Kubernetes no portátil sem o homelab ligado, e a mesma base (decisão 9) tem de servir os dois ambientes com as suas diferenças: host, réplicas, armazenamento, versões das imagens e credenciais.

- **Dois overlays sobre a base, sem a alterar:** `main/deploy/overlays/local` e `main/deploy/overlays/homelab`. Porquê: cada ambiente só declara o que muda, e a KAN-76 pode reutilizar a base ou o overlay local.
- **Script POSIX `main/deploy/local.sh` com `up` e `down`**, em vez de um Makefile. Porquê: corre no Linux, no Mac e no Git Bash do Windows sem instalar `make`.
- **`up` idempotente:** cria o cluster `trashcanned` ou arranca-o se já existir, aplica o overlay, espera pelo rollout de todos os workloads e depois por 200 em `/api/v1/health` através do Ingress; falha com código diferente de zero se não ficar pronto. Porquê: repetir o comando recupera de um cluster parado ou criado a meio, e quem o corre sabe se o sistema funciona.
- **Todas as chamadas ao `kubectl` levam `--context k3d-trashcanned`** e o k3d não muda o contexto atual. Porquê: o script nunca pode alterar o homelab ou outro cluster por engano.
- **Host `trashcanned.localhost` na porta 8081.** Porquê: `*.localhost` resolve para 127.0.0.1 sem editar o ficheiro hosts, e a 8080 fica para o docker-compose, por isso os dois podem correr ao mesmo tempo.
- **Local com as imagens `latest` do GHCR, sem `k3d image import`.** Substitui, para o overlay local, o "os overlays fixam `sha-<SHA curto>`" da decisão 9. Porquê: o cluster local deve correr o último `main` sem build nem login; código ainda não publicado testa-se com `docker compose up --build`.
- **Local com uma réplica de core e de experience e o HPA do monitorizacao de 1 a 2.** Porquê: cabe num portátil e o HPA continua a poder ser testado.
- **Homelab:** réplicas e recursos da base, StorageClass `local-path` explícita, as três imagens da aplicação fixas em `sha-16d87a5` e host provisório `trashcanned.home.arpa` até se saber o nome real. Porquê: deploys reproduzíveis e volumes num sítio previsível.
- **Secret `trashcanned-db` do homelab gerado a partir de `deploy/overlays/homelab/.env`**, ignorado pelo Git, com um `.env.example` no repositório; sem o `.env`, o `kubectl apply -k` falha. Porquê: a palavra-passe não fica no Git e as credenciais de desenvolvimento da base nunca chegam ao homelab. Mudar a palavra-passe depois do primeiro deploy obriga também a um `ALTER USER` no PostgreSQL.
- **O simulador continua fora do cluster** (decisão 2); o Mosquitto só é acessível com `port-forward`.
- **Fora do âmbito:** TLS, Mosquitto na 8883 e NetworkPolicy (KAN-79), smoke test no CI (KAN-76) e deploy real no homelab. Quando a KAN-56 entrar, o overlay do homelab tem de substituir também o Secret TLS, o Secret `trashcanned-mqtt` e desligar o `DYNSEC_DEV_SEED`.
- **Verificação manual em k3d:** `up` num cluster novo e num cluster já existente, todos os pods Ready, 200 em `/api/v1/health` e `/` através do Ingress, e `down` apaga o cluster. O overlay do homelab foi só renderizado: host, tags, StorageClass e Secret corretos, e falha sem o `.env`.

## 12. Base de dados: migrações Prisma, utilizadores por serviço e seed no docker-compose

*KAN-54 · 2026-12-05*

**Porquê:** o esquema do ERD v2 já existia em Prisma num ramo por integrar, mas o `docker compose up` não aplicava migrações nem seed e todos os serviços ligavam-se ao PostgreSQL como superutilizador. As tarefas seguintes (KAN-27, KAN-55, KAN-22) precisam de uma base de dados pronta e com a separação de schemas da arquitetura garantida pela própria base de dados.

- **Continuar no ramo do colega, com merge do `main`** (sem rebase). Porquê: o histórico já estava publicado e a autoria dos dois commits iniciais fica preservada.
- **A migração cria os papéis `trashcanned_core` e `monitorizacao_svc` sem palavra-passe**; o serviço `migrate` define-as a partir de `CORE_DB_PASSWORD` e `MONITORIZACAO_DB_PASSWORD` (com valores de desenvolvimento por omissão). Porquê: nenhuma palavra-passe fica no Git e o homelab pode mudá-las sem editar uma migração. A migração foi editada no próprio ficheiro porque nunca chegou ao `main`; quem já tinha a base de dados deste ramo tem de a recriar.
- **Cada papel só tem acesso ao seu schema, e só a dados** (`USAGE` no schema e privilégios nas tabelas, sem `CREATE`). Porquê: as migrações correm como dono dos schemas, por isso os serviços não precisam de criar objetos; o `monitorizacao_svc` recebe "permission denied" em `core`, o que cumpre a fronteira do diagrama de arquitetura sem depender da disciplina do código.
- **Serviço único `migrate` no docker-compose** que corre `npm run db:setup` (`prisma migrate deploy`, palavras-passe dos papéis e `prisma db seed`) como dono dos schemas; o `core` e o `monitorizacao` esperam por ele com `service_completed_successfully`. Porquê: uma migração falhada impede os serviços de arrancar, em vez de os deixar a consultar tabelas que não existem. A KAN-74 reutiliza o mesmo comando num Job do Kubernetes.
- **Seed em cada `up`, idempotente** (só `upsert`). Porquê: uma base de dados nova tem sempre os 3 contentores dos Açores e um utilizador por perfil, e repetir o `up` não duplica linhas.
- **`DATABASE_URL` por serviço; o `experience` não tem nenhum.** Porquê: o `experience` só chega aos dados pelas APIs do `core` e do `monitorizacao`.
- **Alvo `migrate` no Dockerfile, construído antes do `npm prune`, e publicado no GHCR pelo CI.** Porquê: mantém a CLI do Prisma só nessa imagem, sem aumentar as imagens dos serviços, e o `docker compose pull` continua a funcionar.
- **Seed e script dos papéis correm com `node` (ficheiros `.mts`), sem `ts-node`.** Porquê: o comando de seed com `ts-node` falhava ao interpretar as opções do compilador; o Node 24 executa TypeScript diretamente.
- **Mantidos do ramo do colega:** `GET /api/v1/contentores` no `core`, o proxy no `experience` e o cartão no frontend, como prova de que a cadeia experience → core → base de dados funciona. Removido o `prisma-8.md` (README gerado pelo Prisma).
- **Teste:** script local `main/deploy/compose-smoke.sh`, fora do CI: sobe a stack, verifica 3 contentores através do `experience`, a recusa do `monitorizacao_svc` em `core`, a leitura das tabelas do `monitorizacao` e que repetir o `migrate` mantém 3 contentores. Sem novos testes Jest, porque a alteração é configuração e SQL.
- **Fora do âmbito:** Kubernetes (utilizadores por serviço e Job de migrações, KAN-74; segredos, KAN-77), stack no CI (KAN-76), CRUD de contentores (KAN-55), ingestão de leituras (KAN-27), mapa (KAN-22) e hashes reais das palavras-passe no seed (KAN-26).

## 13. Painel de controlo do simulador

*KAN-71 · 2026-11-30*

**Porquê:** na apresentação final é preciso mudar os sensores simulados em direto (encher, esvaziar, calar, acelerar) sem editar o `.env` nem reiniciar o simulador, o que perderia os níveis atuais. Detalha o painel previsto na decisão 7.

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

## 14. Mosquitto com TLS, dynamic security e papéis por cliente

*KAN-56 · 2026-12-03*

**Porquê:** a decisão 1 pede sensores por TLS, cada um só no seu tópico (NFR-34), e serviços com credenciais próprias; até aqui o broker aceitava ligações anónimas na 1883. A configuração tem de funcionar igual no docker-compose e no Kubernetes logo a seguir ao `git clone`.

- **Duas portas no mesmo `mosquitto.conf`:** 8883 com TLS para sensores e simulador, 1883 sem TLS para os serviços, ambas com `allow_anonymous false` e o plugin dynamic security. Substitui o que as decisões 7 e 9 diziam sobre a 1883 sem autenticação. O docker-compose publica `8883:8883` e `127.0.0.1:1883:1883`. No Kubernetes, o Service do 8883 para fora do cluster e a NetworkPolicy na 1883 continuam na KAN-79. Porquê: com autenticação a 1883 pode ser usada na máquina local para correr um serviço fora do Docker, sem ficar visível na rede.
- **Admin criado pelo próprio plugin:** na primeira vez que arranca sem ficheiro, o Mosquitto 2.1 cria o dynamic security com o cliente `admin` e a palavra-passe de `MOSQUITTO_DYNSEC_PASSWORD` (pelo menos 12 caracteres). Depois disso a variável é ignorada; mudar a palavra-passe obriga a apagar o volume ou a usar o `mosquitto_ctrl`. Porquê: evita gerar à mão o ficheiro com hashes PBKDF2, que ficaria no Git.
- **`mosquitto-init` idempotente**, com `mosquitto_ctrl` da mesma imagem: serviço que corre e sai no docker-compose, Job no Kubernetes. Cria os papéis e os clientes que faltam, repõe as palavras-passe a partir do ambiente e remove as ACL que o script já não declara. O script é a fonte de verdade das ACL e os Secrets das palavras-passe. O `mosquitto_ctrl` sai com 0 mesmo em erro, por isso o script lê a saída de cada comando. O Job apaga-se 120 s depois de terminar, para que o próximo `kubectl apply -k` o volte a correr (o template de um Job não se altera). Porquê: uma alteração ao script ou a um Secret chega ao broker sem passos manuais; um `dynamic-security.json` no Git teria as palavras-passe e não seguiria os Secrets. A criação no arranque do svc-core ligaria esta tarefa a código que ainda não existe.
- **Dev seed com `DYNSEC_DEV_SEED`:** ligado no docker-compose e na base Kustomize, cria `SNS-SIM-001..003` e `sim-observador`. O overlay do homelab (KAN-75) desliga-o. Porquê: em produção os sensores só nascem pelo svc-core (FR-04), e o observador é só de teste (decisão 7).
- **Papéis (tudo o resto é recusado, que é o padrão do plugin):**

| Papel | Publica | Subscreve |
|----|----|----|
| sensor (um só, partilhado) | sensores/%c/leitura | — |
| svc-core | eventos/contentor/atualizado, eventos/recolha/registada, eventos/rota/#, \$CONTROL/dynamic-security/v1 | \$CONTROL/dynamic-security/v1/response |
| svc-monitorizacao | eventos/nivel/atualizado, eventos/alerta/#, erros/leituras | \$share/monitorizacao/sensores/+/leitura, \$share/monitorizacao/eventos/contentor/#, \$share/monitorizacao/eventos/recolha/registada |
| svc-experience | — | eventos/recolha/registada, eventos/nivel/atualizado, eventos/alerta/#, eventos/rota/# |
| sim-observador (só dev) | — | eventos/recolha/registada |

- **Um só papel `sensor` com `%c`, e cada sensor criado com client id = utilizador.** Porquê: o `%c` é substituído pelo client id, por isso um papel serve todos os sensores; sem fixar o client id, um sensor podia ligar-se com o id de outro e publicar no tópico dele. O svc-core tem de seguir a mesma regra quando criar sensores (FR-04).
- **As ACL das subscrições partilhadas incluem `$share/<grupo>/`.** Porquê: o Mosquitto 2.1 compara a ACL com o filtro completo, por isso a Monitorização não consegue subscrever sem o grupo nem com outro grupo.
- **`$SYS/#` só para o admin**, através dos papéis que o plugin lhe dá ao criá-lo.
- **Filas para o NFR-09:** `max_queued_messages 30000` (cerca de 10 minutos do pico de 50 leituras/s), `max_queued_bytes 0`, `max_inflight_messages 100`, `persistent_client_expiration 1d` e `autosave_interval 60`. Porquê: o valor por omissão (1000) perde leituras ao fim de 20 s com a Monitorização em baixo, e "sem limite" deixaria um consumidor morto encher a memória do broker.
- **CA e certificado de servidor de desenvolvimento no Git**, em `main/deploy/base/tls/`, marcados como atalho, com SAN para `localhost`, `127.0.0.1`, `mosquitto` e o nome completo no cluster. O `gerar-certs.sh` gera-os de novo com o openssl dentro do Docker. O Kubernetes cria o Secret com `secretGenerator`, e o overlay do homelab substitui-o. Porquê: o mesmo padrão do Secret `trashcanned-db`; sem ficheiros no Git, o Kustomize e o `docker compose config` do CI falhavam antes de alguém correr o script.
- **Credenciais:** cada serviço recebe `MQTT_USERNAME` e `MQTT_PASSWORD`, e o `MQTT_URL` continua o mesmo para todos. No docker-compose há valores de desenvolvimento por omissão (`.env.example`); no Kubernetes há o Secret de desenvolvimento `trashcanned-mqtt`, com uma chave por cliente, e cada Deployment só monta a sua. Porquê: a palavra-passe fica num Secret e não num URL do ConfigMap, e um pod não vê as credenciais dos outros.
- **Simulador por TLS no docker-compose** (`mqtts://mosquitto:8883`, `MQTT_CA`). Sem `SENSORS_JSON`, os sensores gerados usam todos `SENSOR_PASSWORD`, a mesma dos `SNS-SIM-*` do dev seed; o `SENSORS_JSON` continua a permitir uma palavra-passe por sensor. Porquê: o critério da tarefa pede o simulador por TLS com credenciais por sensor, e um bloco JSON no docker-compose seria difícil de ler.
- **Testes:** `simulator/test/broker.test.js` testa a matriz de papéis, as ligações anónimas, outra CA e o client id de outro sensor contra o broker real. O job `broker` do CI corre-o com o `nfr34.test.js`, depois de correr o `mosquitto-init` duas vezes. Os testes do broker só usam `SNS-SIM-003`. Porquê: o `node --test` corre os ficheiros em paralelo, e duas ligações com o mesmo client id desligam-se uma à outra. A verificação no Kubernetes foi manual, em k3d; a automática fica para a KAN-76.
- **Tudo numa só tarefa, com a estimativa a passar de 6 h para 10 h** (configuração, certificados, `mosquitto-init`, credenciais, simulador, testes, job de CI e README). Porquê: separar os testes ou o job de CI deixaria um PR cujo critério de conclusão ninguém consegue verificar.

## 15. Consumidor de leituras da Monitorização

*KAN-27 · 2026-12-05*

**Porquê:** os sensores já publicam em `sensores/{sensor_id}/leitura`, mas nenhum serviço consumia as leituras: nada ficava na base de dados e o nível dos contentores não mudava. Aplica as regras da decisão 4 (contentor resolvido na receção, `nivel_medido` e `correcao_pp`, `associado_em`).

- **IDs do seed iguais aos do simulador:** os sensores passam de `Sensor_01..03` para `SNS-SIM-001..003`; os contentores continuam `Dumpster_01..03`. O seed desliga os `Sensor_0x` antigos (contentor a `null`) antes de criar os novos, por isso corre numa base de dados já semeada. Porquê: com IDs diferentes nenhuma leitura do simulador encontrava sensor, e o `contentor_id` do sensor é único.
- **Cópia local com os dados do sensor:** a `copia_contentores` ganha `sensor_associado_em` e `correcao_pp` (por omissão 0), o `Sensor` do core ganha `associado_em` e a `Leitura` ganha `nivel_medido`, numa só migração que preenche `nivel_medido` com `nivel_enchimento` nas linhas que já existam. Porquê: a Monitorização não lê o schema do core, e cada contentor tem no máximo um sensor.
- **Sincronização da cópia na KAN-81:** o consumidor de `eventos/contentor/#` que mantém a cópia (incluindo a `correcao_pp`) fica numa tarefa nova. Até lá só o seed preenche estes campos. Porquê: o core ainda não publica `contentor.atualizado` (KAN-55).
- **Alertas ficam na KAN-45:** a transação guarda a leitura e atualiza o nível, e deixa um ponto marcado onde a KAN-45 acrescenta a avaliação de alertas.
- **Validação escrita à mão, sem biblioteca.** Uma leitura é inválida se o payload não for JSON, se faltar o `sensor_id` ou for diferente do do tópico, se `nivel_enchimento` não for um número entre 0 e 100, se `data_hora` não for ISO 8601 com fuso horário e uma data possível (rejeita `2026-02-31` e `T24:00`) ou estiver mais de 5 minutos no futuro, se o sensor não existir na cópia, ou se `data_hora` for anterior a `associado_em`. Cada leitura inválida é confirmada (PUBACK), registada numa linha JSON e publicada em `erros/leituras` como `{motivo, topico, payload}`.
- **Leituras atrasadas ficam no histórico, mas não mexem no nível:** `nivel_atual` e `ultima_comunicacao` só mudam se a leitura for mais recente do que `ultima_comunicacao`; a condição está no próprio `UPDATE`. Porquê: uma leitura reenviada do buffer do sensor não pode fazer o nível andar para trás, mesmo com várias réplicas.
- **`eventos/nivel/atualizado` só quando o valor muda:** publicado em QoS 1 depois do COMMIT, com `{contentor_id, sensor_id, nivel_enchimento, data_hora}`, apenas se a leitura for mais recente e o nível corrigido for diferente do atual. Porquê: menos ruído para o WebSocket; a `ultima_comunicacao` atualiza na mesma.
- **Cliente MQTT:** MQTT 5, `clean: false`, `sessionExpiryInterval` de 1 h, client id `svc-monitorizacao-${HOSTNAME}` e `customHandleAcks`. O PUBACK só sai depois do COMMIT; um duplicado (chave `(sensor_id, data_hora)`) é confirmado e ignorado (NFR-05). Num erro da base de dados chama-se `done(erro)`: o MQTT.js não envia o PUBACK e o broker reenvia a leitura depois de uma nova ligação. Porquê: nunca chamar o `done` bloqueava o cliente, que trata uma mensagem de cada vez.
- **Atalho do client id:** num Deployment o `HOSTNAME` muda a cada reinício do pod, por isso a sessão só sobrevive a quedas de ligação. Ids estáveis pedem um StatefulSet, numa tarefa à parte.
- **As publicações do serviço não esperam pelo PUBACK do broker;** uma falha fica registada. Porquê: esperar bloqueava o cliente, porque o PUBACK chega pelo mesmo canal que está parado à espera do processamento da leitura.
- **`GET /process/monitorizacao/leituras`** com filtros `sensor_id`, `contentor_id`, `data_inicio` e `data_fim`, paginação `page`/`limit` e ordem por `data_hora` descendente. Devolve 400 para datas, `page` ou `limit` inválidos. O endpoint da Experience (`/exp/contentores/{id}/leituras`) fica para mais tarde.
- **OpenAPI:** a `Leitura` ganha `contentor_id` e `nivel_medido`, o `Sensor` ganha `associado_em`, há um esquema `ContentorAtualizadoEvento` com `sensor_id` e `correcao_pp`, e o endpoint de leituras ganha a resposta 400.
- **Testes:** as regras são testadas com um repositório em memória e um publicador falso; o controlador é testado com o Prisma falso. O cliente MQTT e a transação real foram verificados à mão no docker-compose. A carga, com 3 sensores e `INTERVAL_MS=60` durante 60 s, deu cerca de 49 leituras/s guardadas, sem erros.
