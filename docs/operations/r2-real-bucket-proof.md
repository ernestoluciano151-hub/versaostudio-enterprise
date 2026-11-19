# Prova do armazenamento no bucket real do R2

ST-2.1 ([storage-r2-tasks.md](../roadmap/storage-r2-tasks.md)), [ADR-016](../adr/ADR-016-armazenamento-r2.md) §5.1.
Repete no bucket `versaostudio-app` o que `tests/db/storage.test.ts` prova num S3 local, mais o que só o
R2 pode provar (CORS do bucket e isolamento do token).

## Quando correr

- Depois de colocar ou rodar as `R2_FILES_*` (environment-variables.md §2.1 e §4.1).
- Depois de mudar o adaptador (`src/infra/storage/`) ou a versão do SDK.
- Depois de mudar o CORS ou o token no Cloudflare.

## Como

No servidor, como `deploy`, depois do deploy da versão a provar:

```bash
cd /opt/versaostudio/app && deploy/checks/r2-real-proof.sh
```

O script usa a imagem `migrate` da versão em produção (tem o SDK e o vitest) num contentor
descartável. As quatro `R2_FILES_*` vão de `shared/app.env` para o contentor pelo nome (`-e NOME`),
nunca na linha de comandos, e nada é impresso. Cria objectos em `org/org_r2proof01/files/` e apaga-os
no fim (o próprio teste confirma que não ficou nada). Custo: algumas dezenas de operações e ~32 MiB (11 da fase 2 e 21 da fase 5),
dentro do escalão gratuito.

## O que prova

| # | Prova |
|---|---|
| 1 | URL de envio no domínio do R2, com `content-length`, `content-md5` e `host` assinados; corpo certo aceite; `HeadObject` confirma tamanho e MD5 |
| 2 | Corpo maior do que o assinado recusado; nada guardado |
| 3 | Outro `Content-MD5`, ou nenhum, recusado |
| 4 | Mesmo tamanho, MD5 assinado, conteúdo diferente → 400 `BadDigest` |
| 5 | URL expirado recusado |
| 6 | Multipart por URLs pré-assinados; parte com MD5 errado recusada; `ListParts`; ETag composto igual ao calculado; segunda conclusão na mesma chave → `already_exists`, objecto intacto |
| 7 | Abortar idempotente |
| 8 | Leitura por intervalo |
| 9 | Download com `Content-Disposition` e `Content-Type` pedidos |
| 10 | CORS: o site (`https://versaodigitallda.com`) faz o preflight com `Content-MD5`, envia e lê o `ETag`; outra origem não recebe autorização |
| 11 | O token dos ficheiros não lê nem escreve no bucket das cópias |
| 12 | Apagar idempotente |
| 13 | Fase 5 (`tests/r2/real-uploads.test.ts`): envio único pelos casos de uso e pelo motor do browser, PUT com `Origin` do site e `Content-MD5`, conclusão com ETag = MD5 e tipo confirmado |
| 14 | Multipart interrompido e retomado: a segunda execução envia só as partes que faltam (ListParts com ETag); ETag composto `-3` |
| 15 | Conteúdo que não corresponde à extensão: recusado (422) e apagado do R2 |
| 16 | Cancelar um multipart: abortado no R2 (ListParts deixa de o conhecer) |

Uma recusa pode chegar como resposta (403/400) ou como ligação fechada antes de o corpo acabar; o
teste aceita as duas e confirma sempre que nada ficou guardado.
