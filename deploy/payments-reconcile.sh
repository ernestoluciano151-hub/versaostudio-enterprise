#!/usr/bin/env bash
# Reconciliação dos pagamentos por referência (ADR-046 §3). Corre pelo cron (deploy/system/apply.sh, de 5 em 5
# minutos) como «deploy», num contentor descartável «payments-tools». É a rede de segurança do aviso do gateway:
# consulta na AppyPay cada pagamento por confirmar e só então muda o estado (confirmado, falhado ou expirado).
# Com os pagamentos desligados sai logo, sem arrancar nada. Nunca corre duas vezes ao mesmo tempo.
#
# Alertas e erros de um pagamento ficam como AVISO em monitoring/alerts.log (o alerta em si está na auditoria da
# organização); uma falha da própria tarefa, como CRITICO. Com o gateway em baixo não escreve nada: a data da
# última verificação fica parada e o deploy/monitor.sh avisa passados 20 minutos.
#
#   deploy/payments-reconcile.sh        # à mão: mesma coisa, com a saída no terminal
set -uo pipefail

BASE_DIR=/opt/versaostudio
SHARED_DIR="$BASE_DIR/shared"
ALERTS="$BASE_DIR/monitoring/alerts.log"
grep -qx 'PAYMENTS_GATEWAY=appypay' "$SHARED_DIR/app.env" 2>/dev/null || exit 0
TAG="$(cat "$SHARED_DIR/current_tag" 2>/dev/null)" || { echo "ERRO: sem versão instalada." >&2; exit 2; }
cd "$BASE_DIR/app" || exit 2
mkdir -p "$BASE_DIR/monitoring"

# Uma só de cada vez: se a anterior ainda corre (gateway lento), esta sai sem fazer nada.
exec 9> "$SHARED_DIR/.payments-reconcile.lock"
flock -n 9 || { echo "$(date -u +%FT%TZ) a verificação anterior ainda corre: nada a fazer."; exit 0; }

now() { date -u +%FT%TZ; }
# 4 minutos no máximo, para acabar antes da execução seguinte.
APP_TAG="$TAG" timeout 240 docker compose --env-file "$SHARED_DIR/compose.env" --profile tools run --rm -T payments-tools </dev/null 9>&-
rc=$?
case "$rc" in
  0) now > "$SHARED_DIR/last_payments_reconcile" ;;
  1) now > "$SHARED_DIR/last_payments_reconcile"
     echo "$(now) AVISO pagamentos: alertas ou erros na verificação (ver a auditoria e payments-reconcile.log)" >> "$ALERTS" ;;
  3) echo "$(now) pagamentos desligados: nada a verificar." ;;
  4) echo "$(now) o gateway não respondeu: os pagamentos por confirmar ficam à espera da próxima verificação." ;;
  *) echo "$(now) CRITICO reconciliação dos pagamentos falhou (saída $rc)" >> "$ALERTS" ;;
esac
exit "$rc"
