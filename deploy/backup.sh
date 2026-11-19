#!/usr/bin/env bash
# Cópia de segurança do PostgreSQL, verificada, com cópia cifrada fora do servidor. Corre como «deploy».
#
#   deploy/backup.sh            # diária (cron, deploy/README.md §5)
#   deploy/backup.sh pre-deploy # antes de migrações (chamado pelo deploy.sh)
#
# 1. pg_dump -Fc (restaura tabela a tabela, comprimido). O pg_restore --list tem de ler o ficheiro
#    inteiro; um dump truncado falha aqui e não fica a fingir que existe uma cópia.
# 2. Cópia fora do servidor (Cloudflare R2), cifrada com age para uma CHAVE PÚBLICA
#    (/etc/versao-studio/secrets/backup_age_recipient). A chave privada não está no servidor: quem
#    obtiver o bucket, ou o próprio servidor, não lê as cópias antigas. Credenciais em
#    /etc/versao-studio/secrets/r2_backup.env (root:deploy 440), escritas pelo
#    deploy/configure-offsite-backup.sh (R2_ENDPOINT opcional: jurisdição UE).
# 3. Manifesto <cópia>.dump.age.sha256, ao lado no R2: SHA-256 e tamanho do claro e do cifrado, a
#    chave pública usada e a sua impressão digital (que chave privada abre esta cópia, depois de
#    uma rotação). Depois do envio, o SHA-256 do cifrado é recalculado A PARTIR DO R2; diferente,
#    a cópia conta como falhada. A prova de recuperação (deploy/checks/offsite-restore-drill.sh,
#    no Mac com a chave privada) confere tudo pelo manifesto.
#
# Saída: 0 tudo bem · 1 cópia local falhou · 2 cópia local OK, envio para o R2 falhou ·
#        3 cópia local OK, R2 por configurar. Na pre-deploy, uma falha no R2 só avisa (o deploy segue
#        com a cópia local).
set -euo pipefail

BASE_DIR="/opt/versaostudio"
SHARED_DIR="$BASE_DIR/shared"
BACKUP_DIR="$BASE_DIR/backups"
KEEP_DAYS="${KEEP_DAYS:-14}"
# No R2, cada cópia fica pelo menos 35 dias (Bucket Lock em daily/, pre-deploy/ e manual/, que nem este
# token consegue contornar) e só é apagada a partir dos 36, medidos pela data de envio do próprio
# R2 (--use-server-modtime), a mesma que o bloqueio usa: a limpeza nunca toca numa cópia bloqueada.
OFFSITE_KEEP_DAYS="${OFFSITE_KEEP_DAYS:-36}"
LABEL="${1:-daily}"
case "$LABEL" in daily|pre-deploy|manual) ;; *) echo "ERRO: etiqueta $LABEL (daily, pre-deploy ou manual)." >&2; exit 1 ;; esac
SECRETS_DIR="${SECRETS_DIR:-/etc/versao-studio/secrets}"
OFFSITE_ENV="$SECRETS_DIR/r2_backup.env"
RECIPIENT="$SECRETS_DIR/backup_age_recipient"

# Uma cópia de cada vez (a diária do cron e a pre-deploy podem coincidir). O nome leva o segundo
# UTC e é calculado já com o bloqueio: duas cópias nunca têm o mesmo nome, e o envio recusa um nome
# que já exista no R2 (r2_new_name, abaixo). O «sleep 1» garante um segundo novo mesmo
# que a cópia anterior tenha acabado no segundo em que esta pediu o bloqueio.
exec 8>"$BACKUP_DIR/.backup.lock"
flock -w 3600 8 || { echo "ERRO: outra cópia ainda a correr ao fim de 1 h." >&2; exit 1; }
sleep 1
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$BACKUP_DIR/versaostudio-$STAMP-$LABEL.dump"

cd "$BASE_DIR/app"
APP_TAG="$(cat "$SHARED_DIR/current_tag" 2>/dev/null || echo none)"
export APP_TAG
compose() { docker compose --env-file "$SHARED_DIR/compose.env" "$@"; }

umask 077
compose exec -T postgres pg_dump -U versaostudio_owner -d versaostudio -Fc < /dev/null > "$FILE.partial"
compose exec -T postgres pg_restore --list < "$FILE.partial" > /dev/null \
  || { rm -f "$FILE.partial"; echo "ERRO: cópia inválida, descartada." >&2; exit 1; }
mv "$FILE.partial" "$FILE"
echo "Cópia local: $FILE ($(du -h "$FILE" | cut -f1))"

find "$BACKUP_DIR" -name 'versaostudio-*-daily.dump*' -mtime +"$KEEP_DAYS" -delete
find "$BACKUP_DIR" -name 'versaostudio-*-pre-deploy.dump*' -mtime +"$KEEP_DAYS" -delete

# shellcheck source=deploy/lib/r2.sh
. "$(dirname "$(readlink -f "$0")")/lib/r2.sh"

