# Operação na Hetzner — manual

Decisão: [ADR-011](../docs/adr/ADR-011-hetzner-reconstrucao.md). Estado real de cada passo:
[`docs/EXECUTION-LOG.md`](../docs/EXECUTION-LOG.md).

```
/opt/versaostudio/
├── app/          clone do repositório (Deploy Key só de leitura)
├── shared/       chmod 700 · fora do Git · sem segredos
│   ├── compose.env          domínio, memória e SECRETS_DIR
│   ├── app.env              configuração da aplicação (chmod 600; APP_URL, REDIS_URL, R2_FILES_* públicas)
│   └── current_tag · current_sha · previous_tag · last_offsite_backup
└── backups/      cópias do PostgreSQL verificadas

/etc/versao-studio/secrets/   root 711 · um ficheiro por segredo · deploy/setup-secrets.sh
├── pg_owner_password · pg_app_password          root:70 440   (só o contentor postgres)
├── database_url_app · better_auth_secret        root:deploy 440 (app; e auth-tools)
├── r2_files_secret_access_key                   root:deploy 440 (app; vazio sem armazenamento)
├── resend_api_key                               root:deploy 440 (app; vazio sem e-mail; deploy/configure-email.sh)
├── turnstile_secret_key                         root:deploy 440 (app; vazio sem Turnstile; deploy/configure-turnstile.sh)
├── appypay_client_id · appypay_client_secret    root:deploy 440 (app; vazios sem pagamentos; deploy/configure-payments.sh)
├── appypay_reference_key · appypay_webhook_secret   root:deploy 440 (idem: os quatro vão juntos; payments-tools monta só os três da consulta)
├── r2_scanner_secret_access_key                 root:deploy 440 (file-scanner; token só de leitura; deploy/configure-r2-scanner.sh)
├── migration_database_url                       root:deploy 440 (migrate)
├── pg_scanner_password · database_url_scanner   root:deploy 440 (fase 8: scanner-login.sh no deploy; file-scanner)
├── r2_backup.env                                root:deploy 440 (backup.sh, no anfitrião)
└── backup_age_recipient                         root 444 (chave pública das cópias)
```

Cada contentor monta só os seus (Docker secrets, em `/run/secrets/`) e lê-os por `*_FILE`; nenhum
segredo passa por variáveis de ambiente nem aparece no `docker inspect`. Em produção a app recusa
arrancar se um segredo vier do ambiente, faltar, ou for curto, de exemplo ou de baixa entropia.
Arquitectura e porquê: [`docs/security/secrets-and-owner-bootstrap.md`](../docs/security/secrets-and-owner-bootstrap.md).

## 1. Preparar o servidor (uma vez)

No teu computador, com a chave SSH que puseste na Hetzner ao criar o servidor:

```bash
scp deploy/hetzner-setup.sh deploy/setup-secrets.sh deploy/harden-ssh.sh root@<IP>:/root/
ssh root@<IP> 'bash /root/hetzner-setup.sh'
```

O script mostra CPU, RAM e disco reais, instala Docker, activa UFW (22, 80, 443) e fail2ban,
cria o utilizador `deploy`, gera os segredos em `/etc/versao-studio/secrets` (`setup-secrets.sh`,
nunca impressos) e a chave de deploy, e imprime a chave pública.

**Sem fechar a sessão do root**, noutra janela:

```bash
ssh deploy@<IP>
```

Só se entrou:

```bash
ssh root@<IP> 'bash /root/harden-ssh.sh --confirmo-login-com-chave'
```

A partir daqui o root deixa de entrar por SSH e só há login com chave.

## 2. Ligar o servidor ao GitHub

A chave pública impressa no passo 1 entra como **Deploy Key só de leitura** (com o `gh`
autenticado no teu computador):

```bash
gh repo deploy-key add chave.pub --repo ernestoluciano151-hub/versaostudio-enterprise --title "hetzner-prod (leitura)"
```

