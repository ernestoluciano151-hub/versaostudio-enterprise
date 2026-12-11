#!/usr/bin/env bash
# Monitorização de recursos da VPS (docs/operations/capacity.md). Corre pelo cron a cada 5 min,
# como o utilizador «deploy». Sem serviços externos: escreve uma linha CSV por execução e, quando
# um limite é passado, uma linha em alerts.log (que o deploy/checks/verify.sh lê).
#
#   /opt/versaostudio/monitoring/metrics-AAAA-MM-DD.csv   (90 dias)
#   /opt/versaostudio/monitoring/alerts.log               (logrotate semanal, 12 semanas)
#
# Limites (variáveis de ambiente para afinar): disco ≥ 80 % aviso, ≥ 90 % crítico; RAM disponível
# < 15 %; swap usada > 50 %; carga a 5 min > 2 × CPUs; contentor não saudável ou a reiniciar;
# cópia diária com mais de 26 h, no servidor ou no R2; cópia diária que não chegou ao R2; ocupação
# da conta R2 (ficheiros + cópias) acima do aviso das políticas de armazenamento (8 GB). Fase 8
# (ADR-022): ficheiros por verificar há mais de 30 min; ficheiro BLOCKED, CHECKSUM_MISMATCH ou ERROR
# novo (CRITICO) e ERROR por repetir (AVISO); clamd que não responde ou assinaturas com mais de 3
# dias (uma vez por hora: o teste envia o EICAR ao clamd). Pagamentos (ADR-046): com os pagamentos
# ligados, verificação dos pagamentos por confirmar parada há 20 min ou mais (CRITICO).
set -uo pipefail

BASE="${BASE:-/opt/versaostudio}"
OUT="$BASE/monitoring"
DISK_WARN="${DISK_WARN:-80}"
DISK_CRIT="${DISK_CRIT:-90}"
MEM_MIN_PCT="${MEM_MIN_PCT:-15}"
SWAP_MAX_PCT="${SWAP_MAX_PCT:-50}"
BACKUP_MAX_HOURS="${BACKUP_MAX_HOURS:-26}"

mkdir -p "$OUT"
now="$(date -u +%FT%TZ)"
alerts=()
alert() { alerts+=("$1"); }

# Disco (raiz, onde vivem o Docker, os volumes e as cópias locais)
disk_pct="$(df --output=pcent / | tail -1 | tr -dc 0-9)"
disk_free_gb="$(df -BG --output=avail / | tail -1 | tr -dc 0-9)"
if [ "$disk_pct" -ge "$DISK_CRIT" ]; then alert "CRITICO disco ${disk_pct}% usado (${disk_free_gb} GB livres)"
elif [ "$disk_pct" -ge "$DISK_WARN" ]; then alert "AVISO disco ${disk_pct}% usado (${disk_free_gb} GB livres)"; fi

# Memória e swap
read -r mem_total mem_avail < <(awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} END{print t, a}' /proc/meminfo)
read -r swap_total swap_free < <(awk '/^SwapTotal:/{t=$2} /^SwapFree:/{f=$2} END{print t, f}' /proc/meminfo)
mem_avail_pct=$(( mem_avail * 100 / mem_total ))
swap_used_pct=0
[ "$swap_total" -gt 0 ] && swap_used_pct=$(( (swap_total - swap_free) * 100 / swap_total ))
[ "$mem_avail_pct" -lt "$MEM_MIN_PCT" ] && alert "AVISO RAM disponível ${mem_avail_pct}%"
[ "$swap_used_pct" -gt "$SWAP_MAX_PCT" ] && alert "AVISO swap usada ${swap_used_pct}%"

# Carga (média a 5 min) face ao número de CPUs
cpus="$(nproc)"
load5="$(awk '{print $2}' /proc/loadavg)"
if awk -v l="$load5" -v c="$cpus" 'BEGIN{exit !(l > 2*c)}'; then alert "AVISO carga ${load5} com ${cpus} CPUs"; fi

