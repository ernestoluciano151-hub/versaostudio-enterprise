#!/usr/bin/env bash
# Teste de recuperação isolado (deploy/README.md §5). Corre como «deploy»: deploy/checks/restore-test.sh
# Contentor Postgres próprio, sem rede, volume descartável, removido no fim.
# A produção só é lida (uma cópia nova com o backup.sh normal); nada é escrito nela.
set -uo pipefail
cd /opt/versaostudio/app
export APP_TAG="$(cat /opt/versaostudio/shared/current_tag)"
pass=0; fail=0
ok() { if [ "$2" = "$3" ]; then printf 'PASS  %-55s %s\n' "$1" "$2"; pass=$((pass+1)); else printf 'FAIL  %-55s got=[%s] want=[%s]\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
R=vs-restore
docker rm -f -v $R >/dev/null 2>&1
# Como num servidor novo: Postgres 16 inicializado com os scripts do repositório (extensões + papel da app).
docker run -d --name $R --network none -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" -e PG_APP_PASSWORD="$(openssl rand -hex 16)" \
  -e POSTGRES_USER=versaostudio_owner -e POSTGRES_DB=versaostudio -v /opt/versaostudio/app/deploy/postgres/init:/docker-entrypoint-initdb.d:ro postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do docker logs $R 2>&1 | grep -q "PostgreSQL init process complete" && break; sleep 1; done
for _ in $(seq 1 30); do docker exec $R pg_isready -U versaostudio_owner >/dev/null 2>&1 && break; sleep 1; done
ok "contentor isolado sem rede" "$(docker inspect -f '{{.HostConfig.NetworkMode}}' $R)" "none"
Q() { docker exec -i $R psql -U versaostudio_owner -v ON_ERROR_STOP=1 -Atq "$@"; }

echo "== A) cópia real de produção"
BEFORE_PROD="$(docker exec versaostudio-postgres-1 psql -U versaostudio_owner -d versaostudio -Atc "select count(*) from pg_class" </dev/null)"
deploy/backup.sh </dev/null > /tmp/rt-backup.log 2>&1; echo "    backup.sh exit=$? (3 = R2 ainda por configurar)"
F=$(ls -t /opt/versaostudio/backups/*-daily.dump | head -1); echo "    ficheiro: $(basename $F)"
ok "papel versaostudio_app criado pelo init" "$(Q -d postgres -c "select count(*) from pg_roles where rolname='versaostudio_app'" </dev/null)" "1"
docker exec -i $R pg_restore -U versaostudio_owner -d versaostudio --no-owner --exit-on-error < "$F"; ok "pg_restore da cópia de produção" "$?" "0"
SRC="$(docker exec versaostudio-postgres-1 pg_dump -U versaostudio_owner -d versaostudio -s --no-owner --no-privileges </dev/null | grep -vE '^--|^$|^\\(un)?restrict' | md5sum | cut -c1-12)"
DST="$(docker exec $R pg_dump -U versaostudio_owner -d versaostudio -s --no-owner --no-privileges </dev/null | grep -vE '^--|^$|^\\(un)?restrict' | md5sum | cut -c1-12)"
ok "esquema restaurado = esquema de produção" "$DST" "$SRC"
ok "extensões restauradas" "$(Q -d versaostudio -c "select string_agg(extname, ',' order by extname) from pg_extension where extname<>'plpgsql'" </dev/null)" "btree_gist,pg_trgm,pgcrypto,unaccent,uuid-ossp"
ok "produção intacta (nº de objectos)" "$(docker exec versaostudio-postgres-1 psql -U versaostudio_owner -d versaostudio -Atc "select count(*) from pg_class" </dev/null)" "$BEFORE_PROD"

echo "== B) conteúdo: dados sintéticos de teste, só no contentor isolado"
Q -d postgres -c "create database src" </dev/null
Q -d src <<'SQL'
create extension btree_gist; create extension pgcrypto;
create table payment (id bigserial primary key, amount_minor bigint not null, currency char(3) not null, paid_at timestamptz not null, note text);
insert into payment (amount_minor, currency, paid_at, note)
  select (g * 104729) % 900000000000 + 1, (array['AOA','EUR','USD'])[1 + g % 3], timestamptz '2026-01-01 00:00+01' + g * interval '37 minutes', 'Pagamento nº ' || g || ' — Luanda, Benguela, Huíla'
  from generate_series(1, 20000) g;
insert into payment (amount_minor, currency, paid_at, note) values (9223372036854775807, 'AOA', now(), 'máximo bigint');
create table booking (id bigserial primary key, room int not null, during tstzrange not null,
  exclude using gist (room with =, during with &&));
insert into booking (room, during) select g % 5, tstzrange(timestamptz '2026-03-01 08:00+01' + (g / 5) * interval '2 hours', timestamptz '2026-03-01 08:00+01' + (g / 5) * interval '2 hours' + interval '2 hours', '[)') from generate_series(0, 999) g;
SQL
docker exec $R pg_dump -U versaostudio_owner -d src -Fc > /tmp/rt-src.dump </dev/null
docker exec -i $R pg_restore --list < /tmp/rt-src.dump > /dev/null; ok "cópia sintética verificada (pg_restore --list)" "$?" "0"
Q -d postgres -c "create database dst" </dev/null
docker exec -i $R pg_restore -U versaostudio_owner -d dst --no-owner --exit-on-error < /tmp/rt-src.dump; ok "pg_restore da cópia sintética" "$?" "0"
for t in payment booking; do
  s=$(Q -d src -c "select count(*) || ':' || md5(string_agg(t::text, '|' order by id)) from $t t" </dev/null)
  d=$(Q -d dst -c "select count(*) || ':' || md5(string_agg(t::text, '|' order by id)) from $t t" </dev/null)
  ok "tabela $t: linhas e checksum iguais" "${d:0:20}" "${s:0:20}"
done
ok "bigint máximo preservado" "$(Q -d dst -c "select amount_minor from payment where note='máximo bigint'" </dev/null)" "9223372036854775807"
ok "acentos preservados" "$(Q -d dst -c "select count(*) from payment where note like '%Huíla%'" </dev/null)" "20000"
ok "tipo timestamptz preservado" "$(Q -d dst -c "select data_type from information_schema.columns where table_name='payment' and column_name='paid_at'" </dev/null)" "timestamp with time zone"
ok "constraint de exclusão restaurada" "$(Q -d dst -c "select count(*) from pg_constraint where contype='x'" </dev/null)" "1"
ok "sobreposição recusada após restauro" "$(Q -d dst -c "insert into booking (room, during) values (0, tstzrange('2026-03-01 08:30+01','2026-03-01 09:00+01'))" </dev/null 2>&1 | grep -c 'conflicting key value violates exclusion constraint')" "1"
END0="$(Q -d dst -c "select max(upper(during)) from booking where room=0" </dev/null)"
ok "reserva encostada aceite (começa no fim da última)" "$(Q -d dst -c "insert into booking (room, during) values (0, tstzrange('$END0', timestamptz '$END0' + interval '2 hours', '[)')) returning 'ok'" </dev/null)" "ok"

echo "== limpeza"
docker rm -f -v $R >/dev/null; rm -f /tmp/rt-src.dump /tmp/rt-backup.log
ok "contentor e volume de teste removidos" "$(docker ps -a --format '{{.Names}}' | grep -c $R)" "0"
echo "== Resultado: $pass PASS, $fail FAIL"
