#!/usr/bin/env bash
# A imagem de produção não traz ferramentas de teste nem de build.
# Sustenta a excepção da auditoria (deploy/checks/audit-exceptions.json): o picomatch vulnerável
# só entra pelo vitest/vite/tinyglobby, e esta verificação falha se algum deles chegar à imagem.
# Uso: bash deploy/checks/runtime-image-deps.sh <imagem>
set -euo pipefail

IMAGE="${1:?uso: runtime-image-deps.sh <imagem>}"
FORBIDDEN=(vitest vite tinyglobby fdir picomatch @vitest)

# Procura em todo o sistema de ficheiros da imagem (aplicação e npm global), só como pacote em
# node_modules. Cópias embutidas noutro pacote (next/dist/compiled/…) não são pacotes e o
# `npm audit` não as vê; ficam documentadas em docs/security/dependency-audit.md.
args=()
for name in "${FORBIDDEN[@]}"; do
  [[ ${#args[@]} -gt 0 ]] && args+=(-o)
  args+=(-path "*/node_modules/$name")
done

found="$(docker run --rm --user root --entrypoint find "$IMAGE" / \
  \( -path /proc -o -path /sys -o -path /dev \) -prune -o \
  -type d \( "${args[@]}" \) -print)"

if [[ -n "$found" ]]; then
  echo "::error::A imagem $IMAGE contém pacotes que não podem ir para produção:"
  echo "$found"
  exit 1
fi
echo "OK — $IMAGE sem ${FORBIDDEN[*]}."
