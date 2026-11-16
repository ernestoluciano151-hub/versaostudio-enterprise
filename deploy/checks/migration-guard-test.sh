#!/usr/bin/env bash
# Testa a detecção de migrações destrutivas (deploy/lib/migration-guard.sh). Corre em qualquer
# máquina, sem base de dados: bash deploy/checks/migration-guard-test.sh
set -uo pipefail
. "$(dirname "$0")/../lib/migration-guard.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
pass=0; fail=0
check() { # nome, sql, esperado (bloqueia|passa)
  printf '%s\n' "$2" > "$T/m.sql"
  if migration_destructive_statements "$T/m.sql" >/dev/null; then got=bloqueia; else got=passa; fi
  if [ "$got" = "$3" ]; then printf 'PASS  %-52s %s\n' "$1" "$got"; pass=$((pass+1)); else printf 'FAIL  %-52s got=%s want=%s\n' "$1" "$got" "$3"; fail=$((fail+1)); fi
}
check 'DROP TABLE'                      'DROP TABLE "Booking";'                                   bloqueia
check 'drop table (minúsculas)'         'drop table booking;'                                     bloqueia
check 'ALTER TABLE … DROP COLUMN'       'ALTER TABLE "Client" DROP COLUMN "email";'               bloqueia
check 'DROP INDEX'                      'DROP INDEX "Lead_email_idx";'                            bloqueia
check 'DROP TYPE'                       'DROP TYPE "Role";'                                       bloqueia
check 'TRUNCATE TABLE'                  'TRUNCATE TABLE "AuditLog";'                              bloqueia
check 'TRUNCATE "X"'                    'TRUNCATE "AuditLog" CASCADE;'                            bloqueia
check 'truncate x;'                     'truncate auditlog;'                                      bloqueia
check 'TRUNCATE dentro de EXECUTE'      "EXECUTE 'TRUNCATE \"Lead\"';"                            bloqueia
check 'DELETE FROM'                     'DELETE FROM "Session" WHERE true;'                       bloqueia
check 'mudança de tipo'                 'ALTER TABLE "Payment" ALTER COLUMN "amountMinor" SET DATA TYPE INTEGER;' bloqueia
check 'CREATE TABLE'                    'CREATE TABLE "X" ("id" TEXT NOT NULL);'                  passa
check 'REVOKE … TRUNCATE ON'            'REVOKE UPDATE, DELETE, TRUNCATE ON "LedgerEntry" FROM versaostudio_app;' passa
check 'REVOKE dinâmico (format %I)'     "EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM versaostudio_app', t);" passa
check 'trigger BEFORE TRUNCATE ON'      "EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT', a, t);" passa
check 'trigger BEFORE UPDATE OR DELETE' 'CREATE TRIGGER t BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION f();' passa
check 'comentário com DROP TABLE'       '-- nunca DROP TABLE aqui'                                passa
check 'ADD CONSTRAINT … CHECK'          'ALTER TABLE "Payment" ADD CONSTRAINT c CHECK ("amountMinor" > 0);' passa
# O resultado não pode depender do pipefail de quem chama (falha encontrada na 1.ª versão).
set +o pipefail
check 'sem pipefail: CREATE TABLE passa'  'CREATE TABLE "X" ("id" TEXT);'  passa
check 'sem pipefail: DROP TABLE bloqueia' 'DROP TABLE "X";'                bloqueia
set -o pipefail
echo "== Resultado: $pass PASS, $fail FAIL"; [ "$fail" -eq 0 ]
