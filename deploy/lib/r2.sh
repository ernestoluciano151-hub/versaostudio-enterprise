# shellcheck shell=bash
# Acesso ao Cloudflare R2, partilhado por deploy/backup.sh e deploy/configure-offsite-backup.sh.
#
# rclone pela imagem oficial, com versão fixa. O rclone 1.60 do Ubuntu envia os dados para o R2 mas
# termina com erro (501 NotImplemented num pedido posterior que o R2 não implementa): um envio
# bem-sucedido parecia falhado e vice-versa. Visto na VPS em 2026-11-16; o 1.69.1 não tem o problema.
R2_RCLONE_IMAGE="rclone/rclone:1.69.1"

# Lê o ficheiro de credenciais e prepara a configuração do rclone (só variáveis de ambiente).
r2_load() {
  set -a
  # shellcheck disable=SC1090
  . "$1"
  set +a
  : "${R2_ACCOUNT_ID:?}" "${R2_BUCKET:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}"
  export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true \
         RCLONE_CONFIG_R2_ENDPOINT="${R2_ENDPOINT:-https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com}" \
         RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
         RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
}

# rclone num contentor descartável, como o utilizador actual. As credenciais passam pelo NOME da
# variável (-e NOME), nunca pelo valor: não aparecem na lista de processos. R2_MOUNT (opcional)
# é uma pasta do anfitrião montada no mesmo caminho, só de leitura.
r2_rclone() {
  local mount=()
  [ -n "${R2_MOUNT:-}" ] && mount=(-v "$R2_MOUNT:$R2_MOUNT:ro")
  docker run --rm -i --user "$(id -u):$(id -g)" -e HOME=/tmp "${mount[@]}" \
    -e RCLONE_CONFIG_R2_TYPE -e RCLONE_CONFIG_R2_PROVIDER -e RCLONE_CONFIG_R2_NO_CHECK_BUCKET \
    -e RCLONE_CONFIG_R2_ENDPOINT -e RCLONE_CONFIG_R2_ACCESS_KEY_ID -e RCLONE_CONFIG_R2_SECRET_ACCESS_KEY \
    -e RCLONE_RETRIES -e RCLONE_LOW_LEVEL_RETRIES \
    "$R2_RCLONE_IMAGE" --config /dev/null "$@"
}
