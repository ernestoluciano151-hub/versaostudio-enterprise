#!/usr/bin/env bash
# Pede um token à AppyPay (Azure AD) para confirmar o identificador de cliente e o segredo da API, sem criar
# nenhuma cobrança (ADR-046 §3). Usado pelo deploy/configure-payments.sh antes de gravar e no «check».
#
#   appypay_token_check <url do token> <resource> <ficheiro com o client id> <ficheiro com o segredo>
#
# Os dois valores chegam em ficheiros (600) e o curl lê-os de lá (--data-urlencode nome@ficheiro): nunca vão na
# linha de comando. A resposta fica num ficheiro temporário, que é apagado; o token nunca é impresso.
# Imprime uma só palavra e devolve:
#   aceite                 0   as credenciais valem
#   recusado:<código>      1   o Azure AD recusou (por exemplo AADSTS7000215: segredo errado)
#   sem-resposta           2   rede, tempo limite ou resposta que não se lê: não se sabe
appypay_token_check() {
  local url="$1" resource="$2" id_file="$3" secret_file="$4" out code verdict
  out="$(mktemp)"
  chmod 600 "$out"
  code="$(curl -sS --max-time 20 -o "$out" -w '%{http_code}' \
    --data-urlencode 'grant_type=client_credentials' \
    --data-urlencode "resource=$resource" \
    --data-urlencode "client_id@$id_file" \
    --data-urlencode "client_secret@$secret_file" \
    "$url" 2>/dev/null || echo 000)"
  verdict="$(python3 - "$out" "$code" <<'PY'
import json, re, sys
path, code = sys.argv[1], sys.argv[2]
try:
    body = json.load(open(path))
except Exception:
    body = None
if code == "200" and isinstance(body, dict) and isinstance(body.get("access_token"), str) and body["access_token"]:
    print("aceite")
elif isinstance(body, dict) and isinstance(body.get("error"), str):
    # Só o código do erro (AADSTS…) ou o nome curto. Nunca a descrição, que traz identificadores.
    found = re.search(r"AADSTS\d{3,10}", str(body.get("error_description", "")))
    print("recusado:" + (found.group(0) if found else re.sub(r"[^a-z_]", "", body["error"])[:40]))
else:
    print("sem-resposta")
PY
)"
  rm -f "$out"
  printf '%s\n' "$verdict"
  case "$verdict" in
    aceite) return 0 ;;
    recusado:*) return 1 ;;
    *) return 2 ;;
  esac
}
