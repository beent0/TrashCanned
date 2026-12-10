---
decisao: 37
data: 2026-12-09
tickets:
  - KAN-74
---

# 37. Encerramento gracioso dos serviços do backend

*KAN-74 · 2026-12-09*

**Porquê:** o Nest corre o `onModuleDestroy`, onde se fechavam o MQTT e o Prisma, antes de fechar o servidor HTTP. Os pedidos em curso perdiam a base de dados ou o broker. E o Kubernetes ainda manda pedidos novos para um pod durante um momento depois do SIGTERM.

- **Ordem no SIGTERM:**
  1. A `ready` ([[35 Sondas live e ready nos serviços do backend|35]]) passa a 503 e o serviço continua a responder durante 5 s (`gracefulShutdownTimeoutMs` do terminus), enquanto o Kubernetes o tira dos endpoints. A `live` continua 200.
  2. O servidor HTTP fecha: sem ligações novas, os pedidos em curso acabam. As ligações Socket.IO caem e os browsers religam-se a outro pod ([[20 WebSocket gateway e eventos em tempo real no dashboard|20]]).
  3. Os clientes MQTT e o Prisma fecham. A limpeza passa do `onModuleDestroy` para o `onApplicationShutdown`, que o Nest corre depois de fechar o servidor HTTP.
- **Sem `preStop` e com os 30 s de `terminationGracePeriodSeconds` por omissão.** Porquê: a espera de 5 s do terminus faz o mesmo papel dentro do processo.
- **Um broker em baixo ou que não responde não prende o encerramento.** Os três serviços terminam o cliente MQTT com a mesma função: desligado, o fim é forçado logo (um fim normal esperaria pelos pacotes em fila até uma religação que pode não vir); ligado, o fim normal tem 2 s e depois o socket é destruído. Porquê destruir o socket: um segundo `end()` não serve, porque o mqtt.js 5 sai logo quando o cliente já está a desligar.
- **Orçamento de tempo:** 5 s de espera + fecho do HTTP + 2 s de unsubscribe + 10 s de drenagem ([[38 Drenagem das leituras da Monitorização no encerramento|38]]) + 2 s de fim do MQTT, dentro dos 30 s.
- **Atalho:** o `$disconnect()` do Prisma não tem limite. Fica na KAN-109.
- **Testes:** os testes e2e arrancam cada serviço com `listen(0)`, para o servidor HTTP escutar de facto. Verificam que, depois do SIGTERM, a `ready` dá 503 e a `live` 200, que o MQTT e o Prisma só fecham depois do servidor HTTP, e que com o broker em baixo ou sem resposta o fim é forçado e o socket destruído em cerca de 2 s.

---

Temas: [[Kubernetes]] · [[Backend]] · [[MQTT]] · [[Decisões da Fase 3]]
