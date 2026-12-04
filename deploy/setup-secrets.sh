#!/usr/bin/env bash
# Segredos do servidor em /etc/versao-studio/secrets (P-7, docs/security/secrets-and-owner-bootstrap.md §4.1).
# Corre como root:  sudo deploy/setup-secrets.sh [install | switch | cleanup]
#
#   install  cria a pasta e os ficheiros que faltam. Nunca substitui um ficheiro que já existe.
#            Para cada segredo usa, por ordem: o ficheiro já em /etc; o valor actual em
#            /opt/versaostudio/shared (migração de um servidor existente); um valor aleatório novo.
#            Excepção: o BETTER_AUTH_SECRET é sempre novo, com versão (1:<64 hex>).
#   switch   tira os segredos do app.env (BETTER_AUTH_SECRET, DATABASE_URL, R2_FILES_SECRET_ACCESS_KEY)
#            imediatamente antes do deploy da versão que os lê dos ficheiros. Guarda o app.env
#            anterior em app.env.pre-secrets (600), para um rollback para uma versão antiga.
#   cleanup  depois do deploy e do verify.sh: apaga as cópias antigas (shared/secrets, migrate.env,
#            app.env.pre-secrets). Não há volta atrás depois disto.
#
# Dono e modo de cada ficheiro: root e só leitura; o grupo é o do processo que o lê dentro do
# contentor (1000 = «node» na imagem e «deploy» no anfitrião; 70 = «postgres» na imagem alpine).
# O Compose monta cada um só no contentor que precisa dele (docker-compose.yml, secção secrets).
# Nunca imprime valores.
set -euo pipefail

DIR=/etc/versao-studio/secrets
SHARED=/opt/versaostudio/shared
APP_GID=1000
PG_GID=70
MODE="${1:-install}"