# Num subshell: as credenciais do R2 não ficam no ambiente do resto do script. Cada passo verifica
# o próprio resultado (|| exit 1), sem depender do set -e.
offsite() (
  r2_load "$OFFSITE_ENV" || exit 1
  [ -s "$RECIPIENT" ] || { echo "ERRO: falta a chave pública em $RECIPIENT." >&2; exit 1; }
  ENC="$FILE.age"
  MANIFEST="$ENC.sha256"
  REMOTE="r2:$R2_BUCKET/$LABEL/$(basename "$ENC")"
  trap 'rm -f "$ENC" "$MANIFEST"' EXIT
  # Nunca enviar por cima: o rclone 1.69 substitui um objecto existente mesmo com --immutable
  # (provado no R2 a 19/11). Lista-se a pasta, não o ficheiro, para que um erro do R2 pare aqui em
  # vez de parecer «não existe».
  r2_new_name() {
    local found
    found="$(r2_rclone lsf "r2:$R2_BUCKET/$LABEL/" --include "$1" </dev/null)" || { echo "ERRO: listagem do R2 falhou." >&2; return 1; }
    [ -z "$found" ] || { echo "ERRO: $LABEL/$1 já existe no R2; nada é substituído." >&2; return 1; }
  }
  r2_new_name "$(basename "$ENC")" && r2_new_name "$(basename "$MANIFEST")" || exit 1
  age -R "$RECIPIENT" -o "$ENC" "$FILE" || { echo "ERRO: cifra falhou." >&2; exit 1; }
  PUB="$(grep -v '^#' "$RECIPIENT" | grep -m1 . | tr -d '[:space:]')"
  CIPHER_SHA="$(sha256sum "$ENC" | cut -d' ' -f1)"
  {
    echo "format=versaostudio-backup-manifest/1"
    echo "created=$STAMP"
    echo "label=$LABEL"
    echo "file=$(basename "$ENC")"
    echo "plain_sha256=$(sha256sum "$FILE" | cut -d' ' -f1)"
    echo "plain_bytes=$(stat -c %s "$FILE")"
    echo "cipher_sha256=$CIPHER_SHA"
    echo "cipher_bytes=$(stat -c %s "$ENC")"
    echo "recipient=$PUB"
    echo "recipient_fp=$(printf %s "$PUB" | sha256sum | cut -c1-12)"
  } > "$MANIFEST"
  # O rclone confirma o MD5 depois do envio; aqui confirma-se também o tamanho e o SHA-256 lidos
  # do próprio R2 (descarregando o objecto: prova que o que lá está é o que foi cifrado).
  R2_MOUNT="$BACKUP_DIR" r2_rclone copyto "$ENC" "$REMOTE" || { echo "ERRO: envio falhou." >&2; exit 1; }
  REMOTE_SIZE="$(r2_rclone lsf --format s "$REMOTE")" || { echo "ERRO: leitura no R2 falhou." >&2; exit 1; }
  [ "$REMOTE_SIZE" = "$(stat -c %s "$ENC")" ] || { echo "ERRO: tamanho no R2 ($REMOTE_SIZE) diferente do local." >&2; exit 1; }
  REMOTE_SHA="$(r2_rclone cat "$REMOTE" | sha256sum | cut -d' ' -f1)"
  [ "$REMOTE_SHA" = "$CIPHER_SHA" ] || { echo "ERRO: SHA-256 no R2 diferente do cifrado local." >&2; exit 1; }
  R2_MOUNT="$BACKUP_DIR" r2_rclone copyto "$MANIFEST" "$REMOTE.sha256" || { echo "ERRO: envio do manifesto falhou." >&2; exit 1; }
  [ "$(r2_rclone cat "$REMOTE.sha256" | sha256sum)" = "$(sha256sum < "$MANIFEST")" ] || { echo "ERRO: manifesto no R2 diferente do local." >&2; exit 1; }
  cp "$MANIFEST" "$FILE.manifest"
  echo "Cópia fora do servidor: $REMOTE ($REMOTE_SIZE bytes, cifrada, SHA-256 confirmado no R2; chave ${PUB:0:10}…, impressão $(printf %s "$PUB" | sha256sum | cut -c1-12))"
  r2_rclone delete --use-server-modtime --min-age "${OFFSITE_KEEP_DAYS}d" "r2:$R2_BUCKET/$LABEL/" || echo "AVISO: limpeza de cópias antigas no R2 falhou." >&2
  # Ocupação do bucket das cópias, para o aviso da conta R2 do monitor.sh (STORAGE-ARCHITECTURE.md §6.3).
  BUCKET_BYTES="$(r2_rclone size --json "r2:$R2_BUCKET" </dev/null | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p')"
  if [ -n "$BUCKET_BYTES" ]; then echo "$BUCKET_BYTES" > "$SHARED_DIR/r2_backups_bytes"; else echo "AVISO: tamanho do bucket das cópias por medir." >&2; fi
)

if [ ! -f "$OFFSITE_ENV" ]; then
  echo "AVISO: cópia fora do servidor por configurar (deploy/configure-offsite-backup.sh)." >&2
  [ "$LABEL" = "pre-deploy" ] && exit 0
  exit 3
fi
# Não chamar como `if offsite`: numa condição o bash ignora o set -e dentro da função, e um age ou
# rclone falhado deixaria correr os passos seguintes. Assim o primeiro erro termina o subshell.
set +e
offsite
OFFSITE_RC=$?
set -e
if [ "$OFFSITE_RC" -eq 0 ]; then
  date -u +%Y-%m-%dT%H:%M:%SZ > "$SHARED_DIR/last_offsite_backup"
else
  echo "ERRO: envio para o R2 falhou; a cópia local está em $FILE." >&2
  [ "$LABEL" = "pre-deploy" ] && exit 0
  exit 2
fi