Sem `--allow-write`. No servidor:

```bash
git clone git@github.com:ernestoluciano151-hub/versaostudio-enterprise.git /opt/versaostudio/app
```

O `known_hosts` foi escrito pelo `hetzner-setup.sh` só depois de confirmar a impressão digital
publicada pelo GitHub. Nunca usar `StrictHostKeyChecking=no`.

## 3. Configurar

```bash
nano /opt/versaostudio/shared/compose.env   # APP_DOMAIN e memória
nano /opt/versaostudio/shared/app.env       # APP_URL, R2…
```

`app.env` não leva segredos: o deploy recusa avançar se encontrar lá `BETTER_AUTH_SECRET`,
`DATABASE_URL` ou `R2_FILES_SECRET_ACCESS_KEY`.

**`BETTER_AUTH_SECRET`** é gerado pelo `setup-secrets.sh` com versão (`1:<64 hex>`), nunca é mostrado
e não precisa de cópia fora do servidor: perdê-lo só obriga a entrar de novo e a configurar o 2FA
outra vez (ADR-014 §2.4). Rodá-lo: §4, «Rotação do BETTER_AUTH_SECRET».

Memória (valores por omissão para 8 GB):

| RAM do servidor | PG_SHARED_BUFFERS | PG_EFFECTIVE_CACHE_SIZE | PG_MEM_LIMIT | APP_MEM_LIMIT | APP_HEAP_MB |
|---|---|---|---|---|---|
| 4 GB | 512MB | 1536MB | 1g | 1g | 768 |
| 8 GB | 1GB | 3GB | 2g | 2g | 1536 |
| 16 GB | 2GB | 6GB | 4g | 3g | 2304 |

## 4. Deploy

```bash
cd /opt/versaostudio/app && deploy/deploy.sh            # último commit da branch de produção
deploy/deploy.sh <commit>                              # versão concreta
DEPLOY_BRANCH=outra-branch deploy/deploy.sh            # outra branch, só desta vez
```

A branch de produção é `DEPLOY_BRANCH` em `shared/compose.env` (obrigatória: sem ela o deploy recusa). Enquanto a
reconstrução não estiver em `main`, o servidor tem `DEPLOY_BRANCH=rebuild/hetzner`.

Primeira vez, depois do primeiro deploy e com o DNS a apontar para o servidor:

```bash
deploy/init-ssl.sh <domínio> [email]
```

**Rollback:** `deploy/deploy.sh $(cat /opt/versaostudio/shared/previous_tag)` — ou automático,
se a nova versão não passar o health check em 120 s. As migrações não recuam: cada migração tem
de funcionar também com a versão anterior da aplicação. **Os scripts da base** (`app-privileges.sql`,
`scanner-login.sh`) são os das migrações aplicadas, não os da versão anterior: o `deploy.sh` usa a
cópia em `shared/db-scripts`, guardada pelo último deploy normal (ADR-023 §2.1); sem ela, pára antes
de tocar na app. Fazer o rollback a partir do clone actualizado (o `deploy.sh` em uso tem de ser o
desta versão ou posterior). Depois: `deploy/checks/verify.sh`.

**Rollback para antes de uma regra de segurança** ([ADR-025](../docs/adr/ADR-025-partilha-nao-analisado-e-rollback.md) §2.4):
se a versão escolhida não conhece uma migração protegida já aplicada (hoje a **008**, «não analisado»
de um cliente, e a **009**, confirmação da partilha), o `deploy.sh` mostra as regras que a aplicação
deixa de aplicar e pede o nome da migração mais antiga perdida, antes de construir e outra vez antes das
migrações. Num terminal: `ssh -t deploy@… 'cd /opt/versaostudio/app && deploy/deploy.sh <tag>'` e
escrever o nome. Sem terminal (`ssh … </dev/null`): `CONFIRMAR_ROLLBACK=<migração> deploy/deploy.sh <tag>`
(o `deploy.sh` diz qual). Sem confirmação, o clone volta à versão em funcionamento e nada muda. O
rollback automático (health check falhado) não pergunta: repõe a versão anterior e avisa as regras
perdidas. A lista está em `deploy/lib/rollback-guard.sh`; uma migração nova que proteja uma regra
acrescenta-se lá (o teste `tests/tooling/rollback-guard.test.ts` exige que exista no repositório).

