#!/usr/bin/env bash
# Prova de recuperação a partir do R2 com a chave privada offline (P-7, docs/security/
# secrets-and-owner-bootstrap.md §4.4). Corre NO MAC de administração, a partir do clone:
#
#   deploy/checks/offsite-restore-drill.sh                       # cópia diária mais recente
#   deploy/checks/offsite-restore-drill.sh <ficheiro>.dump.age   # uma cópia concreta
#
#   HOST=deploy@<ip>  AGE_KEY=<ficheiro da chave privada>   (opcionais)
#
# 1. O servidor (que tem as credenciais do R2 e NÃO tem a chave privada) lê do R2 o cifrado e o
#    manifesto e envia-os pelo SSH. Nada é decifrado no servidor.
# 2. No Mac: SHA-256 do cifrado = manifesto; a chave privada corresponde à impressão digital da
#    chave pública do manifesto; decifra; SHA-256 do claro = manifesto.
# 3. Restaura num Postgres 16 descartável, sem rede, inicializado com deploy/postgres/init; reaplica
#    os privilégios da app e confere estrutura, migrações e RLS. Contentor, volume e ficheiros
#    decifrados são apagados no fim, com ou sem erro.
# Só imprime nomes, tamanhos, impressões digitais e contagens: nenhum dado da base.
set -uo pipefail

HOST="${HOST:-deploy@2.31.128.114}"
AGE_KEY="${AGE_KEY:-$HOME/.config/versaostudio/backup-age-key.txt}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
C=vs-offsite-drill
pass=0; fail=0
ok() { if [ "$2" = "$3" ]; then printf 'PASS  %-58s %s\n' "$1" "$2"; pass=$((pass+1)); else printf 'FAIL  %-58s got=[%s] want=[%s]\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
die() { printf 'ERRO: %s\n' "$*" >&2; exit 1; }
sha() { shasum -a 256 "$@" | cut -d' ' -f1; }

command -v age >/dev/null && command -v docker >/dev/null || die "precisa de age e docker no Mac."
[ -f "$AGE_KEY" ] || die "chave privada não encontrada em $AGE_KEY (AGE_KEY=…)."
[ "$(stat -f %Lp "$AGE_KEY" 2>/dev/null || stat -c %a "$AGE_KEY")" = 600 ] || die "$AGE_KEY tem de ter permissões 600."

WORK="$(mktemp -d)"; chmod 700 "$WORK"
cleanup() { docker rm -f -v "$C" >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT
docker rm -f -v "$C" >/dev/null 2>&1

echo "== 1) Do R2, pelo servidor"
# O servidor só lê o R2; a chave privada nunca sai do Mac.
remote() {
  # shellcheck disable=SC2029
  ssh -o BatchMode=yes "$HOST" "cd /opt/versaostudio/app && . deploy/lib/r2.sh && r2_load /etc/versao-studio/secrets/r2_backup.env >/dev/null && $1"
}
NAME="${1:-$(remote 'r2_rclone lsf "r2:$R2_BUCKET/daily/" --include "*.dump.age" | sort | tail -1')}"
[[ "$NAME" =~ ^versaostudio-[0-9]{8}T[0-9]{6}Z-(daily|pre-deploy)\.dump\.age$ ]] || die "nome de cópia inesperado: $NAME"
LABEL="$(sed -E 's/.*Z-(daily|pre-deploy)\.dump\.age/\1/' <<<"$NAME")"
remote "r2_rclone cat \"r2:\$R2_BUCKET/$LABEL/$NAME\"" > "$WORK/c.age" || die "leitura do cifrado falhou."
remote "r2_rclone cat \"r2:\$R2_BUCKET/$LABEL/$NAME.sha256\"" > "$WORK/m" || die "leitura do manifesto falhou (cópias anteriores ao manifesto: usar uma mais recente)."
m() { sed -n "s|^$1=||p" "$WORK/m"; }
echo "    cópia: $LABEL/$NAME ($(wc -c < "$WORK/c.age" | tr -d ' ') bytes)"
ok "manifesto no formato esperado"                  "$(m format)" "versaostudio-backup-manifest/1"
ok "manifesto refere esta cópia"                    "$(m file)" "$NAME"

echo "== 2) Integridade e chave"
ok "SHA-256 do cifrado = manifesto"                 "$(sha "$WORK/c.age")" "$(m cipher_sha256)"
ok "tamanho do cifrado = manifesto"                 "$(wc -c < "$WORK/c.age" | tr -d ' ')" "$(m cipher_bytes)"
PUB="$(age-keygen -y "$AGE_KEY" 2>/dev/null | tr -d '[:space:]')"
ok "a chave privada é a da impressão do manifesto"  "$(printf %s "$PUB" | shasum -a 256 | cut -c1-12)" "$(m recipient_fp)"
age -d -i "$AGE_KEY" -o "$WORK/p.dump" "$WORK/c.age" 2>/dev/null; ok "age decifra com a chave offline" "$?" "0"
ok "SHA-256 do claro = manifesto"                   "$(sha "$WORK/p.dump" 2>/dev/null)" "$(m plain_sha256)"

echo "== 3) Restauro isolado"
docker run -d --name "$C" --network none -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" -e PG_APP_PASSWORD="$(openssl rand -hex 16)" \
  -e POSTGRES_USER=versaostudio_owner -e POSTGRES_DB=versaostudio -v "$ROOT/deploy/postgres/init:/docker-entrypoint-initdb.d:ro" postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do docker logs "$C" 2>&1 | grep -q "PostgreSQL init process complete" && break; sleep 1; done
for _ in $(seq 1 30); do docker exec "$C" pg_isready -U versaostudio_owner >/dev/null 2>&1 && break; sleep 1; done
ok "contentor sem rede"                              "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$C")" "none"
Q() { docker exec -i "$C" psql -U versaostudio_owner -d versaostudio -v ON_ERROR_STOP=1 -Atq "$@"; }
docker exec -i "$C" pg_restore -U versaostudio_owner -d versaostudio --no-owner --exit-on-error < "$WORK/p.dump"; ok "pg_restore" "$?" "0"
Q < "$ROOT/deploy/postgres/app-privileges.sql"; ok "privilégios da aplicação reaplicados" "$?" "0"
ok "migrações: nenhuma falhada"                      "$(Q -c "select count(*) from _prisma_migrations where finished_at is null or rolled_back_at is not null" </dev/null)" "0"
echo "    migrações aplicadas: $(Q -c 'select count(*) from _prisma_migrations' </dev/null)"
ok "RLS forçada em todas as tabelas com organização" "$(Q -c "select count(*) filter (where not (c.relrowsecurity and c.relforcerowsecurity)) from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and exists (select 1 from information_schema.columns col where col.table_schema='public' and col.table_name=c.relname and col.column_name='organizationId')" </dev/null)" "0"
ok "papel da app sem BYPASSRLS"                      "$(Q -c "select rolbypassrls from pg_roles where rolname='versaostudio_app'" </dev/null)" "f"
echo "    linhas: $(Q -c "select 'organizações ' || (select count(*) from \"Organization\") || ', utilizadores ' || (select count(*) from \"User\") || ', clientes ' || (select count(*) from \"Client\")" </dev/null)"

echo "== Resultado: $pass PASS, $fail FAIL (contentor e ficheiros decifrados apagados)"
[ "$fail" = 0 ]
