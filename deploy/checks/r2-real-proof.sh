#!/usr/bin/env bash
# Prova do armazenamento no bucket real do R2 (ST-2.1, ADR-016 §5.1). Corre no servidor, como
# «deploy», depois de um deploy:
#
#   deploy/checks/r2-real-proof.sh
#
# Usa a imagem «migrate» da versão em produção (tem o SDK e o vitest) num contentor descartável,
# com o código deste clone montado só para leitura. A configuração vem de shared/app.env e a chave
# secreta de /etc/versao-studio/secrets/r2_files_secret_access_key; passam para o contentor pelo
# NOME da variável (-e NOME), nunca na linha de comandos; nada é impresso.
# Cria objectos de teste em org/org_r2proof01/files/ e apaga-os no fim. Fase 8: o contentor liga-se
# também à rede interna «scan» para o tests/r2/real-scan.test.ts enviar ao clamd de produção (o EICAR
# incluído; nunca à base). `--configLoader runner`:
# a imagem corre como «node» sem escrita em /app, e o carregador por omissão grava lá um ficheiro.
set -euo pipefail
APP=/opt/versaostudio/app
SHARED=/opt/versaostudio/shared
SECRETS_DIR=/etc/versao-studio/secrets
TAG="$(cat "$SHARED/current_tag")"

set -a
# shellcheck disable=SC1090
source <(grep -E '^R2_FILES_(ENDPOINT|BUCKET|ACCESS_KEY_ID)=' "$SHARED/app.env")
set +a
: "${R2_FILES_ENDPOINT:?R2_FILES_* em falta em shared/app.env}"
R2_FILES_SECRET_ACCESS_KEY="$(cat "$SECRETS_DIR/r2_files_secret_access_key")"
: "${R2_FILES_SECRET_ACCESS_KEY:?chave secreta em falta em $SECRETS_DIR/r2_files_secret_access_key}"
# Só o nome do bucket das cópias, para provar que este token não lhe chega.
R2_BACKUP_BUCKET="$(sed -n 's|^R2_BUCKET=||p' "$SECRETS_DIR/r2_backup.env")"
export R2_FILES_SECRET_ACCESS_KEY R2_BACKUP_BUCKET

CLAMD_HOST=clamav
CLAMD_PORT=3310
export CLAMD_HOST CLAMD_PORT

# docker run só aceita uma rede: criar na edge (saída para o R2), ligar à scan, e só então arrancar.
cid="$(docker create --rm --network versaostudio_edge \
  -e R2_FILES_ENDPOINT -e R2_FILES_BUCKET -e R2_FILES_ACCESS_KEY_ID -e R2_FILES_SECRET_ACCESS_KEY -e R2_BACKUP_BUCKET \
  -e CLAMD_HOST -e CLAMD_PORT \
  -v "$APP/src:/app/src:ro" -v "$APP/tests:/app/tests:ro" -v "$APP/vitest.r2.config.ts:/app/vitest.r2.config.ts:ro" \
  --entrypoint node_modules/.bin/vitest \
  "versaostudio-migrate:$TAG" run --config vitest.r2.config.ts --configLoader runner --reporter=verbose)"
trap 'docker rm -f "$cid" >/dev/null 2>&1 || true' EXIT
docker network connect versaostudio_scan "$cid"
docker start -a "$cid"