**Configuração do ClamAV** (`deploy/clamav/clamd.conf`, `freshclam.conf`): entra no contentor por bind
mount de ficheiro, e o clamd só a lê ao arrancar. O `deploy.sh` recria o contentor quando a configuração
que ele vê não é a do clone, ou mudou depois de ele arrancar (`deploy/lib/clamav-config.sh`; ~1 min, os
ficheiros enviados entretanto esperam). O `verify.sh` confirma-o e prova o efeito: um ZIP com um ficheiro
interno acima do `MaxFileSize` tem de dar «não analisado» (`clamd-check.mjs --limits`, ~30 s). Uma
alteração à mão no servidor também se aplica com `deploy/deploy.sh <tag actual>`. Falha de 20/11:
[QA](../docs/QUALITY-ASSURANCE.md), «falha 18».

**Token do R2 do verificador (só de leitura):** `deploy/configure-r2-scanner.sh set` (o ID e a chave
lidos escondidos; recusa o token da aplicação), `… check` (prova no contentor) e `… status`.

**Migrações destrutivas** (`DROP`, `TRUNCATE`, `DELETE FROM`, mudança de tipo) param o deploy.
Só com autorização: `ALLOW_DESTRUCTIVE_MIGRATION=1 deploy/deploy.sh`.

**CSP do Nginx** ([ADR-019](../docs/adr/ADR-019-download-livro-razao-e-csp.md) §3): o `connect-src` leva a
origem do bucket dos ficheiros, `R2_FILES_ORIGIN`, que o `deploy.sh` e o `init-ssl.sh` tiram do
`R2_FILES_ENDPOINT` do `app.env` (`deploy/lib/csp.sh`; só esquema e anfitrião, e só se for
`https://<conta>.r2.cloudflarestorage.com`). Não se escreve à mão. Com os templates, os snippets ou a
origem alterados, o deploy valida a configuração nova (`nginx -t`) num contentor descartável e só
depois recria o Nginx. Um `docker compose up` do Nginx feito à mão, sem `R2_FILES_ORIGIN` no
ambiente, recria-o com `connect-src 'self'`: os envios param (a política fecha, não abre) até ao
deploy seguinte. Para repor sem deploy:

```bash
. deploy/lib/csp.sh && R2_FILES_ORIGIN="$(r2_files_origin /opt/versaostudio/shared/app.env)" APP_TAG="$(cat /opt/versaostudio/shared/current_tag)" docker compose --env-file /opt/versaostudio/shared/compose.env up -d nginx
```

### Primeiro OWNER (uma vez, depois do primeiro deploy)

Corre o responsável, numa sessão SSH interactiva. Não há registo aberto nem promoção pela
aplicação: este é o único caminho para criar um OWNER, e as outras contas nascem de convites.

```bash
ssh -t deploy@<IP> /opt/versaostudio/app/deploy/bootstrap-owner.sh
```

- Pergunta nome, e-mail, organização, slug e a palavra-passe (duas vezes, sem eco). A palavra-passe
  nunca vai em argumentos, variáveis ou ficheiros, e as regras são as da aplicação (12 a 128 caracteres,
  sem palavras óbvias).
- Cria numa só transacção utilizador, conta (argon2id), organização e OWNER. Fica `AuditLog`
  CRITICAL `bootstrap.owner` com o utilizador do sistema e o anfitrião que correram o comando.
