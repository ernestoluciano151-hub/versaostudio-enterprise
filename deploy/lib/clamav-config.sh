# shellcheck shell=bash
# Configuração do ClamAV em uso (falha de 20/11, QUALITY-ASSURANCE.md).
#
# O clamd.conf e o freshclam.conf entram no contentor por bind mount de FICHEIRO. O git checkout
# substitui o ficheiro (inode novo) e o contentor continua a ver o antigo; e o clamd só lê a
# configuração ao arrancar. O `compose up -d clamav` não recria o contentor por isso: a 20/11 a
# produção ficou com o clamd.conf de antes do ADR-023 (MaxScanSize 4000M) depois de dois deploys.
#
# clamav_config_stale <dir do clone> <contentor>: escreve o nome do primeiro ficheiro desactualizado e
# sai com 0 quando o contentor tem de ser recriado: o conteúdo que o contentor vê é diferente do clone,
# ou o ficheiro do clone mudou depois de o contentor arrancar. Sai com 1 quando está em dia ou quando o
# contentor não existe (o `compose up` cria-o com a configuração actual).
#
# Lido pelo deploy/deploy.sh antes do git checkout, como as outras bibliotecas. Testado em
# tests/tooling/clamav-config.test.ts; o verify.sh prova o resultado (clamd-check.mjs --limits).

CLAMAV_CONFIG_FILES="clamd.conf freshclam.conf"

clamav_config_stale() {
  local dir="$1" container="$2" started started_s f inside outside changed_s
  started="$(docker inspect -f '{{.State.StartedAt}}' "$container" 2>/dev/null)" || return 1
  started_s="$(date -d "$started" +%s)" || return 0
  for f in $CLAMAV_CONFIG_FILES; do
    outside="$(sha256sum "$dir/deploy/clamav/$f" | cut -d' ' -f1)" || outside="sem-ficheiro-no-clone"
    inside="$(docker exec "$container" sha256sum "/etc/clamav/$f" 2>/dev/null | cut -d' ' -f1)" || inside=""
    changed_s="$(date -r "$dir/deploy/clamav/$f" +%s)"
    if [ "$inside" != "$outside" ] || [ "$changed_s" -gt "$started_s" ]; then
      printf '%s\n' "$f"
      return 0
    fi
  done
  return 1
}