die() { echo "ERRO: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "corre como root (sudo deploy/setup-secrets.sh $MODE)."
[ "$(id -u deploy 2>/dev/null)" = "$APP_GID" ] || die "o utilizador deploy tem de ter o uid $APP_GID (o mesmo do «node» na imagem)."
umask 077

envval() { [ -f "$2" ] && sed -n "s|^$1=||p" "$2" | head -1 || true; }

# put <nome> <grupo> <modo>: lê o valor do stdin e cria o ficheiro, se ainda não existir.
put() {
  local file="$DIR/$1" tmp
  if [ -e "$file" ]; then
    cat >/dev/null
    echo "mantido: $1"
    return
  fi
  tmp="$(mktemp "$DIR/.novo.XXXXXX")"
  cat > "$tmp"
  chown "root:$2" "$tmp"
  chmod "$3" "$tmp"
  mv "$tmp" "$file"
  echo "criado:  $1 (root:$2 $3)"
}

random_hex() { openssl rand -hex 32; }

install_secrets() {
  install -d -m 755 -o root -g root /etc/versao-studio
  install -d -m 711 -o root -g root "$DIR"

  local pg_owner pg_app
  pg_owner="$(cat "$SHARED/secrets/pg_owner_password" 2>/dev/null || true)"
  pg_app="$(cat "$SHARED/secrets/pg_app_password" 2>/dev/null || true)"
  [ -e "$DIR/pg_owner_password" ] || [ -n "$pg_owner" ] || pg_owner="$(random_hex)"
  [ -e "$DIR/pg_app_password" ] || [ -n "$pg_app" ] || pg_app="$(random_hex)"
  # Os ficheiros novos ficam com o valor que a base já usa; num servidor novo, com os gerados aqui.
  [ -e "$DIR/pg_owner_password" ] && pg_owner="$(cat "$DIR/pg_owner_password")"
  [ -e "$DIR/pg_app_password" ] && pg_app="$(cat "$DIR/pg_app_password")"

  printf '%s\n' "$pg_owner" | put pg_owner_password "$PG_GID" 440
  printf '%s\n' "$pg_app" | put pg_app_password "$PG_GID" 440

  local app_url migrate_url
  app_url="$(envval DATABASE_URL "$SHARED/app.env")"
  migrate_url="$(envval MIGRATION_DATABASE_URL "$SHARED/migrate.env")"
  [ -n "$app_url" ] || app_url="postgresql://versaostudio_app:$pg_app@postgres:5432/versaostudio"
  [ -n "$migrate_url" ] || migrate_url="postgresql://versaostudio_owner:$pg_owner@postgres:5432/versaostudio"
  printf '%s\n' "$app_url" | put database_url_app "$APP_GID" 440
  printf '%s\n' "$migrate_url" | put migration_database_url "$APP_GID" 440

  # Novo, com versão: o actual nunca é reutilizado (autorizado a 18/11, sem utilizadores nem 2FA).
  printf '1:%s\n' "$(random_hex)" | put better_auth_secret "$APP_GID" 440

  # Verificador de ficheiros (fase 8, ADR-022): palavra-passe do papel versaostudio_scanner e o URL
  # com que o contentor file-scanner se liga. Os dois com o mesmo valor; se só um existir, o outro
  # é feito a partir dele. O deploy/postgres/scanner-login.sh activa o login com este valor.
  local pg_scanner=""
  if [ -e "$DIR/pg_scanner_password" ]; then
    pg_scanner="$(cat "$DIR/pg_scanner_password")"
  elif [ -e "$DIR/database_url_scanner" ]; then
    pg_scanner="$(sed -n 's|^postgresql://versaostudio_scanner:\([0-9a-f]\{64\}\)@.*|\1|p' "$DIR/database_url_scanner")"
  fi
  [ -n "$pg_scanner" ] || pg_scanner="$(random_hex)"
  printf '%s\n' "$pg_scanner" | put pg_scanner_password "$APP_GID" 440
  printf 'postgresql://versaostudio_scanner:%s@postgres:5432/versaostudio\n' "$pg_scanner" | put database_url_scanner "$APP_GID" 440

  # Vazio quando a app ainda não tem armazenamento (o Compose exige que o ficheiro exista).
  envval R2_FILES_SECRET_ACCESS_KEY "$SHARED/app.env" | put r2_files_secret_access_key "$APP_GID" 440
  # Vazio = sem envio de e-mail (ADR-020). A chave é colocada pelo deploy/configure-email.sh.
  printf '' | put resend_api_key "$APP_GID" 440
  # Vazio = o servidor não confirma o Turnstile (ADR-032 §2.3). O segredo é colocado pelo deploy/configure-turnstile.sh.
  printf '' | put turnstile_secret_key "$APP_GID" 440
  # Vazios = pagamentos desligados (ADR-046 §3). Os quatro valores da AppyPay são colocados pelo deploy/configure-payments.sh.
  for f in appypay_client_id appypay_client_secret appypay_reference_key appypay_webhook_secret; do
    printf '' | put "$f" "$APP_GID" 440
  done
  # Vazio até o responsável colocar o token só de leitura do verificador (deploy/configure-r2-scanner.sh).
  printf '' | put r2_scanner_secret_access_key "$APP_GID" 440

  # Só no anfitrião (backup.sh corre como deploy). Criado pelo configure-offsite-backup.sh se faltar.
  if [ -f "$SHARED/secrets/r2_backup.env" ]; then
    put r2_backup.env "$APP_GID" 440 < "$SHARED/secrets/r2_backup.env"
  fi
  # Chave pública: não é segredo, mas fica junto e só o root a muda.
  if [ -f "$SHARED/backup_age_recipient" ]; then
    put backup_age_recipient root 444 < "$SHARED/backup_age_recipient"
  fi

  if [ -f "$SHARED/compose.env" ] && ! grep -q '^SECRETS_DIR=' "$SHARED/compose.env"; then
    printf 'SECRETS_DIR=%s\n' "$DIR" >> "$SHARED/compose.env"
    echo "compose.env: SECRETS_DIR acrescentado"
  fi
}

switch_app_env() {
  local env="$SHARED/app.env"
  for f in better_auth_secret database_url_app migration_database_url r2_files_secret_access_key pg_owner_password pg_app_password; do
    [ -e "$DIR/$f" ] || die "falta $DIR/$f: correr primeiro «install»."
  done
  [ -f "$env" ] || die "falta $env."
  if grep -qE '^(BETTER_AUTH_SECRET|DATABASE_URL|R2_FILES_SECRET_ACCESS_KEY)=' "$env"; then
    [ -e "$env.pre-secrets" ] || install -m 600 -o deploy -g deploy "$env" "$env.pre-secrets"
    local tmp
    tmp="$(mktemp "$SHARED/.app.env.XXXXXX")"
    grep -vE '^(BETTER_AUTH_SECRET|DATABASE_URL|R2_FILES_SECRET_ACCESS_KEY|R2_ACCOUNT_ID)=' "$env" > "$tmp" || true
    chown deploy:deploy "$tmp"
    chmod 600 "$tmp"
    mv "$tmp" "$env"
    echo "app.env: segredos retirados (cópia para rollback em app.env.pre-secrets)"
  else
    echo "app.env: já sem segredos"
  fi
}

cleanup_old() {
  rm -f "$SHARED/secrets/auth_secret" "$SHARED/secrets/pg_owner_password" "$SHARED/secrets/pg_app_password" \
        "$SHARED/secrets/r2_backup.env" "$SHARED/migrate.env" "$SHARED/app.env.pre-secrets" "$SHARED/backup_age_recipient"
  rmdir "$SHARED/secrets" 2>/dev/null || true
  echo "cópias antigas apagadas"
}

case "$MODE" in
  install) install_secrets ;;
  switch) switch_app_env ;;
  cleanup) cleanup_old ;;
  *) die "uso: setup-secrets.sh [install | switch | cleanup]" ;;
esac
