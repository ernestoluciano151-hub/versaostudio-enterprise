# shellcheck shell=bash
# Detecção de migrações destrutivas, usada pelo deploy/deploy.sh e testada em
# deploy/checks/migration-guard-test.sh.
#
# Procura instruções que apagam ou reescrevem dados: DROP TABLE/COLUMN/SCHEMA/TYPE/INDEX,
# TRUNCATE de uma tabela, DELETE FROM e mudança de tipo de coluna. Ignora comentários (--) e as
# menções que não apagam nada: «REVOKE … TRUNCATE ON» e «BEFORE TRUNCATE ON» (protecção das
# tabelas só de acrescentar). Na dúvida prefere parar: um falso positivo pede só autorização.
MIGRATION_DESTRUCTIVE_RE='DROP[[:space:]]+(TABLE|COLUMN|SCHEMA|TYPE|INDEX)|TRUNCATE[[:space:]]+(TABLE[[:space:]]|ONLY[[:space:]]|"|[a-z_][a-z0-9_.]*[[:space:]]*(;|,|$|RESTART|CONTINUE|CASCADE|RESTRICT))|DELETE[[:space:]]+FROM|ALTER[[:space:]]+COLUMN[^;]*TYPE'

# Escreve «ficheiro:linha:instrução» por cada ocorrência. Sai com 0 se encontrou alguma.
migration_destructive_statements() {
  # Sem depender do pipefail de quem chama: o resultado é o do grep (último comando do $(...)).
  local f hits found=1
  for f in "$@"; do
    if hits="$(sed 's/--.*$//' "$f" | grep -Ein "$MIGRATION_DESTRUCTIVE_RE")"; then
      printf '%s\n' "$hits" | sed "s|^|$f:|"
      found=0
    fi
  done
  return "$found"
}
