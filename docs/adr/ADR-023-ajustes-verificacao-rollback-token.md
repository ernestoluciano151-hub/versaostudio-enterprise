# ADR-023 — Ajustes à verificação dos ficheiros: «não analisado» nos arquivos, token só de leitura e rollback dos scripts da base

**Data:** 2026-11-20 · **Estado:** aceite (pedidos pelo responsável ao aprovar a fase 8, 20/11:
«Fase aprovada. Antes de fechar, três ajustes»)
**Substitui:** [ADR-022](ADR-022-verificacao-de-ficheiros-clamav.md) §2.4 (`MaxScanSize` e o que
os limites de tamanho dão), §2.5 (o token do R2 do verificador) e as linhas 1 e 3 do §3 (riscos
aceites que deixam de o ser).
**Complementa:** [ADR-011](ADR-011-hetzner-reconstrucao.md) (as migrações só avançam; rollback pelo
`deploy.sh`), ADR-018 (segredos em ficheiros).
**Testes e evidência:** [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md), «Ajustes à fase 8».
**Nota (20/11, sem mudar a decisão):** o §2.3 (`MaxScanSize` = `MaxFileSize`) só passou a valer no clamd
de produção com o deploy da correcção da falha 18: até lá o contentor corria com o `clamd.conf` anterior
(bind mount de ficheiro). O `deploy.sh` passa a recriar o ClamAV quando a configuração muda, e o
`verify.sh` prova os limites do clamd em uso ([QA](../QUALITY-ASSURANCE.md), «falha 18»).
**Nota (21/11, sem mudar a decisão):** o §2.3 também não valia para os arquivos que o clamd não abre por inteiro
(ZIP64, ZIP cifrado; falha 19). O [ADR-026](ADR-026-arquivos-que-o-antivirus-nao-abre.md) completa-o: esses
arquivos ficam `NOT_SCANNED`, nunca `CLEAN`.

---

## 1. Contexto

Ao aprovar a fase 8, o responsável pediu três ajustes antes de a fechar:

1. **Rollback:** voltar a uma versão anterior pelo `deploy.sh` corria o `app-privileges.sql` dessa
   versão, que devolvia à app o `UPDATE` nas colunas da verificação (a migração 007 tirou-o). Para
   uma versão anterior à fase 8, o deploy parava ainda no `scanner-login.sh` (não existe) e no
   `compose up clamav` (o serviço não existe).
2. **Token do verificador:** o verificador lia o R2 com o token da aplicação, que escreve.
3. **Ficheiros não analisados:** um arquivo com um ficheiro interno acima de 2000 MiB, e os ficheiros
   da equipa acima de 2 GB, têm de aparecer como «não analisado» na interface e no registo, nunca como
   limpos.

**O que se descobriu no ponto 3 (provado a 20/11 com a imagem de produção, `clamscan` com os limites
dos testes e uma assinatura do corpo do EICAR):**

| Arquivo | `MaxFileSize` < `MaxScanSize` (o `clamd.conf` aprovado) | `MaxFileSize` = `MaxScanSize` |
|---|---|---|
| ZIP com um ficheiro interno abaixo do `MaxScanSize` e acima do `MaxFileSize`, EICAR no fim | **`OK`** (o ficheiro é cortado sem alerta; o EICAR passa) | `Eicar FOUND` |
| ZIP com um ficheiro interno limpo acima dos dois | `OK` | `Heuristics.Limits.Exceeded.MaxScanSize` |
| ZIP dentro de ZIP, com o ficheiro grande no de dentro | `OK` | `…MaxScanSize` |
| gzip / tar.gz com conteúdo acima do `MaxFileSize` | `…MaxFileSize` | `…MaxScanSize` |
| ZIP: ficheiro grande primeiro, EICAR depois | — | `…MaxScanSize` (a análise pára no limite) |
| ZIP: EICAR primeiro, ficheiro grande depois | — | `Eicar FOUND` |

A falha era só do ZIP, e era maior do que o risco aceite: não só os ficheiros internos acima de 2000
MiB, mas qualquer um entre o `MaxFileSize` e o `MaxScanSize` (2000 a 4000 MiB) ficava sem análise e
o arquivo CLEAN.

## 2. Decisões

### 2.1 Rollback: scripts da base das migrações aplicadas

- `deploy/lib/db-scripts.sh` escolhe o `app-privileges.sql` e o `scanner-login.sh` pelas migrações
  **aplicadas** (`_prisma_migrations`), não pelo código instalado:
  - o código conhece todas: usa os do código e guarda uma cópia em `shared/db-scripts`, marcada com
    a última migração aplicada (troca atómica);
  - a base tem migrações que o código não conhece (rollback): usa a cópia, se for da última
    migração; senão **pára antes de tocar na app**.
- O `deploy.sh` lê a biblioteca **antes** do `git checkout` (o código anterior não a tem). O passo
  do antivírus só corre se a versão instalada definir o `file-scanner`; senão os contentores em
  funcionamento ficam como estão.
