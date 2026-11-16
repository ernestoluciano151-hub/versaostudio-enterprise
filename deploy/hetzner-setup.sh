#!/usr/bin/env bash
# Preparação inicial de uma VPS Hetzner (Ubuntu 24.04 ou 26.04 LTS) para o VersaoStudio Enterprise.
# Corre como root, uma vez; pode ser repetido sem estragar nada (idempotente).
#
#   sudo bash deploy/hetzner-setup.sh
#
# O que faz:
#   1. verifica o sistema e mostra CPU, RAM e disco reais
#   2. actualizações de segurança automáticas
#   3. utilizador administrativo (ADMIN_USER, por omissão «deploy») com a chave SSH do root
#   4. Docker Engine + Compose (repositório oficial da Docker)
#   5. UFW: só 22, 80 e 443; fail2ban para o SSH
#   6. swap de 2 GB se não existir
#   7. pastas /opt/versaostudio e segredos gerados no servidor (nunca no repositório)
#   8. chave de deploy só de leitura para o GitHub, com known_hosts verificado
#
# O que NÃO faz: mexer na configuração do SSH. Isso é o deploy/harden-ssh.sh, que só corre depois
# de confirmar que o login com a chave do novo utilizador funciona (para não ficar trancado fora).
set -euo pipefail

ADMIN_USER="${ADMIN_USER:-deploy}"
BASE_DIR="/opt/versaostudio"
SHARED_DIR="$BASE_DIR/shared"

log() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "correr como root (sudo)."

# ── 1. Sistema ────────────────────────────────────────────────────────────────
log "1/8 Sistema"
. /etc/os-release
# Só versões LTS testadas; o repositório oficial da Docker tem ambas (noble, resolute).
case "${ID:-}:${VERSION_ID:-}" in
  ubuntu:24.04|ubuntu:26.04) ;;
  *) die "esperado Ubuntu 24.04 ou 26.04 LTS, encontrado ${PRETTY_NAME:-desconhecido}." ;;
esac
echo "SO:    $PRETTY_NAME"
echo "CPU:   $(nproc) vCPU ($(lscpu | awk -F: '/Model name/ {gsub(/^ +/,"",$2); print $2; exit}'))"
echo "RAM:   $(free -h | awk '/^Mem:/ {print $2}') (total)"
echo "Disco: $(df -h / | awk 'NR==2 {print $4 " livres de " $2}')"
RAM_MB="$(free -m | awk '/^Mem:/ {print $2}')"
if [ "$RAM_MB" -lt 7000 ]; then
  echo "AVISO: menos de 8 GB de RAM. Reduzir PG_SHARED_BUFFERS, PG_MEM_LIMIT e APP_MEM_LIMIT em $SHARED_DIR/compose.env (deploy/README.md §3)."
fi

# ── 2. Actualizações ──────────────────────────────────────────────────────────
log "2/8 Actualizações de segurança"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -yq
# rclone não vem do apt: o 1.60 do Ubuntu falha com o R2 (deploy/lib/r2.sh usa a imagem oficial).
apt-get install -yq ca-certificates curl git gnupg ufw fail2ban unattended-upgrades openssl age
dpkg-reconfigure -f noninteractive unattended-upgrades
timedatectl set-timezone UTC

# ── 3. Utilizador administrativo ──────────────────────────────────────────────
log "3/8 Utilizador $ADMIN_USER"
if ! id "$ADMIN_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$ADMIN_USER"
fi
usermod -aG sudo "$ADMIN_USER"
install -d -m 700 -o "$ADMIN_USER" -g "$ADMIN_USER" "/home/$ADMIN_USER/.ssh"
AUTH_KEYS="/home/$ADMIN_USER/.ssh/authorized_keys"
if [ ! -s "$AUTH_KEYS" ]; then
  [ -s /root/.ssh/authorized_keys ] || die "o root não tem chaves em /root/.ssh/authorized_keys para copiar."
  install -m 600 -o "$ADMIN_USER" -g "$ADMIN_USER" /root/.ssh/authorized_keys "$AUTH_KEYS"
  echo "Chaves do root copiadas para $ADMIN_USER."
