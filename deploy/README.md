# Operação na Hetzner — manual

Decisão: [ADR-011](../docs/adr/ADR-011-hetzner-reconstrucao.md). Estado real de cada passo:
[`docs/EXECUTION-LOG.md`](../docs/EXECUTION-LOG.md).

```
/opt/versaostudio/
├── app/          clone do repositório (Deploy Key só de leitura)
├── shared/       chmod 700 · fora do Git
│   ├── compose.env          domínio e memória (sem segredos)
│   ├── app.env              variáveis da aplicação (chmod 600)
│   ├── migrate.env          ligação do dono do esquema (chmod 600)
│   ├── secrets/             palavras-passe geradas no servidor (chmod 600)
│   └── current_tag · current_sha · previous_tag
└── backups/      cópias do PostgreSQL verificadas
```

## 1. Preparar o servidor (uma vez)

No teu computador, com a chave SSH que puseste na Hetzner ao criar o servidor:

```bash
scp deploy/hetzner-setup.sh deploy/harden-ssh.sh root@<IP>:/root/
ssh root@<IP> 'bash /root/hetzner-setup.sh'
```

O script mostra CPU, RAM e disco reais, instala Docker, activa UFW (22, 80, 443) e fail2ban,
cria o utilizador `deploy`, gera os segredos e a chave de deploy, e imprime a chave pública.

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

**`BETTER_AUTH_SECRET`** (obrigatória a partir da Etapa 6; sem ela a aplicação não arranca e o deploy
volta atrás sozinho). Gerar no servidor, sem a mostrar no ecrã:

```bash
f=/opt/versaostudio/shared/app.env
grep -q '^BETTER_AUTH_SECRET=' "$f" || printf 'BETTER_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" >> "$f"
chmod 600 "$f"
```

Guardar uma cópia fora do servidor (gestor de palavras-passe), como a chave `age`: a variável cifra
os segredos TOTP. Perdê-la ou mudá-la obriga toda a equipa a configurar o 2FA de novo (ADR-014 §2.4).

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
de funcionar também com a versão anterior da aplicação.

**Migrações destrutivas** (`DROP`, `TRUNCATE`, `DELETE FROM`, mudança de tipo) param o deploy.
Só com autorização: `ALLOW_DESTRUCTIVE_MIGRATION=1 deploy/deploy.sh`.

### Primeiro OWNER (uma vez, depois do primeiro deploy da Etapa 6)

Corre o responsável, no servidor, com o seu e-mail e nome. Não há registo aberto: todas as outras
contas nascem de convites feitos no backoffice.

```bash
cd /opt/versaostudio/app && APP_TAG=$(cat ../shared/current_tag) \
  docker compose --env-file ../shared/compose.env --profile tools run --rm migrate \
  node scripts/bootstrap-owner.mjs --email <e-mail> --name "<nome>" \
    --organization "Versão Digital LDA" --slug versao-digital \
    --app-url "$(grep '^APP_URL=' ../shared/app.env | cut -d= -f2-)"
```

- Imprime **só nesse terminal** um link para definir a palavra-passe, válido 60 min. Abrir, definir
  a palavra-passe, entrar e configurar o 2FA (obrigatório). Guardar os 10 códigos de recuperação.
- Recusa correr se já existir uma organização ou o e-mail. Fica `AuditLog` `bootstrap.owner`.
- Se o link expirar sem ser usado, ou se o único OWNER perder a palavra-passe enquanto o e-mail não
  está configurado, emitir um novo link (não cria nem apaga nada; fica `AuditLog` CRITICAL):
  ```bash
  cd /opt/versaostudio/app && APP_TAG=$(cat ../shared/current_tag) \
    docker compose --env-file ../shared/compose.env --profile tools run --rm migrate \
    node scripts/bootstrap-owner.mjs --reissue --email <e-mail> \
      --app-url "$(grep '^APP_URL=' ../shared/app.env | cut -d= -f2-)"
  ```
- Recomendado: convidar logo um segundo OWNER de reserva, para a recuperação não depender do servidor.

## 5. Cópias de segurança

Diária às 03:15 UTC (cron do `deploy`) e antes de cada deploy com migrações. Cada cópia:
`pg_dump -Fc` verificado com `pg_restore --list` → 14 dias no servidor → cifrada com **age** para a
chave pública em `shared/backup_age_recipient` → enviada para o **Cloudflare R2** (35 dias).

A tarefa é instalada por `deploy/system/apply.sh` (corre em cada deploy), num bloco gerido do
crontab do `deploy`, junto com a recarga do Nginx e a monitorização (§7).

Saída do `backup.sh`: 0 OK · 1 cópia local falhou · 2 envio para o R2 falhou · 3 R2 por configurar.
Última cópia fora do servidor com sucesso: `shared/last_offsite_backup`.

### Chave de cifra

A **chave privada não está no servidor**: fica com o responsável (gestor de palavras-passe) e, para
operar, em `~/.config/versaostudio/backup-age-key.txt` (600) no Mac de administração. **Sem ela as
cópias do R2 não se abrem.** A pública obtém-se com `age-keygen -y <ficheiro-da-chave>`.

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
( . deploy/lib/r2.sh; r2_load ../shared/secrets/r2_backup.env; r2_rclone lsf -R "r2:$R2_BUCKET/daily/" )
( . deploy/lib/r2.sh; r2_load ../shared/secrets/r2_backup.env; r2_rclone cat "r2:$R2_BUCKET/daily/<ficheiro>.dump.age" ) > <ficheiro>.dump.age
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
crescimento em [`docs/operations/capacity.md`](../docs/operations/capacity.md).

- `deploy/monitor.sh` a cada 5 min → `/opt/versaostudio/monitoring/` (CSV por dia, 90 dias;
  `alerts.log` com os limites passados). O `verify.sh` falha se a monitorização parar ou houver
  alertas críticos nas últimas 24 h.
- Limpeza em cada deploy: 5 imagens por repositório, imagens sem nome e cache de build acima de
  3 GB. **Volumes nunca.**
- Logs: contentores 10 MB × 5 (Docker); journal com tecto de 1 GB; `backup.log` e logs da
  monitorização rodam semanalmente (12 semanas).
- `deploy/system/apply.sh` instala logrotate, journald e o crontab gerido. Idempotente; o
  `deploy.sh` corre-o no fim de cada deploy.

## 8. Diagnóstico

```bash
cd /opt/versaostudio/app
alias dc='APP_TAG=$(cat ../shared/current_tag) docker compose --env-file ../shared/compose.env'
dc ps                    # estado e health checks
dc logs -f --tail 100 app
dc exec postgres psql -U versaostudio_owner versaostudio
sudo ufw status · sudo fail2ban-client status sshd
```
