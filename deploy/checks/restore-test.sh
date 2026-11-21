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
# Como a aplicação (papel sem privilégios; no contentor isolado a ligação local não pede senha).
QA() { docker exec -i $R psql -U versaostudio_app -v ON_ERROR_STOP=1 -Atq "$@"; }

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
# Única diferença conhecida (fase 9, 21/11): o Postgres escreve o CHECK FileObject_file_name com os AND
# encaixados na produção e em linha depois do restauro; o significado é o mesmo (provado em C). Só essa
# linha é normalizada; qualquer outra diferença continua a falhar.
FILE_NAME_CHECK='s/CHECK ((((char_length("fileName") >= 1) AND (char_length("fileName") <= 255)) AND/CHECK (((char_length("fileName") >= 1) AND (char_length("fileName") <= 255) AND/'
SRC="$(docker exec versaostudio-postgres-1 pg_dump -U versaostudio_owner -d versaostudio -s --no-owner </dev/null | grep -vE '^--|^$|^\\(un)?restrict' | sed "$FILE_NAME_CHECK" | md5sum | cut -c1-12)"
DST="$(docker exec $R pg_dump -U versaostudio_owner -d versaostudio -s --no-owner </dev/null | grep -vE '^--|^$|^\\(un)?restrict' | md5sum | cut -c1-12)"
ok "esquema e privilégios restaurados = produção" "$DST" "$SRC"
ok "extensões restauradas" "$(Q -d versaostudio -c "select string_agg(extname, ',' order by extname) from pg_extension where extname<>'plpgsql'" </dev/null)" "btree_gist,pg_trgm,pgcrypto,unaccent,uuid-ossp"
ok "produção intacta (nº de objectos)" "$(docker exec versaostudio-postgres-1 psql -U versaostudio_owner -d versaostudio -Atc "select count(*) from pg_class" </dev/null)" "$BEFORE_PROD"

echo "== B) conteúdo: dados sintéticos nas tabelas REAIS, só no contentor isolado"
# A base restaurada em A) é uma cópia; os dados de teste entram nela, nunca na produção.
Q -d versaostudio <<'SQL'
-- Uma transacção: a organização nasce com o seu OWNER (ADR-013 §3); as regras diferidas
-- (OWNER, pagamentos, livro-razão) são verificadas no COMMIT, como na aplicação.
BEGIN;
INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('user-rt', 'Dona de teste', 'dona-rt@exemplo.ao', now());
INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ('org-rt', 'Organização de teste', 'org-rt', now());
INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ('m-rt', 'org-rt', 'user-rt', 'OWNER', now());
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
INSERT INTO "Payment" (id, "organizationId", provider, method, status, "amountMinor", "netMinor", currency, "capturedAt", "updatedAt")
  SELECT 'pay-' || g, 'org-rt', 'EMIS', 'MULTICAIXA_EXPRESS', 'CAPTURED', (g * 104729) % 900000000000 + 1, (g * 104729) % 900000000000 + 1, (ARRAY['AOA','EUR','USD'])[1 + g % 3],
         timestamptz '2026-01-01 00:00+01' + g * interval '37 minutes', now() FROM generate_series(1, 20000) g;
INSERT INTO "Payment" (id, "organizationId", provider, method, "amountMinor", "updatedAt") VALUES ('pay-max', 'org-rt', 'BANK_TRANSFER', 'BANK_TRANSFER', 9223372036854775807, now());
INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, "amountMinor", currency, "paymentId", description)
  SELECT 'le-' || substr(id, 5), 'org-rt', 'PAYMENT_RECEIVED', 'CREDIT', "amountMinor", currency, id, 'Pagamento Multicaixa Express' FROM "Payment" WHERE "organizationId" = 'org-rt';
INSERT INTO "AuditLog" (id, "organizationId", action, "entityType", "entityId", after)
  SELECT 'al-' || g, 'org-rt', 'booking.confirm', 'Booking', 'bk-' || g, jsonb_build_object('nota', 'Confirmação nº ' || g || ' — Huíla') FROM generate_series(0, 4999) g;