- Recusa se já existir uma organização, e explica porquê.
- No primeiro login a aplicação obriga a configurar o 2FA. Guardar os 10 códigos de recuperação.
- OWNER sem acesso (palavra-passe perdida): `deploy/bootstrap-owner.sh --reset-password` — só para
  um OWNER activo; termina todas as sessões; `AuditLog` CRITICAL.
- Recomendado: convidar logo um segundo OWNER de reserva.

### Rotação do BETTER_AUTH_SECRET

Três passos, como `deploy` (testados em `tests/db/auth-secret-rotation.test.ts`). **O primeiro
termina todas as sessões**: avisar a equipa antes.

```bash
deploy/rotate-auth-secret.sh status      # versões, impressões digitais, cópias e 2FA por versão
deploy/rotate-auth-secret.sh add         # cópia do ficheiro; versão nova à frente (só a impressão
                                         # digital no ecrã); a anterior continua a decifrar
deploy/rotate-auth-secret.sh reencrypt   # TOTP e códigos de recuperação passam para a nova
deploy/rotate-auth-secret.sh check       # cada 2FA decifra só com a nova (contagens, sem contas)
deploy/rotate-auth-secret.sh retire      # recifra, verifica e retira as versões anteriores
deploy/rotate-auth-secret.sh forget      # apaga a cópia, depois de confirmadas as entradas
```

A cópia (`.better_auth_secret.antes-v<N>`, root:deploy 440) é feita antes da troca e reposta
sozinha se a app não arrancar com a versão nova. Só o `forget` a apaga, e só depois do `retire`.
Sem a recifra, retirar a versão anterior deixaria todos os 2FA inutilizáveis; por isso o `retire`
recifra e verifica sempre antes. A impressão digital é `printf %s <segredo> | sha256sum | cut -c1-12`.
Logo após uma suspeita de fuga: `add`, `reencrypt`, `check`, `retire` seguidos (e o `forget`).

## 5. Cópias de segurança

Diária às 03:15 UTC (cron do `deploy`) e antes de cada deploy com migrações. Cada cópia:
`pg_dump -Fc` verificado com `pg_restore --list` → 14 dias no servidor → cifrada com **age** para a
chave pública em `/etc/versao-studio/secrets/backup_age_recipient` → enviada para o **Cloudflare R2** (35 dias).

A tarefa é instalada por `deploy/system/apply.sh` (corre em cada deploy), num bloco gerido do
crontab do `deploy`, junto com a recarga do Nginx e a monitorização (§7).

Saída do `backup.sh`: 0 OK · 1 cópia local falhou · 2 envio para o R2 falhou · 3 R2 por configurar.
Última cópia fora do servidor com sucesso: `shared/last_offsite_backup`.

**Nomes e retenção no R2:**
- cada cópia tem nome único, `versaostudio-<data e hora UTC ao segundo>-<daily|pre-deploy|manual>.dump.age`
  (mais o `.sha256`); duas execuções em simultâneo esperam uma pela outra (`flock`), e a hora é lida
  depois do bloqueio;
- antes de enviar, o `backup.sh` lista o prefixo e **recusa** se o nome já existir. O `--immutable`
  do rclone não chega: no R2 sobrescreveu um objecto existente (provado a 19/11);
- a limpeza só apaga objectos com **36 dias ou mais**, pela data do próprio R2
  (`--use-server-modtime`, `OFFSITE_KEEP_DAYS`, por omissão 36). Nunca toca em cópias com menos de
  35 dias;
- **bucket lock** (retenção imposta pela Cloudflare): limitar aos prefixos `daily/`, `pre-deploy/` e
  `manual/`, **não** ao bucket inteiro. O `configure-offsite-backup.sh` escreve e apaga uma sonda em
  `_teste/` para provar o token; com o bucket todo bloqueado, a reconfiguração (rotação do token)
  falharia nesse passo.
- O `backup.sh` também regista o tamanho do bucket em `shared/r2_backups_bytes`, que o `monitor.sh`
  soma à ocupação dos ficheiros para o aviso dos 8 GB.