# Contentores da stack (os que correm sempre; o migrate e os testes de recuperação são efémeros)
ids="$(docker ps -a --filter "label=com.docker.compose.project=versaostudio" -q)"
while read -r name state health; do
  [ -z "$name" ] && continue
  [ "$state" != "running" ] && alert "CRITICO contentor $name em estado $state"
  [ "$health" = "unhealthy" ] && alert "CRITICO contentor $name unhealthy"
done < <(printf '%s\n' "$ids" | xargs -r docker inspect -f '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}}' | sed 's|^/||' | grep -v -e '-migrate-run-' -e '-run-')
mem_by_container="$(docker stats --no-stream --format '{{.Name}}={{.MemUsage}}' 2>/dev/null | sed 's/ \/.*//; s/versaostudio-//' | tr '\n' ';')"

# Reinícios desde a última execução: o Docker reinicia sozinho (restart: unless-stopped) e um
# reinício em ciclo só se vê pela mudança da hora de arranque sem deploy pelo meio.
restart_state="$OUT/.started"
current="$(printf '%s\n' "$ids" | xargs -r docker inspect -f '{{.Name}} {{.State.StartedAt}}' | sed 's|^/||' | sort)"
if [ -f "$restart_state" ] && [ "$(cat "$BASE/shared/current_tag" 2>/dev/null)" = "$(cat "$OUT/.tag" 2>/dev/null)" ]; then
  while read -r name started; do
    prev="$(awk -v n="$name" '$1==n {print $2}' "$restart_state")"
    [ -n "$prev" ] && [ "$prev" != "$started" ] && alert "AVISO contentor $name reiniciou (arranque $started)"
  done <<< "$current"
fi
printf '%s\n' "$current" > "$restart_state"
cat "$BASE/shared/current_tag" > "$OUT/.tag" 2>/dev/null || true

# Idade da última cópia diária
last_backup="$(find "$BASE/backups" -name 'versaostudio-*-daily.dump' -printf '%T@\n' 2>/dev/null | sort -n | tail -1)"
if [ -z "$last_backup" ]; then alert "CRITICO nenhuma cópia diária local"
else
  age_h=$(( ($(date +%s) - ${last_backup%.*}) / 3600 ))
  [ "$age_h" -gt "$BACKUP_MAX_HOURS" ] && alert "CRITICO última cópia diária com ${age_h} h"
fi

# A cópia fora do servidor (R2). Uma falha no envio só se via 26 h depois, pela idade; agora a
# cópia diária que não chegou ao R2 é alerta assim que passa a meia hora do envio (o backup.sh
# corre à mesma hora que esta monitorização e o envio demora segundos).
offsite="$(date -d "$(cat "$BASE/shared/last_offsite_backup" 2>/dev/null || echo 1970-01-01T00:00:00Z)" +%s 2>/dev/null || echo 0)"
if [ -n "$last_backup" ] && [ "${last_backup%.*}" -gt "$offsite" ] && [ $(( $(date +%s) - ${last_backup%.*} )) -gt 1800 ]; then
  alert "CRITICO a cópia diária mais recente não chegou ao R2 (último envio: $(cat "$BASE/shared/last_offsite_backup" 2>/dev/null || echo nunca))"
fi
offsite_h=$(( ($(date +%s) - offsite) / 3600 ))
[ "$offsite_h" -gt "$BACKUP_MAX_HOURS" ] && alert "CRITICO última cópia no R2 com ${offsite_h} h"