-- Fatura emitida coerente (linhas, IVA 14 %, saldo = livro-razão), para provar as regras após o restauro.
INSERT INTO "Invoice" (id, "organizationId", "clientId", "subtotalMinor", "taxMinor", "totalMinor", "updatedAt")
  VALUES ('inv-rt', 'org-rt', 'cli-1', 22500000, 3150000, 25650000, now());
INSERT INTO "InvoiceLine" (id, "organizationId", "invoiceId", description, quantity, "unitAmountMinor", "totalMinor")
  VALUES ('il-rt-1', 'org-rt', 'inv-rt', 'Sessão de estúdio — dia inteiro', 1, 15000000, 15000000),
         ('il-rt-2', 'org-rt', 'inv-rt', 'Horas de edição', 3, 2500000, 7500000);
UPDATE "Invoice" SET status = 'ISSUED', number = 'FT RT2026/000001', "issuedAt" = now(), "dueMinor" = "totalMinor" WHERE id = 'inv-rt';
INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, "amountMinor", "invoiceId", description)
  VALUES ('le-inv-rt', 'org-rt', 'INVOICE_ISSUED', 'DEBIT', 25650000, 'inv-rt', 'Fatura FT RT2026/000001');
COMMIT;
SQL
ok "dados sintéticos nas tabelas reais" "$?" "0"
docker exec $R pg_dump -U versaostudio_owner -d versaostudio -Fc > /tmp/rt-src.dump </dev/null
docker exec -i $R pg_restore --list < /tmp/rt-src.dump > /dev/null; ok "cópia verificada (pg_restore --list)" "$?" "0"
Q -d postgres -c "create database dst" </dev/null
docker exec -i $R pg_restore -U versaostudio_owner -d dst --no-owner --exit-on-error < /tmp/rt-src.dump; ok "pg_restore da cópia com dados" "$?" "0"
Q -d dst < deploy/postgres/app-privileges.sql; ok "privilégios da aplicação reaplicados (dst)" "$?" "0"
for t in Organization Membership Client Resource Project Booking BookingResource Payment LedgerEntry AuditLog Invoice InvoiceLine; do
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
ok "isolamento restaurado (FK composta recusa outra organização)" "$(Q -d dst 2>&1 <<'SQL' | grep -c 'violates foreign key constraint "Booking_organizationId_clientId_fkey"'
BEGIN;
INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('user-x', 'x', 'x@exemplo.ao', now());
INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ('org-x', 'x', 'org-x', now());
INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ('m-x', 'org-x', 'user-x', 'OWNER', now());
INSERT INTO "Booking" (id, "organizationId", "clientId", reference, "scheduledStart", "scheduledEnd", "updatedAt") VALUES ('bk-x', 'org-x', 'cli-1', 'X', now(), now() + interval '1 hour', now());
COMMIT;
SQL
)" "1"
# ADR-013: RLS, regra OWNER e integridade financeira vêm com a cópia
ok "RLS activa e forçada após restauro" "$(Q -d dst -c "select count(*) filter (where relrowsecurity and relforcerowsecurity) from pg_class where relnamespace='public'::regnamespace and relkind='r'" </dev/null)" "$(docker exec versaostudio-postgres-1 psql -U versaostudio_owner -d versaostudio -Atc "select count(*) filter (where relrowsecurity and relforcerowsecurity) from pg_class where relnamespace='public'::regnamespace and relkind='r'" </dev/null)"
ok "políticas restauradas = produção" "$(Q -d dst -c "select count(*) || ':' || md5(string_agg(tablename || policyname || cmd || coalesce(qual,'') || coalesce(with_check,''), '|' order by tablename, policyname)) from pg_policies where schemaname='public'" </dev/null)" "$(docker exec versaostudio-postgres-1 psql -U versaostudio_owner -d versaostudio -Atc "select count(*) || ':' || md5(string_agg(tablename || policyname || cmd || coalesce(qual,'') || coalesce(with_check,''), '|' order by tablename, policyname)) from pg_policies where schemaname='public'" </dev/null)"
ok "app sem contexto não vê dados após restauro" "$(QA -d dst -c 'select count(*) from "Client"' </dev/null)" "0"
ok "app com contexto vê só a sua organização" "$(QA -d dst <<'SQL'
BEGIN;
DO $$ BEGIN PERFORM app_set_tenant('org-rt', 'user-rt'); END $$;
SELECT count(*) || '/' || count(*) FILTER (WHERE "organizationId" = 'org-rt') FROM "Client";
COMMIT;
SQL
)" "500/500"
ok "app não abre o contexto de outra organização" "$(QA -d dst -c "select app_set_tenant('org-rt', 'user-nao-existe')" </dev/null 2>&1 | grep -c 'não tem acesso')" "1"
ok "regra OWNER restaurada (único OWNER não sai)" "$(Q -d dst -c "delete from \"Membership\" where id = 'm-rt'" </dev/null 2>&1 | grep -c 'pelo menos um OWNER activo')" "1"
ok "fatura emitida restaurada continua imutável" "$(Q -d dst -c "update \"Invoice\" set \"totalMinor\" = 1 where id = 'inv-rt'" </dev/null 2>&1 | grep -c 'não se altera')" "1"
ok "saldo da fatura = livro-razão após restauro" "$(Q -d dst -c "select i.\"dueMinor\" = (select sum(case direction when 'DEBIT' then \"amountMinor\" else -\"amountMinor\" end) from \"LedgerEntry\" where \"invoiceId\" = i.id) from \"Invoice\" i where id = 'inv-rt'" </dev/null)" "t"
ok "pagamento sem movimento coerente recusado após restauro" "$(Q -d dst -c "update \"Invoice\" set \"dueMinor\" = 0, \"paidMinor\" = \"totalMinor\", status = 'PAID' where id = 'inv-rt'" </dev/null 2>&1 | grep -c 'livro-razão dá')" "1"