### Chave de cifra

A **chave privada não está no servidor**: fica com o responsável (gestor de palavras-passe) e, para
operar, em `~/.config/versaostudio/backup-age-key.txt` (600) no Mac de administração. **Sem ela as
cópias do R2 não se abrem.** A pública obtém-se com `age-keygen -y <ficheiro-da-chave>`.

Guardar a privada em **dois sítios independentes**: o gestor de palavras-passe e uma segunda cópia
física (impressa ou numa pen cifrada, guardada fora do escritório). O ficheiro no Mac é só a cópia
de trabalho.

**Recriar a cópia de trabalho a partir do gestor** (Mac novo ou perdido). Basta a linha
`AGE-SECRET-KEY-1…`; as linhas de comentário do ficheiro original são opcionais. Copiar a linha do
gestor e, no Terminal:

```bash
mkdir -p ~/.config/versaostudio && (umask 077; pbpaste > ~/.config/versaostudio/backup-age-key.txt); pbcopy < /dev/null
```

Conferir a impressão (tem de dar a `recipient_fp` dos manifestos, hoje `3ce538f2e8f2`) e correr a
prova de recuperação abaixo:

```bash
age-keygen -y ~/.config/versaostudio/backup-age-key.txt | tr -d '[:space:]' | shasum -a 256 | cut -c1-12
```

**Manifesto e versão da chave.** Cada cópia no R2 leva `<cópia>.dump.age.sha256` com o SHA-256 e o
tamanho do claro e do cifrado, a chave pública usada e a sua impressão digital
(`recipient_fp`, 12 caracteres). O `backup.sh` recalcula o SHA-256 do cifrado a partir do R2 depois
do envio. A impressão diz que chave privada abre cada cópia, depois de uma rotação.

**Prova de recuperação** (mensal, e depois de cada rotação da chave), no Mac:

```bash
deploy/checks/offsite-restore-drill.sh
```

O servidor lê do R2 o cifrado e o manifesto e envia-os pelo SSH; o Mac confere os SHA-256 e a
impressão da chave, decifra com a chave offline e restaura num Postgres descartável sem rede.
Imprime só hashes, impressões e contagens; apaga o contentor e os ficheiros decifrados.

**Rotação da chave `age`** (anual, ou já se a privada puder ter sido exposta):

1. No Mac: `age-keygen -o ~/.config/versaostudio/backup-age-key-AAAA.txt` e `chmod 600`. Guardar a
   privada nova nos dois sítios. **Não apagar a antiga.**
2. Instalar a pública nova no servidor (não é segredo):
   `age-keygen -y <nova> | ssh deploy@<IP> 'f=$(mktemp) && cat > "$f" && sudo install -m 444 -o root -g root "$f" /etc/versao-studio/secrets/backup_age_recipient; rm -f "$f"'`
3. `ssh deploy@<IP> /opt/versaostudio/app/deploy/backup.sh` e, no Mac,
   `AGE_KEY=<nova> deploy/checks/offsite-restore-drill.sh`: tem de passar com a nova.
4. Manter a privada antiga até a última cópia cifrada com ela sair do R2 (35 dias; o
   `recipient_fp` dos manifestos diz quais são). Só então destruí-la nos dois sítios.
5. Se a antiga foi exposta: as cópias antigas no R2 ficam legíveis para quem a tenha. Apagá-las
   no R2 depois de a nova passar a prova (passo 3), com autorização do responsável.

### Configurar o R2 (uma vez)

1. Cloudflare → R2 → criar um bucket só para cópias (ex.: `versaostudio-backups`), sem acesso público.
2. R2 → *Manage API tokens* → token com **Object Read & Write**, limitado a esse bucket.
3. No Mac, com as credenciais à mão (escrevem-se no servidor, não aparecem no ecrã):