# Ocupação da conta R2 (STORAGE-ARCHITECTURE.md §6.3): ficheiros (usado + reservado, dos contadores
# da base) + cópias cifradas (medidas pelo backup.sh). O plano gratuito conta a conta inteira. Avisa
# no limite mais baixo das políticas (8 GB por omissão); não bloqueia uploads (decisão de 17/11).
r2_files_bytes="$(cd "$BASE/app" && APP_TAG="$(cat "$BASE/shared/current_tag" 2>/dev/null)" timeout 20 docker compose --env-file "$BASE/shared/compose.env" \
  exec -T postgres psql -U versaostudio_owner -d versaostudio -Atc \
  "select coalesce(sum(\"usedBytes\" + \"reservedBytes\"), 0) || ' ' || coalesce((select min(\"alertBytes\") from \"StoragePolicy\"), 8000000000) from \"StorageUsage\" where scope = 'ORGANIZATION'" \
  </dev/null 2>/dev/null)"
r2_backup_bytes="$(cat "$BASE/shared/r2_backups_bytes" 2>/dev/null || echo 0)"
read -r r2_files r2_alert <<< "$r2_files_bytes"
if [[ "${r2_files:-}" =~ ^[0-9]+$ && "${r2_alert:-}" =~ ^[0-9]+$ && "$r2_backup_bytes" =~ ^[0-9]+$ ]]; then
  r2_total=$(( r2_files + r2_backup_bytes ))
  [ "$r2_total" -ge "$r2_alert" ] && alert "AVISO armazenamento R2 ≥ $(( r2_alert / 1000000000 )) GB: $(( r2_total / 1000000 )) MB (ficheiros $(( r2_files / 1000000 )) MB + cópias $(( r2_backup_bytes / 1000000 )) MB)"
else
  r2_total=""
fi

# Limpeza horária do armazenamento (uploads abandonados e, desde a fase 7, a eliminação definitiva
# dos ficheiros eliminados há mais de 30 dias). Só quando os ficheiros estão configurados: sem
# R2_FILES_* a tarefa sai com 3 e não escreve a data.
if grep -qE '^R2_FILES_BUCKET=.' "$BASE/shared/app.env" 2>/dev/null; then
  cleanup="$(date -d "$(cat "$BASE/shared/last_storage_cleanup" 2>/dev/null || echo 1970-01-01T00:00:00Z)" +%s 2>/dev/null || echo 0)"
  cleanup_h=$(( ($(date +%s) - cleanup) / 3600 ))
  [ "$cleanup_h" -ge 3 ] && alert "AVISO limpeza do armazenamento sem concluir há ${cleanup_h} h (eliminações definitivas atrasadas)"
fi

# Pagamentos por referência (ADR-046 §3): a tarefa de 5 em 5 minutos consulta o gateway por cada pagamento por
# confirmar. Só com os pagamentos ligados. Parada 20 minutos quer dizer gateway em baixo ou tarefa que não corre:
# um cliente que pagou fica sem confirmação.
if grep -qx 'PAYMENTS_GATEWAY=appypay' "$BASE/shared/app.env" 2>/dev/null; then
  pay_rec="$(date -d "$(cat "$BASE/shared/last_payments_reconcile" 2>/dev/null || echo 1970-01-01T00:00:00Z)" +%s 2>/dev/null || echo 0)"
  pay_min=$(( ($(date +%s) - pay_rec) / 60 ))
  [ "$pay_min" -ge 20 ] && alert "CRITICO pagamentos por confirmar sem verificação há ${pay_min} min (gateway em baixo ou tarefa parada; ver payments-reconcile.log)"
fi

# Avisos por e-mail das conversas (ADR-048 §3.6): a tarefa de 5 em 5 minutos. Parada 20 minutos quer dizer que os
# clientes e o gestor de conta deixam de saber das mensagens por ler.
conv="$(date -d "$(cat "$BASE/shared/last_conversation_notify" 2>/dev/null || echo 1970-01-01T00:00:00Z)" +%s 2>/dev/null || echo 0)"
conv_min=$(( ($(date +%s) - conv) / 60 ))
[ "$conv_min" -ge 20 ] && alert "AVISO avisos das conversas sem correr há ${conv_min} min (ver conversation-notify.log)"

# Verificação dos ficheiros (fase 8). «Novo» é desde a execução anterior (.scan_since).
scan_since="$(cat "$OUT/.scan_since" 2>/dev/null || date -u -d '-5 minutes' +%FT%TZ)"
scan_now="$(date -u +%FT%TZ)"
if [[ "$scan_since" =~ ^[0-9T:Z-]+$ ]]; then
  scan="$(cd "$BASE/app" && APP_TAG="$(cat "$BASE/shared/current_tag" 2>/dev/null)" timeout 20 docker compose --env-file "$BASE/shared/compose.env" \
    exec -T postgres psql -U versaostudio_owner -d versaostudio -At -F ' ' -c \
    "select count(*) filter (where \"scanStatus\" = 'PENDING' and status = 'COMPLETED' and \"deletedAt\" is null and \"completedAt\" < now() - interval '30 minutes'),
            count(*) filter (where \"scanStatus\" = 'BLOCKED' and \"scannedAt\" > '$scan_since'),
            count(*) filter (where \"scanStatus\" = 'CHECKSUM_MISMATCH' and \"scannedAt\" > '$scan_since'),
            count(*) filter (where \"scanStatus\" = 'ERROR' and \"scannedAt\" > '$scan_since'),
            count(*) filter (where \"scanStatus\" = 'ERROR' and \"deletedAt\" is null)
       from \"FileObject\"" </dev/null 2>/dev/null)"
  read -r scan_pending scan_blocked scan_mismatch scan_error scan_error_total <<< "$scan"
  if [[ "${scan_error_total:-}" =~ ^[0-9]+$ ]]; then
    [ "$scan_pending" -gt 0 ] && alert "AVISO ${scan_pending} ficheiro(s) por verificar há mais de 30 min (verificador ou clamd parados?)"
    [ "$scan_blocked" -gt 0 ] && alert "CRITICO ${scan_blocked} ficheiro(s) BLOCKED pelo antivírus (ver a biblioteca e a auditoria)"
    [ "$scan_mismatch" -gt 0 ] && alert "CRITICO ${scan_mismatch} ficheiro(s) com SHA-256 diferente do declarado"
    [ "$scan_error" -gt 0 ] && alert "CRITICO ${scan_error} ficheiro(s) em ERROR na verificação"
    [ "$scan_error_total" -gt 0 ] && [ "$scan_error" = 0 ] && alert "AVISO ${scan_error_total} ficheiro(s) em ERROR por repetir (biblioteca → Repetir a verificação)"
    echo "$scan_now" > "$OUT/.scan_since"
  else
    alert "AVISO monitor: a consulta da verificação dos ficheiros falhou (base indisponível?)"
  fi
fi
# O clamd e a idade das assinaturas, uma vez por hora (o teste envia o EICAR ao clamd).
if [ "$(date -u +%M | sed 's/^0//')" -lt 5 ]; then
  clamd_out="$(cd "$BASE/app" && APP_TAG="$(cat "$BASE/shared/current_tag" 2>/dev/null)" timeout 60 docker compose --env-file "$BASE/shared/compose.env" \
    exec -T file-scanner node dist/ops/clamd-check.mjs </dev/null 2>&1)"
  case $? in
    0) ;;
    1) alert "AVISO antivírus: ${clamd_out#clamd: }" ;;
    *) alert "CRITICO antivírus indisponível: ${clamd_out#clamd: }" ;;
  esac
fi

# Espaço do Docker (para planear limpezas; não gera alertas)
docker_df="$(docker system df --format '{{.Type}}={{.Size}}' 2>/dev/null | tr ' \n' '_;')"

csv="$OUT/metrics-$(date -u +%F).csv"
[ -f "$csv" ] || echo "utc,disk_pct,disk_free_gb,mem_avail_pct,swap_used_pct,load5,cpus,containers_mem,docker_df,alerts,r2_bytes" > "$csv"
printf '%s,%s,%s,%s,%s,%s,%s,"%s","%s",%s,%s\n' "$now" "$disk_pct" "$disk_free_gb" "$mem_avail_pct" "$swap_used_pct" "$load5" "$cpus" \
  "$mem_by_container" "$docker_df" "${#alerts[@]}" "$r2_total" >> "$csv"
for a in "${alerts[@]}"; do echo "$now $a" >> "$OUT/alerts.log"; done
date -u +%s > "$OUT/last_run"

find "$OUT" -name 'metrics-*.csv' -mtime +90 -delete
exit 0