echo "== C) fases 6 a 8: papel do verificador e privilégios por coluna (fase 9, D5)"
# O init cria o papel do verificador sem login, para o pg_restore encontrar os GRANT das funções; o
# login só o dá o deploy/postgres/scanner-login.sh, com o segredo do servidor.
ok "papel do verificador criado pelo init, sem login" "$(Q -d postgres -c "select rolcanlogin from pg_roles where rolname='versaostudio_scanner'" </dev/null)" "f"
# Privilégios por coluna (app-privileges.sql): iguais à produção, para os dois papéis.
COLPRIV="select count(*) || ':' || md5(string_agg(grantee || table_name || column_name || privilege_type, '|' order by grantee, table_name, column_name, privilege_type)) from information_schema.column_privileges where table_schema='public' and grantee in ('versaostudio_app','versaostudio_scanner')"
ok "privilégios por coluna = produção" "$(Q -d dst -c "$COLPRIV" </dev/null)" "$(docker exec versaostudio-postgres-1 psql -U versaostudio_owner -d versaostudio -Atc "$COLPRIV" </dev/null)"
ok "app sem UPDATE em Project.balanceMinor (ST-6.1)" "$(Q -d dst -c "select has_column_privilege('versaostudio_app', '\"Project\"', 'balanceMinor', 'UPDATE')" </dev/null)" "f"
ok "app com UPDATE em Project.name" "$(Q -d dst -c "select has_column_privilege('versaostudio_app', '\"Project\"', 'name', 'UPDATE')" </dev/null)" "t"
ok "app sem UPDATE em FileObject.scanStatus (ADR-022)" "$(Q -d dst -c "select has_column_privilege('versaostudio_app', '\"FileObject\"', 'scanStatus', 'UPDATE')" </dev/null)" "f"
ok "app sem UPDATE em FileObject.uploadedByClient (ADR-024)" "$(Q -d dst -c "select has_column_privilege('versaostudio_app', '\"FileObject\"', 'uploadedByClient', 'UPDATE')" </dev/null)" "f"
ok "app com UPDATE em FileObject.fileName" "$(Q -d dst -c "select has_column_privilege('versaostudio_app', '\"FileObject\"', 'fileName', 'UPDATE')" </dev/null)" "t"
ok "só o verificador executa scanner_claim" "$(Q -d dst -c "select has_function_privilege('versaostudio_scanner', 'scanner_claim()', 'EXECUTE') || ',' || has_function_privilege('versaostudio_app', 'scanner_claim()', 'EXECUTE')" </dev/null)" "true,false"
ok "app executa app_project_balance e app_request_rescan" "$(Q -d dst -c "select has_function_privilege('versaostudio_app', 'app_project_balance(text)', 'EXECUTE') and has_function_privilege('versaostudio_app', 'app_request_rescan(text)', 'EXECUTE')" </dev/null)" "t"
# Um ficheiro sintético (só no contentor isolado): o resultado da verificação não se escreve à mão, e o
# histórico do ficheiro continua só de acrescentar.
Q -d dst <<'SQL' >/dev/null 2>&1
INSERT INTO "FileObject" (id, "organizationId", "projectId", "clientId", bucket, "storageKey", "fileName", "mimeType", kind, "sizeBytes", "uploadedById")
  VALUES ('fo-rt', 'org-rt', 'prj-1', 'cli-1', 'versaostudio-rt', 'org/org-rt/files/fo-rt', 'master.png', 'image/png', 'PHOTO', 10, 'user-rt');
