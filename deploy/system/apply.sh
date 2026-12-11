#!/usr/bin/env bash
# Configuração do sistema para operar a VPS (docs/operations/capacity.md). Idempotente: pode
# correr em cada deploy ou à mão. Corre como «deploy» (usa sudo só para /etc).
#   1. rotação dos logs próprios (logrotate);
#   2. tecto do journal do sistema (journald);
#   3. tarefas agendadas do utilizador deploy, num bloco gerido (o resto do crontab fica intacto):
#      cópia diária 03:15 UTC, recarga do Nginx 04:00 UTC (certificados), reconciliação do
#      armazenamento 04:30 UTC (ST-4.4), limpeza dos uploads abandonados aos :20 de cada hora
#      (ST-5.2), monitorização a cada 5 min, verificação dos pagamentos por confirmar a cada 5 min
#      (ADR-046; com os pagamentos desligados sai logo).
set -euo pipefail
APP_DIR="${APP_DIR:-/opt/versaostudio/app}"
HERE="$APP_DIR/deploy/system"

sudo install -m 0644 -o root -g root "$HERE/logrotate-versaostudio" /etc/logrotate.d/versaostudio
sudo logrotate --debug /etc/logrotate.d/versaostudio >/dev/null 2>&1 || { echo "logrotate rejeitou a configuração" >&2; exit 1; }

sudo install -d -m 0755 /etc/systemd/journald.conf.d
if ! sudo cmp -s "$HERE/journald-versaostudio.conf" /etc/systemd/journald.conf.d/versaostudio.conf; then
  sudo install -m 0644 -o root -g root "$HERE/journald-versaostudio.conf" /etc/systemd/journald.conf.d/versaostudio.conf
  sudo systemctl restart systemd-journald
fi

mkdir -p /opt/versaostudio/monitoring
BEGIN="# >>> versaostudio (gerido por deploy/system/apply.sh; não editar dentro do bloco)"
END="# <<< versaostudio"
BLOCK="$BEGIN
15 3 * * * $APP_DIR/deploy/backup.sh >> /opt/versaostudio/backups/backup.log 2>&1
0 4 * * * cd $APP_DIR && APP_TAG=\$(cat ../shared/current_tag) docker compose --env-file ../shared/compose.env exec -T nginx nginx -s reload </dev/null
30 4 * * * $APP_DIR/deploy/storage-reconcile.sh >> /opt/versaostudio/monitoring/storage-reconcile.log 2>&1
20 * * * * $APP_DIR/deploy/storage-cleanup.sh >> /opt/versaostudio/monitoring/storage-cleanup.log 2>&1
*/5 * * * * $APP_DIR/deploy/monitor.sh >> /opt/versaostudio/monitoring/monitor.log 2>&1
*/5 * * * * $APP_DIR/deploy/payments-reconcile.sh >> /opt/versaostudio/monitoring/payments-reconcile.log 2>&1
*/5 * * * * $APP_DIR/deploy/conversation-notify.sh >> /opt/versaostudio/monitoring/conversation-notify.log 2>&1
$END"
current="$(crontab -l 2>/dev/null || true)"
# Retira o bloco anterior e as linhas soltas iguais às do bloco (instaladas à mão antes deste script).
rest="$(printf '%s\n' "$current" | awk -v b="$BEGIN" -v e="$END" '$0==b{skip=1;next} $0==e{skip=0;next} !skip' \
  | grep -v -F -x -e "15 3 * * * $APP_DIR/deploy/backup.sh >> /opt/versaostudio/backups/backup.log 2>&1" \
                  -e "0 4 * * * cd $APP_DIR && APP_TAG=\$(cat ../shared/current_tag) docker compose --env-file ../shared/compose.env exec -T nginx nginx -s reload </dev/null" || true)"
printf '%s\n%s\n' "$rest" "$BLOCK" | sed '/./,$!d' | crontab -
echo "Sistema configurado: logrotate, journald (tecto 1 GB) e $(crontab -l | grep -c -v '^#') tarefas agendadas."
