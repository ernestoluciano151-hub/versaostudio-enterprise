# Search Console — passo a passo para o responsável (SP-1.8)

Para que serve: ver se o Google volta a encontrar as páginas depois dos 404 de 16/11 a 23/11, que
pesquisas trazem visitas, e que endereços ainda dão erro. **Gratuito.** A conta é a do responsável:
eu não entro nela, e nada daqui precisa de palavras-passe no chat.

Tempo: cerca de 15 minutos, mais a espera do DNS (minutos a uma hora).

## 1. Verificar o domínio

1. Abrir <https://search.google.com/search-console> com a conta Google da empresa.
2. «Adicionar propriedade» → escolher **«Domínio»** (não «Prefixo do URL») → escrever
   `versaodigitallda.com`. O tipo «Domínio» cobre `http`, `https`, `www` e sem `www` de uma vez.
3. O Google mostra um registo **TXT** que começa por `google-site-verification=`. Copiá-lo.
4. Na Cloudflare: `versaodigitallda.com` → **DNS** → **Records** → **Add record**:
   - Type: `TXT`;
   - Name: `@`;
   - Content: o texto copiado;
   - TTL: Auto.
   Guardar. **Não mexer em nenhum outro registo**, em particular no `A` e no `www`, que apontam para o
   servidor.
5. Voltar ao Search Console e carregar em «Verificar». Se disser que ainda não encontrou, esperar uns
   minutos e tentar de novo.

Se o domínio já estava verificado no tempo do GitHub Pages, este passo já está feito: basta abrir a
propriedade que lá estiver.

## 2. Submeter o sitemap

Menu «Sitemaps» → escrever `sitemap.xml` → «Enviar». O estado deve passar a «Êxito», com 5 páginas
encontradas.

## 3. Pedir a indexação das 5 páginas

Na barra de cima («Inspeccionar qualquer URL»), uma de cada vez:

- `https://versaodigitallda.com/`
- `https://versaodigitallda.com/servicos/fotografia`
- `https://versaodigitallda.com/servicos/videoclipes`
- `https://versaodigitallda.com/servicos/design-branding`
- `https://versaodigitallda.com/servicos/edicao-video`

Em cada uma: «Pedir indexação».

## 4. Exportar os dados (a linha de base que falta)

Menu **«Desempenho»** → «Resultados da pesquisa»:
1. Data: **últimos 3 meses** → «Exportar» → Google Sheets ou CSV.
2. Data: **últimos 16 meses** → exportar outra vez.

Guardar os dois ficheiros fora do repositório (têm dados de pesquisa, não código) e dizer-me onde estão,
ou colar só os totais: cliques, impressões e posição média. Os dias de 16/11 a 23/11 estão contaminados
pelos 404 e pelo `noindex`; fica registado assim.

## 5. O que eu vejo a seguir (4 semanas)

Com o que me disser ou partilhar, todas as semanas:
- «Páginas» → as que não estão indexadas e porquê (404, «Excluída pela etiqueta noindex», redireccionamento);
- os 4 endereços `.html` devem passar a «Página com redireccionamento», o que está certo;
- cliques e impressões contra a linha de base.

O critério de alarme é o do [plano de migração](../audit/site-migration-plan.md) §9: queda de mais de
25 % nas impressões durante 7 dias seguidos, contada a partir da SP-1 em produção.