- O rollback automático (app nova sem ficar saudável) já usava os scripts novos; não muda.
- `verify.sh`: a cópia existe, é da última migração e é igual aos scripts da versão instalada.
- **Limite:** só vale para rollbacks feitos com um `deploy.sh` desta versão ou posterior. Um
  `deploy.sh` antigo (de um clone que já foi voltado atrás) corre a lógica antiga; o
  `deploy/README.md` diz como fazer o rollback.

### 2.2 Token do R2 do verificador só de leitura (substitui ADR-022 §2.5, D5 no que toca ao token)

- **O verificador não precisa de escrever:** só chama `GetObject`. Um ficheiro BLOCKED é eliminado
  na base (`deletedAt`, D4); sai do bucket pela tarefa horária de eliminação, com o token das tarefas.
- Token próprio, criado pelo responsável na Cloudflare: «Object Read only», só no bucket dos
  ficheiros. O ID fica no `compose.env` (`R2_SCANNER_ACCESS_KEY_ID`) e a chave no segredo
  `r2_scanner_secret_access_key` (root:deploy 440), colocados por
  `deploy/configure-r2-scanner.sh set` (lê os dois escondidos; recusa o token da aplicação).
- O `file-scanner` monta só `database_url_scanner` e `r2_scanner_secret_access_key`; nunca o token
  da aplicação. Sem token, não arranca (os ficheiros ficam `PENDING`, ninguém os descarrega), e o
  `deploy.sh` pára antes de construir.
- **Prova:** `dist/ops/r2-token-check.mjs`, dentro do contentor e com o token dele, lista o bucket
  (tem de conseguir) e tenta escrever e apagar uma chave de prova fora de `org/` (têm de ser
  recusados; se a escrita passar, apaga a prova e falha). Corre no `verify.sh` a cada deploy e no
  `configure-r2-scanner.sh` (repõe o token anterior se falhar).

### 2.3 «Não analisado» nos arquivos (substitui ADR-022 §2.4 nos limites de tamanho)

- `clamd.conf`: **`MaxScanSize` 2000 MiB, igual ao `MaxFileSize`** (era 4000 MiB). Com
  `MaxFileSize ≥ MaxScanSize`, um ficheiro interno grande passa sempre primeiro o `MaxScanSize`, e
  isso é um alerta: nunca «OK». Invariante nos testes de configuração, em produção e nos testes.
- Os dois alertas de tamanho (`Heuristics.Limits.Exceeded.MaxFileSize` e `.MaxScanSize`) dão
  **`NOT_SCANNED`**, com o SHA-256 verificado e o motivo «arquivo com conteúdo acima do limite do
  antivírus (2000 MiB): não analisado (<alerta>)». Os outros limites (`MaxFiles`, `MaxRecursion`,
  `MaxScanTime`) continuam BLOCKED.
- Um vírus encontrado antes do limite ganha: BLOCKED. Um vírus depois do limite não é visto: por
  isso o estado diz «não analisado», nunca «limpo».
- Interface: «Não analisado: maior que 2 GB», «Não analisado: arquivo acima do limite do antivírus»
  ou «Não analisado»; nunca «Verificado». Registo: `FileAccessLog` `SCAN_SKIPPED` com o motivo,
  `AuditLog` `file.scan.not_scanned`.

## 3. Riscos

| Risco | Porquê se aceita | O que o limita |
|---|---|---|
| Um arquivo com mais de 2000 MiB de conteúdo total fica `NOT_SCANNED` (antes: analisado até 4000 MiB) | É o preço de nunca haver «OK» sem análise (§1) | O estado e o motivo dizem-no; o SHA-256 é verificado |
| ~~**`NOT_SCANNED` descarrega-se como um CLEAN** (regra de D2), também quando o arquivo foi enviado por um cliente~~ | **Decidido pelo responsável a 20/11: [ADR-024](ADR-024-nao-analisado-por-origem.md)** (de um cliente, bloqueado até um OWNER o libertar) | — |
| Um rollback com um `deploy.sh` anterior a esta versão corre a lógica antiga | Não se muda código já publicado | `deploy/README.md`: o rollback faz-se a partir do clone actualizado |

## 4. Alternativas rejeitadas

| Alternativa | Porquê não |
|---|---|
| Ler o directório central do ZIP no verificador para encontrar ficheiros grandes | Só cobre o ZIP; o ClamAV abre dezenas de formatos e encaixes. A configuração cobre todos |
| `MaxFileSize` = `MaxScanSize` = 4000 MiB | O manual do ClamAV não suporta ficheiros acima de 2 GB |
| Manter os alertas de tamanho como BLOCKED | O responsável pediu «não analisado»; BLOCKED elimina sem restauro um ficheiro que não tem nada detectado |
| Re-aplicar no rollback o `app-privileges.sql` do clone (git show da versão mais recente) | Dependia do histórico do clone; a cópia em `shared/` é a que foi aplicada |