fi
# sudo sem palavra-passe só para este utilizador: a autenticação é a chave SSH.
echo "$ADMIN_USER ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$ADMIN_USER"
chmod 440 "/etc/sudoers.d/90-$ADMIN_USER"
visudo -cf "/etc/sudoers.d/90-$ADMIN_USER" >/dev/null

# ── 4. Docker ─────────────────────────────────────────────────────────────────
log "4/8 Docker Engine + Compose"
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
usermod -aG docker "$ADMIN_USER"
# Rotação de logs por omissão para contentores que não a definam.
if [ ! -f /etc/docker/daemon.json ]; then
  cat > /etc/docker/daemon.json <<'JSON'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "5" }, "live-restore": true }
JSON
  systemctl restart docker
fi
systemctl enable --now docker
docker --version
docker compose version

# ── 5. Firewall e fail2ban ────────────────────────────────────────────────────
log "5/8 UFW e fail2ban"
# A sessão SSH actual não cai: a regra do 22 entra antes de activar o UFW.
ufw allow 22/tcp comment 'SSH'
ufw allow 80/tcp comment 'HTTP'
ufw allow 443/tcp comment 'HTTPS'
ufw default deny incoming
ufw default allow outgoing
ufw --force enable
ufw status verbose
# Nota: o Docker publica portas por fora do UFW. Por isso, no docker-compose.yml, só o Nginx
# publica portas (80 e 443); Postgres e Redis ficam numa rede interna sem portas.
cat > /etc/fail2ban/jail.d/sshd.local <<'JAIL'
[sshd]
enabled  = true
backend  = systemd
maxretry = 5
findtime = 10m
bantime  = 1h
JAIL
systemctl enable --now fail2ban
systemctl restart fail2ban

# ── 6. Swap ───────────────────────────────────────────────────────────────────
log "6/8 Swap"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 >/dev/null
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-swappiness.conf
fi
swapon --show

# ── 7. Pastas e segredos ──────────────────────────────────────────────────────
log "7/8 Pastas e segredos em $SHARED_DIR"
install -d -m 755 -o "$ADMIN_USER" -g "$ADMIN_USER" "$BASE_DIR" "$BASE_DIR/backups"
install -d -m 700 -o "$ADMIN_USER" -g "$ADMIN_USER" "$SHARED_DIR" "$SHARED_DIR/secrets"

secret() { # cria o ficheiro só se não existir; nunca substitui um segredo em uso
  local file="$SHARED_DIR/secrets/$1"
  if [ ! -s "$file" ]; then
    openssl rand -hex 32 > "$file"
    chown "$ADMIN_USER:$ADMIN_USER" "$file"
    chmod 600 "$file"
    echo "Gerado: secrets/$1"
  fi
}
secret pg_owner_password
secret pg_app_password
secret auth_secret
# O Compose monta os segredos com as permissões do anfitrião, e o Postgres corre os scripts de
# init como «postgres» (uid/gid 70 na imagem alpine). Sem leitura pelo grupo 70, o
# 02-app-role.sh não lê a palavra-passe e o papel da aplicação não é criado.
chgrp 70 "$SHARED_DIR/secrets/pg_owner_password" "$SHARED_DIR/secrets/pg_app_password"
chmod 640 "$SHARED_DIR/secrets/pg_owner_password" "$SHARED_DIR/secrets/pg_app_password"

if [ ! -f "$SHARED_DIR/compose.env" ]; then
  cat > "$SHARED_DIR/compose.env" <<ENV
