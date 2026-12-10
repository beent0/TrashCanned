---
decisao: 29
data: 2026-12-08
tickets:
  - KAN-77
---

# 29. Segredos do homelab cifrados com SOPS e age

*KAN-77 · 2026-12-08*

**Porquê:** o overlay do homelab ([[11 Overlays Kustomize (local e homelab) e cluster k3d com um só comando|11]]) só tirava do git a palavra-passe da base de dados, e mesmo essa vinha de um `.env` copiado à mão. O admin do dynamic security, as palavras-passe dos serviços, o segredo JWT, o token interno e as chaves TLS ([[14 Mosquitto com TLS, dynamic security e papéis por cliente|14]], [[25 Hardening Kubernetes TLS Ingress 8883 e NetworkPolicy|25]]) chegavam ao homelab com os valores de desenvolvimento. O deploy por GitOps (KAN-78) precisa de todos os Segredos no git sem expor nenhum.

- **SOPS + age em vez de Sealed Secrets:** a chave é um ficheiro que sobrevive a uma reinstalação do k3s, os responsáveis pelo deploy podem decifrar e editar localmente (`sops edit`), e o Flux decifra SOPS sem controlador extra. Com Sealed Secrets o texto cifrado fica preso ao par de chaves do controlador e a rotação obriga a selar de novo valores inteiros.
- **Base sem Segredos:** os Segredos e o TLS de desenvolvimento passaram para `overlays/local` (`secrets.yaml` e `tls/`). Cada overlay fornece `trashcanned-db`, `trashcanned-mqtt`, `trashcanned-auth`, `mosquitto-tls` e `trashcanned-ingress-tls`. Porquê: em Kustomize um recurso cifrado com o mesmo id de um da base colide antes dos patches, e os geradores da base reescrevem nomes com hash.
- **Manifestos `kind: Secret` cifrados listados em `resources:`**, em `overlays/homelab/secrets/*.sops.yaml`. Só `data` e `stringData` são cifrados (`encrypted_regex`), para o Kustomize e o Flux lerem `kind` e `metadata`. Cada manifesto já traz `namespace: trashcanned` e o overlay do homelab não tem transformadores de namespace nem de labels, porque alterariam campos cobertos pelo MAC do SOPS.
- **Destinatários em `/.sops.yaml`:** a chave do homelab (instalada pelo KAN-78 como Secret `sops-age` em `flux-system`) e uma chave pessoal por responsável pelo deploy. Porquê: cada pessoa pode ser retirada com `sops updatekeys` sem tocar no cluster. As chaves privadas ficam no gestor de palavras-passe e nunca no git (`*.agekey` no `.gitignore`).
- **Chaves age clássicas (X25519):** o age 1.4 gera por omissão chaves pós-quânticas (`age1pq1…`), que o SOPS embutido no Flux pode ainda não suportar. As chaves são criadas com `age-keygen -pq=false`.
- **CA própria do homelab:** gerada com o mesmo `gerar-certs.sh` (`CA_CN="TrashCanned homelab CA"`). O `ca.crt` público está em `overlays/homelab/ca.crt`, a chave da CA é descartada. Atalho: a rotação obriga a gerar tudo de novo e o certificado do Mosquitto não tem o IP nem o nome do homelab na LAN; a evolução é cert-manager com um nome real.
- **Credenciais dos sensores fora do git:** são geradas pelo `svc-core` ([[18 APIs de inventario, provisionamento MQTT de sensores e eventos de contentor|18]]). O `trashcanned-mqtt` do homelab só tem `admin` e `svc-*`; as chaves de desenvolvimento `sensor` e `sim-observador` passaram a `optional: true` no `mosquitto-init`.
- **Valores com `openssl rand -hex 24`:** só letras e dígitos, seguros dentro do `DATABASE_URL`, e com o comprimento mínimo do admin do dynamic security.
- **O `.env` do homelab desaparece:** um só mecanismo e um deploy declarativo, sem ficheiro para copiar antes de aplicar.
- **CI:** o `k8s-manifests` valida o homelab com `kubeconform -skip Secret` (o campo `sops:` não passa no `-strict`) e falha se algum Secret do overlay renderizado não tiver metadados `sops` ou tiver um valor que não comece por `ENC[`.
- **Rotação manual:** depois de o Flux sincronizar, `kubectl rollout restart`. O procedimento (adicionar, renovar, retirar pessoas, deploy manual de emergência) está na secção "Segredos (SOPS + age)" do `main/README.md`.

---

Temas: [[Segurança]] · [[Kubernetes]] · [[CI e imagens]] · [[Decisões da Fase 3]]
