# shellcheck shell=bash
# Scripts da base que acompanham as migrações (deploy/postgres/app-privileges.sql e
# scanner-login.sh), escolhidos pelas migrações APLICADAS e não pelo código que se está a instalar.
#
# Porquê (ajuste à fase 8, 20/11): as migrações só avançam. Um rollback pelo deploy.sh instala o código
# anterior, mas a base fica com o esquema novo. Correr o app-privileges.sql do código anterior devolvia
# à app privilégios que a migração nova lhe tirou (fase 8: UPDATE nas colunas da verificação), e o
# scanner-login.sh nem existe antes da fase 8. Por isso:
#   - deploy normal (o código conhece todas as migrações aplicadas): usa os scripts do código e guarda
#     uma cópia em shared/db-scripts, marcada com a última migração aplicada;
#   - rollback (a base tem migrações que o código não conhece): usa essa cópia, que é a da versão que
#     aplicou a última migração. Sem cópia certa, pára antes de tocar na app.
#
# Usado pelo deploy/deploy.sh, que lê este ficheiro ANTES do git checkout (o código anterior não o tem).
# Testado em tests/db/rollback-privileges.test.ts.

DB_SCRIPTS_FILES="app-privileges.sql scanner-login.sh"

# Última migração de uma lista (uma por linha; os nomes começam pela data, ordenam-se como texto).
db_scripts_latest() { grep -E '^[0-9]{14}_' | LC_ALL=C sort | tail -n 1; }

# db_scripts_dir <dir do código> <dir guardado>, com as migrações aplicadas no stdin (uma por linha).
# Escreve no stdout a pasta com os scripts a usar; 1 com o motivo no stderr se não houver.
db_scripts_dir() {
  local code="$1" saved="$2" applied latest missing f
  applied="$(grep -E '^[0-9]{14}_' || true)"
  [ -n "$applied" ] || { echo "nenhuma migração aplicada na base" >&2; return 1; }
  latest="$(printf '%s\n' "$applied" | db_scripts_latest)"
  missing=""
  while IFS= read -r m; do
    [ -f "$code/prisma/migrations/$m/migration.sql" ] || missing="$missing $m"
  done <<< "$applied"
  if [ -z "$missing" ]; then
    echo "$code/deploy/postgres"
    return 0
  fi
  # Rollback: o código não conhece$missing.
  if [ "$(cat "$saved/migration" 2>/dev/null || true)" != "$latest" ]; then
    echo "a base tem migrações que esta versão não conhece ($missing ) e não há em $saved a cópia dos scripts da base da migração $latest" >&2
    return 1
  fi
  for f in $DB_SCRIPTS_FILES; do
    [ -f "$saved/$f" ] || { echo "falta $saved/$f" >&2; return 1; }
  done
  echo "$saved"
}

# db_scripts_save <dir com os scripts> <dir guardado> <última migração aplicada>: guarda a cópia de
# forma atómica (pasta temporária ao lado e mv), só quando os scripts vêm do código.
db_scripts_save() {
  local from="$1" saved="$2" latest="$3" tmp f
  [ "$from" != "$saved" ] || return 0
  tmp="$(mktemp -d "$saved.tmp.XXXXXX")"
  for f in $DB_SCRIPTS_FILES; do
    [ -f "$from/$f" ] || { rm -rf "$tmp"; echo "falta $from/$f" >&2; return 1; }
    cp -p "$from/$f" "$tmp/$f"
  done
  printf '%s\n' "$latest" > "$tmp/migration"
  rm -rf "$saved.old"
  [ ! -e "$saved" ] || mv "$saved" "$saved.old"
  mv "$tmp" "$saved"
  rm -rf "$saved.old"
}
