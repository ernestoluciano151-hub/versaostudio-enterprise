# ADR-026: Arquivos que o antivírus não abre por inteiro ficam «não analisado»

**Data:** 2026-11-21 · **Estado:** aceite (o responsável decidiu a regra a 21/11: «ZIP64 (falha 19): tratar
como «Não analisado» quando o antivírus não o consegue abrir, com as mesmas regras de partilha já
aprovadas»). Implementado em `cbf349f` e em produção desde 21/11 (`verify.sh` 135/0; `r2-real-proof.sh`
19 passados, com a prova do ZIP64 no clamd de produção). A implementação está à espera de aprovação.

**Complementa:**
- [ADR-023](ADR-023-ajustes-verificacao-rollback-token.md) §2.3: «conteúdo acima do limite nunca fica
  CLEAN»;
- [ADR-024](ADR-024-nao-analisado-por-origem.md) e [ADR-025](ADR-025-partilha-nao-analisado-e-rollback.md):
  regras do «não analisado» por origem e da partilha, que se aplicam sem mudanças.

**Sem migração.** Testes e evidência em [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md), secção «ADR-026».

---

## 1. Contexto

A **falha 19** (20/11) mostrou que um ZIP64 com um ficheiro interno acima do limite dava «OK». Ao
reproduzi-la nos testes a 21/11, apareceu um problema maior: **o ClamAV 1.4.7 não lê ZIP64**.

**Prova 1.** Num clamd com o `clamd.conf` de produção, um ZIP com o EICAR dá `FOUND`. O mesmo ZIP com
qualquer **um** dos marcadores ZIP64 abaixo dá `stream: OK`:
- tamanhos a `0xFFFFFFFF` só no cabeçalho local;
- tamanhos ou offset a `0xFFFFFFFF` só no directório central;
- só o fim de directório ZIP64.

Todos são ZIPs válidos: o `zipfile` do Python e o `unzip -t` lêem-nos.

**Prova 2.** Com ZIPs de ferramentas comuns e o EICAR lá dentro:
- `zip -fz` do Info-ZIP: «OK»;
- `zip` a ler do stdin: «OK»;
- `force_zip64` do Python: detectado, porque o Python escreve os tamanhos reais nos cabeçalhos.

O ZIP64 é o formato das ferramentas para ficheiros acima de 4 GiB e para a escrita em fluxo.

O clamd também não decifra: um ZIP com a flag «cifrado» e o EICAR lá dentro dá «OK».

**Consequência.** Com a fase 8, um ZIP64 com um vírus enviado pela equipa ficava **CLEAN**. Um enviado
por um cliente ficaria CLEAN quando o `CLIENT` tiver `file:upload`. Em produção há 0 ficheiros desses:
a validação da interface só usou ZIPs de 32 bits, e o projecto de teste já foi limpo.

## 2. Decisão

### 2.1 Regra

O clamd responde «OK» sem dizer se abriu o arquivo. Por isso, quando ele responde «OK» a um ZIP,
o verificador vê se o clamd o conseguiu abrir por inteiro. Se não conseguiu, o ficheiro fica
**`NOT_SCANNED`**, com o SHA-256 verificado. Nunca fica `CLEAN`.

O motivo é gravado com o prefixo «arquivo que o antivírus não abre por inteiro». O rótulo é «Não
analisado: arquivo que o antivírus não abre por inteiro».

O ficheiro segue depois as regras que já existem:
- enviado por um cliente: bloqueado até um OWNER o libertar (ADR-024);
- enviado pela equipa: a equipa descarrega-o com o aviso; o cliente só depois de alguém confirmar a
  partilha (ADR-025).

Um vírus encontrado ganha sempre (`BLOCKED`). Um SHA-256 diferente também (`CHECKSUM_MISMATCH`).

### 2.2 O que o clamd «não abre por inteiro»

As regras aplicam-se ao ZIP e a cada ZIP dentro dele. Os limites são os do `clamd.conf`, em
`CLAMD_ARCHIVE_LIMITS`; um teste compara os dois.