```bash
ssh -t deploy@<ip> /opt/versaostudio/app/deploy/configure-offsite-backup.sh
```

O script testa escrita, leitura e apagamento no bucket antes de guardar. Depois: `deploy/backup.sh`.

O rclone corre pela imagem oficial com versão fixa (`rclone/rclone:1.69.1`, em `deploy/lib/r2.sh`), não
pelo pacote do Ubuntu: o 1.60 do apt envia para o R2 mas termina com `501 NotImplemented`. As
credenciais passam ao contentor pelo nome da variável e não aparecem na lista de processos.

### Restaurar

Sempre numa base ou servidor à parte; por cima da produção só com autorização explícita.

```bash
# 1. Cópia local (no servidor)
docker compose --env-file ../shared/compose.env exec -T postgres createdb -U versaostudio_owner versaostudio_restore_test
docker compose --env-file ../shared/compose.env exec -T postgres \
  pg_restore -U versaostudio_owner -d versaostudio_restore_test --no-owner < backups/<ficheiro>.dump

# 2. Cópia do R2: descarregar o .age (painel da Cloudflare, ou no servidor:)
( . deploy/lib/r2.sh; r2_load /etc/versao-studio/secrets/r2_backup.env; r2_rclone lsf -R "r2:$R2_BUCKET/daily/" )
( . deploy/lib/r2.sh; r2_load /etc/versao-studio/secrets/r2_backup.env; r2_rclone cat "r2:$R2_BUCKET/daily/<ficheiro>.dump.age" ) > <ficheiro>.dump.age
#    e decifrar no Mac (a chave privada só lá está):
age -d -i ~/.config/versaostudio/backup-age-key.txt -o restauro.dump <ficheiro>.dump.age
```

**Num servidor novo**, o Postgres tem de ser inicializado com `deploy/postgres/init/` (o normal com o
`docker-compose.yml`) **antes** do restauro: o dump não leva papéis, e sem `versaostudio_app` o
`pg_restore` falha nos `GRANT`. Depois: `pg_restore -d versaostudio --no-owner`.

**Depois de qualquer `pg_restore`, reaplicar os privilégios da aplicação** (obrigatório):

```bash
docker compose --env-file ../shared/compose.env exec -T postgres \
  psql -U versaostudio_owner -d versaostudio -v ON_ERROR_STOP=1 < deploy/postgres/app-privileges.sql
```

Sem isto, os privilégios por omissão do servidor novo devolvem `UPDATE` e `DELETE` ao papel da
aplicação no livro-razão e na auditoria (o trigger continua a recusar, mas perde-se uma das duas
camadas), e o EXECUTE de PUBLIC nas funções internas (ADR-013). A RLS, as políticas e os triggers
vêm no dump; o `restore-test.sh` confirma que ficam iguais à produção. O `deploy/checks/verify.sh` falha se isto for esquecido.

Teste de recuperação repetível, isolado (contentor sem rede, removido no fim):
`deploy/checks/restore-test.sh`. Verificação da infraestrutura: `deploy/checks/verify.sh`.

## 6. Certificados

O contentor `certbot` tenta renovar de 12 em 12 horas. Para o Nginx usar o certificado novo
(o `docker-compose.yml` exige `APP_TAG`, por isso a linha lê-o de `shared/current_tag`):

A recarga diária às 04:00 UTC (`nginx -s reload`, com o `APP_TAG` lido de `shared/current_tag`) é
instalada por `deploy/system/apply.sh`.

## 7. Capacidade, monitorização e limpeza

Servidor oficial: a **CPX32 existente** (4 vCPU, 7,7 GiB, 152 GB). Medições, limites e política de
crescimento em [`docs/operations/capacity.md`](../docs/operations/capacity.md). Procedimentos do
armazenamento de ficheiros (verificação, antivírus, reconciliação, tokens do R2, eliminações) em
[`docs/operations/storage-runbook.md`](../docs/operations/storage-runbook.md).

