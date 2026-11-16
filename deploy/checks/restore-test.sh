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
# Sem este passo, os privilégios por omissão do servidor novo devolvem UPDATE/DELETE ao papel da
# aplicação nas tabelas só de acrescentar (deploy/postgres/app-privileges.sql explica).
ok "sem o passo de privilégios, o livro-razão ficaria com UPDATE" "$(Q -d versaostudio -c "select has_table_privilege('versaostudio_app', '\"LedgerEntry\"', 'UPDATE')" </dev/null)" "t"
Q -d versaostudio < deploy/postgres/app-privileges.sql; ok "privilégios da aplicação reaplicados" "$?" "0"
# Estrutura E privilégios (sem --no-privileges): o restauro tem de ser igual à produção nos dois.
SRC="$(docker exec versaostudio-postgres-1 pg_dump -U versaostudio_owner -d versaostudio -s --no-owner </dev/null | grep -vE '^--|^$|^\\(un)?restrict' | md5sum | cut -c1-12)"
DST="$(docker exec $R pg_dump -U versaostudio_owner -d versaostudio -s --no-owner </dev/null | grep -vE '^--|^$|^\\(un)?restrict' | md5sum | cut -c1-12)"
ok "esquema e privilégios restaurados = produção" "$DST" "$SRC"
ok "extensões restauradas" "$(Q -d versaostudio -c "select string_agg(extname, ',' order by extname) from pg_extension where extname<>'plpgsql'" </dev/null)" "btree_gist,pg_trgm,pgcrypto,unaccent,uuid-ossp"
ok "produção intacta (nº de objectos)" "$(docker exec versaostudio-postgres-1 psql -U versaostudio_owner -d versaostudio -Atc "select count(*) from pg_class" </dev/null)" "$BEFORE_PROD"

echo "== B) conteúdo: dados sintéticos nas tabelas REAIS, só no contentor isolado"
# A base restaurada em A) é uma cópia; os dados de teste entram nela, nunca na produção.
Q -d versaostudio <<'SQL'
INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ('org-rt', 'Organização de teste', 'org-rt', now());
INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt")
  SELECT 'cli-' || g, 'org-rt', 'Cliente nº ' || g || ' — Luanda, Benguela, Huíla', 'cliente' || g || '@exemplo.ao', now() FROM generate_series(1, 500) g;
INSERT INTO "Resource" (id, "organizationId", type, name) VALUES ('res-1', 'org-rt', 'STUDIO', 'Estúdio Talatona'), ('res-2', 'org-rt', 'STUDIO', 'Estúdio Maianga');
INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, "financialStatus", "balanceMinor", "updatedAt")
  VALUES ('prj-1', 'org-rt', 'cli-1', 'RT-2026-01', 'Projecto de teste', 'AUDIOVISUAL_PRODUCTION', 'PARCIAL', 9223372036854775807, now());
INSERT INTO "Booking" (id, "organizationId", "clientId", reference, "scheduledStart", "scheduledEnd", "totalMinor", "updatedAt")
  SELECT 'bk-' || g, 'org-rt', 'cli-' || (1 + g % 500), 'VD-RT-' || g,
         timestamptz '2026-03-01 08:00+01' + (g / 2) * interval '2 hours', timestamptz '2026-03-01 10:00+01' + (g / 2) * interval '2 hours',
         (g * 104729) % 900000000000, now() FROM generate_series(0, 4999) g;
INSERT INTO "BookingResource" ("organizationId", "bookingId", "resourceId", "periodStart", "periodEnd")
  SELECT 'org-rt', id, CASE WHEN substr(id, 4)::int % 2 = 0 THEN 'res-1' ELSE 'res-2' END, "scheduledStart", "scheduledEnd" FROM "Booking" WHERE "organizationId" = 'org-rt';
INSERT INTO "Payment" (id, "organizationId", provider, method, status, "amountMinor", currency, "capturedAt", "updatedAt")
  SELECT 'pay-' || g, 'org-rt', 'EMIS', 'MULTICAIXA_EXPRESS', 'CAPTURED', (g * 104729) % 900000000000 + 1, (ARRAY['AOA','EUR','USD'])[1 + g % 3],
         timestamptz '2026-01-01 00:00+01' + g * interval '37 minutes', now() FROM generate_series(1, 20000) g;