| Motivo | Quando |
|---|---|
| formato ZIP64 | qualquer marcador ZIP64 no fim do directório, no directório central ou num cabeçalho local |
| ficheiro interno cifrado | bit 0 ou bit 6 das flags, ou método 99 (AES), no índice ou no cabeçalho local |
| compressão que o antivírus não abre | método diferente de «stored» (0) e «deflate» (8) |
| ficheiro interno acima do limite | mais de `MaxFileSize` (2000 MiB) descomprimidos, declarados ou contados |
| conteúdo acima do limite | mais de `MaxScanSize` (2000 MiB) no total, contando os ZIPs internos |
| ficheiros internos a mais | mais de `MaxFiles` (10 000), contando os ZIPs internos |
| arquivos dentro de arquivos a mais | mais de `MaxRecursion` (16) níveis |
| arquivo interno grande demais para verificar | um ZIP dentro de um ZIP com mais de 32 MiB |
| índice grande demais para verificar | o directório central não cabe nos últimos 4 MiB do objecto |
| estrutura que não se consegue ler | qualquer um destes casos: começa como ZIP mas não tem índice; o índice é inconsistente; há entradas sobrepostas (técnica das zip bombs); os dados comprimidos são inválidos; o tamanho real é diferente do declarado |

### 2.3 Como

1. **Primeira leitura:** a leitura do R2 que já alimenta o SHA-256 e o clamd guarda também os 4
   primeiros bytes e os últimos 4 MiB do objecto. Não lê nada a mais.
2. **Só quando o clamd responde «OK»:**
   - se o fim do objecto tem um fim de directório ZIP, ou o início é um cabeçalho local, o verificador
     lê o índice (`domain/storage/zip-index.ts`, regras puras);
   - depois lê o objecto outra vez do R2, em fluxo (`application/storage/archive-inspect.ts`). Confere
     cada cabeçalho local, descomprime e conta cada ficheiro interno, e verifica em memória cada ZIP
     interno da mesma maneira;
   - nada vai para o disco. Os bytes à frente do ZIP (auto-extraíveis) são tidos em conta.
3. **Falha do R2 na segunda leitura:** não decide nada, e o ficheiro volta à fila, como já acontecia.

**Custo:** os ZIPs são lidos duas vezes do R2. A saída do R2 não se paga. O verificador descomprime
no máximo 2000 MiB por ficheiro, o mesmo que o clamd. Usa no máximo 4 MiB do fim do objecto mais
32 MiB de um ZIP interno, num contentor com 256 MiB. Sem fornecedor nem custo novos.

## 3. Alternativas consideradas

- **Todos os ZIP64 bloqueados (`BLOCKED`).** Rejeitada: o responsável decidiu «não analisado», com as
  regras de partilha.
- **Actualizar o ClamAV.** Não há uma versão fixada com ZIP64 provado. Pode juntar-se mais tarde, com
  decisão própria (imagem fixa por digest, ADR-011), e esta verificação fica como defesa em
  profundidade.
- **Ler só o índice, sem a segunda leitura.** Rejeitada: o marcador só no cabeçalho local, os ZIPs
  internos e os tamanhos declarados falsos passavam.

## 4. Riscos que ficam

| Risco | Estado |
|---|---|
| ZIP64 dentro de **outros** formatos que o clamd abre: tar, gzip de um ZIP, 7z, RAR, ISO, anexos de PDF | Não verificado. O verificador só olha para o ZIP de fora e para os ZIPs dentro dele. Fica para uma decisão própria, com testes no clamd |
| ZIP legítimo com um ZIP interno acima de 32 MiB | Fica «não analisado». A equipa descarrega-o; o cliente só depois de alguém confirmar a partilha |
| Verificação mais lenta nos ZIPs grandes (duas leituras e uma descompressão) | Aceite. Os tempos ficam nos registos do verificador |
