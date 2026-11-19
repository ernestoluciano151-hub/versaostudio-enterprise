# Origem do bucket dos ficheiros para a CSP do Nginx (ADR-019 §3). Usado pelo deploy.sh e pelo
# init-ssl.sh: qualquer «compose up» do Nginx tem de levar a mesma origem, senão o contentor é
# recriado com a CSP sem o R2 e os envios param.
#
#   . deploy/lib/csp.sh
#   R2_FILES_ORIGIN="$(r2_files_origin /opt/versaostudio/shared/app.env)"
#
# Imprime só esquema e anfitrião do R2_FILES_ENDPOINT (nunca o resto do ficheiro). Fora do formato
# esperado, ou sem a variável, imprime vazio: a CSP fecha os envios em vez de abrir a qualquer origem.
r2_files_origin() {
  local origin
  origin="$(sed -n 's|^R2_FILES_ENDPOINT=||p' "$1" 2>/dev/null | head -1 | sed -E 's|^(https://[^/]+).*|\1|')"
  if printf '%s' "$origin" | grep -Eq '^https://[a-z0-9.-]+\.r2\.cloudflarestorage\.com$'; then
    printf '%s' "$origin"
  elif [ -n "$origin" ]; then
    echo "AVISO: R2_FILES_ENDPOINT fora do formato esperado; a CSP fica sem a origem do R2." >&2
  fi
  return 0
}
