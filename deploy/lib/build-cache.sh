# Tamanho da cache de build do Docker, para o deploy/checks/verify.sh (P-25, 05/12).
#
# Lê do stdin as linhas de `docker system df --format '{{.Type}}|{{.Reclaimable}}'` e escreve «sim» se a cache
# própria (a linha «Build Cache») tiver até 5 GB, «nao» se tiver mais, e «sem-dados» se a linha faltar ou não se
# perceber. O Docker escreve os tamanhos em unidades decimais (kB, MB, GB, TB de 1000), às vezes com a percentagem
# entre parênteses («3.028GB (58%)»): os dois casos são aceites.
#
# Porquê só a própria: a cache partilhada com as imagens guardadas são as camadas dessas imagens, que o deploy já
# limita a 5 por repositório. A 05/12 havia 2,116 GB partilhados e 3,028 GB próprios; o `docker builder prune
# --max-used-space 3GB` do deploy.sh só conta os próprios, e o verify.sh, ao contar o total, falhava sem cache a
# mais.
build_cache_within_5gb() {
  awk -F'|' '
    $1 == "Build Cache" {
      s = $2; sub(/ *\(.*$/, "", s); gsub(/ /, "", s)
      if (match(s, /^[0-9]+(\.[0-9]+)?/) == 0) { exit }
      n = substr(s, 1, RLENGTH) + 0; u = substr(s, RLENGTH + 1)
      if (u == "B") m = 1; else if (u == "kB" || u == "KB") m = 1e3; else if (u == "MB") m = 1e6
      else if (u == "GB") m = 1e9; else if (u == "TB") m = 1e12; else exit
      found = 1; bytes = n * m
    }
    END { if (!found) print "sem-dados"; else print (bytes <= 5e9 ? "sim" : "nao") }
  '
}
