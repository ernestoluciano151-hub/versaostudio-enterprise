# shellcheck shell=bash
# Rollback para uma versão anterior a uma migração que protege uma regra de segurança (ADR-025 §2.4).
#
# As migrações só avançam: num rollback a base fica com as regras, mas a aplicação anterior não as
# aplica (ex.: antes da 008 descarrega um ficheiro «não analisado» de um cliente sem a libertação de um
# OWNER). O deploy.sh compara as migrações APLICADAS com as do código a instalar, antes de construir;
# se uma migração protegida se perde, avisa que regras deixam de valer e pede confirmação:
#   - num terminal: escrever o nome da migração protegida mais antiga que se perde;
#   - sem terminal (ssh … </dev/null): CONFIRMAR_ROLLBACK=<essa migração> no ambiente.
# Sem confirmação, o deploy.sh volta o clone à versão em funcionamento e pára (nada mudou).
#
# Lido pelo deploy/deploy.sh ANTES do git checkout (o código anterior não tem este ficheiro).
# Testado em tests/tooling/rollback-guard.test.ts.

# Migração protegida e a regra que se perde sem ela (separadas por «|»).
ROLLBACK_PROTECTED_MIGRATIONS="20261122090000_nao_analisado_origem|ADR-024: um ficheiro «não analisado» enviado por um cliente volta a descarregar-se sem a libertação de um OWNER
20261123090000_partilha_nao_analisado|ADR-025: um ficheiro «não analisado» da equipa volta a chegar ao cliente sem a confirmação de quem o partilha"

# rollback_lost_rules <dir do código>, com as migrações aplicadas no stdin (uma por linha). Escreve
# «migração|regra» por cada migração protegida aplicada que o código não conhece (nada se nenhuma).
rollback_lost_rules() {
  local code="$1" applied line m
  applied="$(grep -E '^[0-9]{14}_' || true)"
  [ -n "$applied" ] || return 0
  while IFS= read -r line; do
    m="${line%%|*}"
    if printf '%s\n' "$applied" | grep -qxF "$m" && [ ! -f "$code/prisma/migrations/$m/migration.sql" ]; then
      printf '%s\n' "$line"
    fi
  done <<< "$ROLLBACK_PROTECTED_MIGRATIONS"
}

# rollback_confirm <linhas de rollback_lost_rules>: mostra as regras perdidas e pede confirmação.
# 0 = confirmado; 1 = não. O terminal é ROLLBACK_TTY (por omissão /dev/tty; os testes trocam-no).
rollback_confirm() {
  local lost="$1" expected answer tty="${ROLLBACK_TTY:-/dev/tty}"
  expected="$(printf '%s\n' "$lost" | cut -d'|' -f1 | LC_ALL=C sort | head -n 1)"
  printf '\033[1;31mAVISO: esta versão é anterior a migrações que protegem regras de segurança. Com ela, deixa de valer:\033[0m\n' >&2
  printf '%s\n' "$lost" | while IFS='|' read -r m rule; do printf '  - %s (migração %s)\n' "$rule" "$m" >&2; done
  printf 'A base mantém as migrações; só a aplicação as deixa de aplicar até ao próximo deploy de uma versão actual.\n' >&2
  if [ -n "${CONFIRMAR_ROLLBACK:-}" ]; then
    [ "$CONFIRMAR_ROLLBACK" = "$expected" ] && { echo "Rollback confirmado por CONFIRMAR_ROLLBACK." >&2; return 0; }
    echo "CONFIRMAR_ROLLBACK não é $expected." >&2
    return 1
  fi
  if { : < "$tty"; } 2>/dev/null; then
    printf 'Para confirmar, escreva %s: ' "$expected" >&2
    IFS= read -r answer < "$tty" || answer=""
    [ "$answer" = "$expected" ] && { echo "Rollback confirmado." >&2; return 0; }
    echo "Não confirmado." >&2
    return 1
  fi
  echo "Sem terminal para confirmar: repetir com CONFIRMAR_ROLLBACK=$expected." >&2
  return 1
}