# Lido pelo deploy/deploy.sh (docker compose --env-file). Sem segredos aqui.
SHARED_DIR=$SHARED_DIR
APP_DOMAIN=CONFIGURAR.exemplo.ao
# Branch instalada pelo deploy.sh sem argumentos (obrigatória). Passa a main quando a
# reconstrução for fundida.
DEPLOY_BRANCH=rebuild/hetzner
# Memória para 8 GB de RAM. Ajustar se o servidor tiver outra dimensão (deploy/README.md §3).
PG_SHARED_BUFFERS=1GB
PG_EFFECTIVE_CACHE_SIZE=3GB
PG_MEM_LIMIT=2g
REDIS_MAXMEMORY=256mb
APP_MEM_LIMIT=2g
APP_HEAP_MB=1536
ENV
  chown "$ADMIN_USER:$ADMIN_USER" "$SHARED_DIR/compose.env"
  chmod 600 "$SHARED_DIR/compose.env"
fi

PG_APP="$(cat "$SHARED_DIR/secrets/pg_app_password")"
PG_OWNER="$(cat "$SHARED_DIR/secrets/pg_owner_password")"
AUTH="$(cat "$SHARED_DIR/secrets/auth_secret")"
if [ ! -f "$SHARED_DIR/app.env" ]; then
  cat > "$SHARED_DIR/app.env" <<ENV
# Variáveis da aplicação (docs/operations/environment-variables.md). chmod 600, fora do Git.
NODE_ENV=production
APP_URL=https://CONFIGURAR.exemplo.ao
DATABASE_URL=postgresql://versaostudio_app:$PG_APP@postgres:5432/versaostudio
REDIS_URL=redis://redis:6379
BETTER_AUTH_SECRET=$AUTH
# Cloudflare R2 (por preencher quando o bucket existir)
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
ENV
fi
if [ ! -f "$SHARED_DIR/migrate.env" ]; then
  cat > "$SHARED_DIR/migrate.env" <<ENV
MIGRATION_DATABASE_URL=postgresql://versaostudio_owner:$PG_OWNER@postgres:5432/versaostudio
ENV
fi
chown "$ADMIN_USER:$ADMIN_USER" "$SHARED_DIR/app.env" "$SHARED_DIR/migrate.env"
chmod 600 "$SHARED_DIR/app.env" "$SHARED_DIR/migrate.env"

# ── 8. Chave de deploy para o GitHub ──────────────────────────────────────────
log "8/8 Chave de deploy (só leitura) e known_hosts do GitHub"
SSH_DIR="/home/$ADMIN_USER/.ssh"
KEY="$SSH_DIR/github_deploy"
if [ ! -f "$KEY" ]; then
  sudo -u "$ADMIN_USER" ssh-keygen -t ed25519 -N "" -C "versaostudio-deploy@$(hostname)" -f "$KEY" >/dev/null
fi

# Impressões digitais publicadas pelo GitHub em
# https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints
# O known_hosts só é escrito se a chave recebida coincidir. Nunca StrictHostKeyChecking=no.
GITHUB_ED25519_FP="SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU"
SCANNED="$(ssh-keyscan -t ed25519 github.com 2>/dev/null)"
RECEIVED_FP="$(printf '%s\n' "$SCANNED" | ssh-keygen -lf - | awk '{print $2}')"
[ "$RECEIVED_FP" = "$GITHUB_ED25519_FP" ] || die "a chave do github.com ($RECEIVED_FP) não coincide com a publicada. Parar e investigar."
printf '%s\n' "$SCANNED" > "$SSH_DIR/known_hosts"
cat > "$SSH_DIR/config" <<CFG
Host github.com
  IdentityFile $KEY
  IdentitiesOnly yes
  StrictHostKeyChecking yes
CFG
chown "$ADMIN_USER:$ADMIN_USER" "$SSH_DIR/known_hosts" "$SSH_DIR/config"
chmod 600 "$SSH_DIR/config" "$KEY"
chmod 644 "$SSH_DIR/known_hosts" "$KEY.pub"

log "Concluído"
cat <<MSG
Próximos passos (deploy/README.md):
  1. Testar NOUTRA janela, sem fechar esta:  ssh $ADMIN_USER@<ip-do-servidor>
  2. Só depois:  sudo bash deploy/harden-ssh.sh
  3. Adicionar esta chave pública como Deploy Key SÓ DE LEITURA no repositório:
$(cat "$KEY.pub")
MSG
