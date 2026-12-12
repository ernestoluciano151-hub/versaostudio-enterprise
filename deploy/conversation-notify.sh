#!/usr/bin/env bash
# Avisos por e-mail das conversas com o cliente (ADR-048 §3.6, D3 e D4). Corre pelo cron (deploy/system/apply.sh, de
# 5 em 5 minutos) como «deploy», num contentor descartável «conversation-tools». Ao cliente, quando uma resposta da
# equipa fica 15 minutos por ler; à equipa, quando uma mensagem do cliente fica 30 minutos por ler. No máximo um
# e-mail por conversa, por pessoa, por hora (gravado na base). O e-mail não leva o texto. Nunca corre duas vezes ao
# mesmo tempo.
#
# Falhas de envio ficam como AVISO em monitoring/alerts.log e tentam-se de novo na execução seguinte; uma falha da
# própria tarefa, como CRITICO. A data da última execução boa fica em shared/last_conversation_notify; o
# deploy/monitor.sh avisa se tiver mais de 20 minutos.
#
#   deploy/conversation-notify.sh        # à mão: mesma coisa, com a saída no terminal
set -uo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
ALERTS="$BASE_DIR/monitoring/alerts.log"
TAG="$(cat "$SHARED_DIR/current_tag" 2>/dev/null)" || { echo "ERRO: sem versão instalada." >&2; exit 2; }
cd "$BASE_DIR/app" || exit 2
mkdir -p "$BASE_DIR/monitoring"

# Uma só de cada vez: se a anterior ainda corre (Resend lento), esta sai sem fazer nada.
exec 9> "$SHARED_DIR/.conversation-notify.lock"
flock -n 9 || { echo "$(date -u +%FT%TZ) os avisos anteriores ainda correm: nada a fazer."; exit 0; }

now() { date -u +%FT%TZ; }
# 4 minutos no máximo, para acabar antes da execução seguinte.
APP_TAG="$TAG" timeout 240 docker compose --env-file "$SHARED_DIR/compose.env" --profile tools run --rm -T conversation-tools </dev/null 9>&-
rc=$?
case "$rc" in
  0) now > "$SHARED_DIR/last_conversation_notify" ;;
  1) now > "$SHARED_DIR/last_conversation_notify"
     echo "$(now) AVISO conversas: e-mails de aviso falhados ou recusados (ver conversation-notify.log)" >> "$ALERTS" ;;
  *) echo "$(now) CRITICO avisos das conversas falharam (saída $rc)" >> "$ALERTS" ;;
esac
exit "$rc"