- `deploy/monitor.sh` a cada 5 min → `/opt/versaostudio/monitoring/` (CSV por dia, 90 dias;
  `alerts.log` com os limites passados). O `verify.sh` falha se a monitorização parar ou houver
  alertas críticos nas últimas 24 h.
- Limpeza em cada deploy: 5 imagens por repositório, imagens sem nome e cache de build própria acima de
  3 GB (`--max-used-space`; a partilhada com as imagens guardadas sai com elas). **Volumes nunca.**
- Logs: contentores 10 MB × 5 (Docker); journal com tecto de 1 GB; `backup.log` e logs da
  monitorização rodam semanalmente (12 semanas).
- `deploy/system/apply.sh` instala logrotate, journald e o crontab gerido. Idempotente; o
  `deploy.sh` corre-o no fim de cada deploy.
- **Armazenamento (fase 4):** `deploy/storage-reconcile.sh` às 04:30 compara a base com o R2 da
  app (contentor `storage-tools`, perfil `tools`, sistema de ficheiros só de leitura) e grava o resultado na base
  (`StorageReconciliation`) e em `shared/last_storage_reconcile`. Saída: 0 sem divergências ·
  1 divergências (`AVISO armazenamento` em `alerts.log`) · 2 erro (`CRITICO`) · 3 R2 por configurar.
  Registo em `/opt/versaostudio/monitoring/storage-reconcile.log`. Nunca apaga nem corrige: uma
  divergência investiga-se à mão. O `monitor.sh` soma a ocupação dos ficheiros e das cópias e
  avisa a partir do limite da política (8 GB).
- **Uploads abandonados (fase 5):** `deploy/storage-cleanup.sh` aos :20 de cada hora, no mesmo
  contentor `storage-tools`, aborta no R2 e marca `ABORTED` os uploads por concluir há mais de 24 h
  (a reserva da quota sai pelo trigger). Nunca toca num ficheiro concluído. Saída: 0 limpo ·
  1 algum ficou por abortar (`AVISO armazenamento`; a próxima hora repete) · 2 erro (`CRITICO`) ·
  3 R2 por configurar. Registo em `/opt/versaostudio/monitoring/storage-cleanup.log`; última
  execução em `shared/last_storage_cleanup`.
- **Pagamentos por referência (ADR-046):** `deploy/payments-reconcile.sh` de 5 em 5 minutos, no contentor
  `payments-tools` (perfil `tools`, só de leitura, só a base e os três valores da consulta à AppyPay). Sem
  `PAYMENTS_GATEWAY=appypay` no `app.env` sai logo. Nunca corre duas vezes ao mesmo tempo (`flock`) e pára aos
  4 minutos. Consulta o gateway por cada pagamento por confirmar e só então muda o estado. Saída: 0 tudo
  verificado · 1 alertas ou erros (`AVISO pagamentos`; o alerta está na auditoria) · 2 erro (`CRITICO`) ·
  3 desligados · 4 gateway sem resposta (não escreve a data). Registo em
  `/opt/versaostudio/monitoring/payments-reconcile.log`; última verificação em `shared/last_payments_reconcile`.
  O `monitor.sh` dá `CRITICO` se essa data tiver 20 minutos ou mais.
- **Aviso do gateway:** `POST /api/payments/appypay/webhook`, com o cabeçalho `X-Webhook-Secret`. Sem ele, 401.
  O valor e o endereço para o portal mostra-os `deploy/configure-payments.sh` uma única vez (`set` na primeira
  vez, ou `rotate-webhook`).

## 8. Diagnóstico

```bash
cd /opt/versaostudio/app
alias dc='APP_TAG=$(cat ../shared/current_tag) docker compose --env-file ../shared/compose.env'
dc ps                    # estado e health checks
dc logs -f --tail 100 app
dc exec postgres psql -U versaostudio_owner versaostudio
sudo ufw status · sudo fail2ban-client status sshd
```