INSERT INTO "FileAccessLog" (id, "organizationId", "fileId", "userId", action) VALUES ('fal-rt', 'org-rt', 'fo-rt', 'user-rt', 'UPLOAD_STARTED');
SQL
ok "ficheiro sintético criado (PENDING)" "$(Q -d dst -c "select \"scanStatus\" from \"FileObject\" where id = 'fo-rt'" </dev/null)" "PENDING"
# A app não escreve a verificação (privilégio por coluna); quem a escreve é o verificador, pelas funções.
ok "app não marca a verificação à mão após restauro" "$(QA -d dst -c "update \"FileObject\" set \"scanStatus\" = 'CLEAN' where id = 'fo-rt'" </dev/null 2>&1 | grep -c 'permission denied')" "1"
# O trigger das transições também volta: fora de PENDING, a verificação não muda (nem para o dono).
# Como nos testes da base: o envio conclui e o verificador marca CLEAN (o CHECK pede COMPLETED e scannedAt).
ok "ficheiro sintético concluído" "$(Q -d dst -c "update \"FileObject\" set status = 'COMPLETED', etag = repeat('a', 32), \"checksumSha256\" = repeat('0', 64), \"completedAt\" = now() where id = 'fo-rt' returning status" </dev/null 2>&1)" "COMPLETED"
ok "ficheiro sintético verificado (CLEAN)" "$(Q -d dst -c "update \"FileObject\" set \"scanStatus\" = 'CLEAN', \"scannedAt\" = now(), \"sha256VerifiedAt\" = now() where id = 'fo-rt' returning \"scanStatus\"" </dev/null 2>&1)" "CLEAN"
ok "verificação feita não volta atrás após restauro (trigger)" "$(Q -d dst -c "update \"FileObject\" set \"scanStatus\" = 'PENDING' where id = 'fo-rt'" </dev/null 2>&1 | grep -c 'recusada')" "1"
ok "nome de ficheiro com / recusado após restauro (CHECK)" "$(Q -d dst -c "update \"FileObject\" set \"fileName\" = 'a/b.png' where id = 'fo-rt'" </dev/null 2>&1 | grep -c 'FileObject_file_name')" "1"
ok "histórico do ficheiro continua só de acrescentar" "$(Q -d dst -c "delete from \"FileAccessLog\" where id = 'fal-rt'" </dev/null 2>&1 | grep -c 'só de acrescentar')" "1"

echo "== limpeza"
docker rm -f -v $R >/dev/null; rm -f /tmp/rt-src.dump /tmp/rt-backup.log
ok "contentor e volume de teste removidos" "$(docker ps -a --format '{{.Names}}' | grep -c $R)" "0"
echo "== Resultado: $pass PASS, $fail FAIL"