INSERT INTO "Payment" (id, "organizationId", provider, method, "amountMinor", "updatedAt") VALUES ('pay-max', 'org-rt', 'BANK_TRANSFER', 'BANK_TRANSFER', 9223372036854775807, now());
INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, "amountMinor", currency, "paymentId", description)
  SELECT 'le-' || substr(id, 5), 'org-rt', 'PAYMENT_RECEIVED', 'CREDIT', "amountMinor", currency, id, 'Pagamento Multicaixa Express' FROM "Payment" WHERE "organizationId" = 'org-rt';
INSERT INTO "AuditLog" (id, "organizationId", action, "entityType", "entityId", after)
  SELECT 'al-' || g, 'org-rt', 'booking.confirm', 'Booking', 'bk-' || g, jsonb_build_object('nota', 'Confirmação nº ' || g || ' — Huíla') FROM generate_series(0, 4999) g;
SQL
ok "dados sintéticos nas tabelas reais" "$?" "0"
docker exec $R pg_dump -U versaostudio_owner -d versaostudio -Fc > /tmp/rt-src.dump </dev/null
docker exec -i $R pg_restore --list < /tmp/rt-src.dump > /dev/null; ok "cópia verificada (pg_restore --list)" "$?" "0"
Q -d postgres -c "create database dst" </dev/null
docker exec -i $R pg_restore -U versaostudio_owner -d dst --no-owner --exit-on-error < /tmp/rt-src.dump; ok "pg_restore da cópia com dados" "$?" "0"
Q -d dst < deploy/postgres/app-privileges.sql; ok "privilégios da aplicação reaplicados (dst)" "$?" "0"
for t in Organization Client Resource Project Booking BookingResource Payment LedgerEntry AuditLog; do
  key=id; [ "$t" = BookingResource ] && key='"bookingId"'
  s=$(Q -d versaostudio -c "select count(*) || ':' || md5(string_agg(t::text, '|' order by $key)) from \"$t\" t" </dev/null)
  d=$(Q -d dst -c "select count(*) || ':' || md5(string_agg(t::text, '|' order by $key)) from \"$t\" t" </dev/null)
  ok "$t: linhas e checksum iguais" "${d:0:24}" "${s:0:24}"
done
ok "bigint máximo preservado" "$(Q -d dst -c "select \"amountMinor\" from \"Payment\" where id='pay-max'" </dev/null)" "9223372036854775807"
ok "acentos preservados" "$(Q -d dst -c "select count(*) from \"Client\" where name like '%Huíla%'" </dev/null)" "500"
ok "instante preservado (08:00 Luanda = 07:00 UTC)" "$(Q -d dst -c "select to_char(\"scheduledStart\" at time zone 'UTC', 'HH24:MI') from \"Booking\" where id='bk-0'" </dev/null)" "07:00"
ok "constraint de exclusão restaurada" "$(Q -d dst -c "select count(*) from pg_constraint where contype='x'" </dev/null)" "1"
ok "sobreposição recusada após restauro" "$(Q -d dst -c "insert into \"BookingResource\" (\"organizationId\", \"bookingId\", \"resourceId\", \"periodStart\", \"periodEnd\") values ('org-rt', 'bk-1', 'res-1', '2026-03-01 08:30+01', '2026-03-01 09:00+01')" </dev/null 2>&1 | grep -c 'conflicting key value violates exclusion constraint')" "1"
ok "livro-razão continua só de acrescentar (trigger)" "$(Q -d dst -c "update \"LedgerEntry\" set description = 'x' where id = 'le-1'" </dev/null 2>&1 | grep -c 'só de acrescentar')" "1"
ok "papel da app continua sem UPDATE no livro-razão" "$(Q -d dst -c "select has_table_privilege('versaostudio_app', '\"LedgerEntry\"', 'UPDATE')" </dev/null)" "f"
ok "isolamento restaurado (FK composta recusa outra organização)" "$(Q -d dst -c "insert into \"Organization\" (id, name, slug, \"updatedAt\") values ('org-x', 'x', 'org-x', now())" -c "insert into \"Booking\" (id, \"organizationId\", \"clientId\", reference, \"scheduledStart\", \"scheduledEnd\", \"updatedAt\") values ('bk-x', 'org-x', 'cli-1', 'X', now(), now() + interval '1 hour', now())" </dev/null 2>&1 | grep -c 'violates foreign key constraint "Booking_organizationId_clientId_fkey"')" "1"

echo "== limpeza"
docker rm -f -v $R >/dev/null; rm -f /tmp/rt-src.dump /tmp/rt-backup.log
ok "contentor e volume de teste removidos" "$(docker ps -a --format '{{.Names}}' | grep -c $R)" "0"
echo "== Resultado: $pass PASS, $fail FAIL"
