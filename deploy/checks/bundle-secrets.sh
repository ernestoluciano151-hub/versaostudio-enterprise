#!/usr/bin/env bash
# ST-2.2: o código enviado ao browser (.next/static) não pode conter credenciais nem o cliente S3.
# Procura os nomes das variáveis do servidor, o SDK da AWS, o domínio do R2 e, se BUNDLE_CANARY
# estiver definido, o valor-canário que o build recebeu nas variáveis secretas (o CI constrói com
# R2_FILES_SECRET_ACCESS_KEY=<canário> e confirma que o valor não aparece).
#
# Uso: bash deploy/checks/bundle-secrets.sh [pasta .next]
set -euo pipefail

NEXT_DIR="${1:-.next}"
STATIC="$NEXT_DIR/static"
[ -d "$STATIC" ] || { echo "ERRO: $STATIC não existe; correr npm run build primeiro." >&2; exit 2; }

patterns=(
  R2_FILES_ENDPOINT R2_FILES_BUCKET R2_FILES_ACCESS_KEY_ID R2_FILES_SECRET_ACCESS_KEY
  BETTER_AUTH_SECRET DATABASE_URL REDIS_URL MIGRATION_DATABASE_URL
  r2.cloudflarestorage.com @aws-sdk X-Amz-Credential S3ServiceException
)
[ -n "${BUNDLE_CANARY:-}" ] && patterns+=("$BUNDLE_CANARY")

fail=0
for p in "${patterns[@]}"; do
  if grep -rqF -- "$p" "$STATIC"; then
    # Não imprime o valor do canário: só diz que apareceu.
    if [ "$p" = "${BUNDLE_CANARY:-}" ]; then echo "FALHA: o valor-canário aparece em $STATIC"; else echo "FALHA: «$p» aparece em $STATIC"; fi
    fail=1
  fi
done
[ "$fail" = 0 ] && echo "OK — $STATIC sem credenciais, sem nomes de variáveis do servidor e sem o SDK S3 (${#patterns[@]} padrões)."
exit "$fail"
