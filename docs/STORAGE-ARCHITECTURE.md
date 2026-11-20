# Arquitectura do armazenamento de ficheiros (Cloudflare R2)

**Estado:** aprovada pelo responsável (ST-1.2) · **Data:** 2026-11-17
**Decisões:** [ADR-016](adr/ADR-016-armazenamento-r2.md), que substitui partes do [ADR-005](adr/ADR-005-cloudflare-r2.md)
**Plano de tarefas:** [`roadmap/storage-r2-tasks.md`](roadmap/storage-r2-tasks.md) · **Gate:** Etapa 9

Descreve o que as fases 2 a 10 do plano constroem e os critérios que os testes têm de provar. As
secções já implementadas dizem-no, com as diferenças em relação ao previsto (fases 3, 4 e 5).

---

## 1. Princípios

1. **Os bytes nunca passam pela VPS.** O browser envia e recebe directamente do R2 por URLs
   pré-assinados. A aplicação autoriza, assina e regista. O Nginx continua com
   `client_max_body_size 5m`, por isso um ficheiro pesado não tem como entrar na VPS.
2. **Nada é público.** Bucket privado; cada acesso passa por um pedido autenticado que verifica
   permissão, organização, posse e, nos downloads de clientes, o saldo do projecto.
3. **A base de dados manda.** Estado do upload, quotas, posse e saldo vivem no Postgres, com RLS.
   O R2 guarda bytes e nada mais. Um objecto sem registo é lixo a limpar; um registo sem objecto é
   uma falha a reportar.
4. **Na dúvida, recusa.** Tipo desconhecido, tamanho diferente do declarado, quota insuficiente,
   saldo por apurar: o pedido é recusado e o motivo fica registado.

## 2. Responsabilidades

| Componente | Faz | Não faz |
|---|---|---|
| **Browser** | Calcula o MD5 de cada parte e o SHA-256 do ficheiro; envia as partes em paralelo; retoma; mostra progresso | Escolher a chave do objecto, o bucket, o tamanho das partes ou o prazo dos URLs |
| **Aplicação (VPS)** | Valida actor, permissão, posse, tipo, tamanho e quota; reserva espaço; cria e conclui uploads; assina URLs; verifica o resultado; regista | Transportar, guardar em disco ou processar o conteúdo dos ficheiros. Excepção: lê no máximo 64 KiB do início de cada objecto para confirmar o tipo (§5.4) |
| **Postgres** | Metadados (`FileObject`), estado do upload, contadores de quota com bloqueio de linha, livro-razão e saldo por projecto, `FileAccessLog`, `AuditLog`. RLS por organização | Guardar bytes |
| **Redis** | Limites de frequência dos endpoints de ficheiros | Guardar estado do upload (vive na base, para sobreviver a reinícios) |
| **R2** (`versaostudio-app`) | Bytes; multipart; aborto automático de multipart incompleto aos 7 dias | Decidir quem pode ler ou escrever |

## 3. Factos do R2 que condicionam o desenho

Verificados na documentação oficial a 2026-11-17 ([preços](https://developers.cloudflare.com/r2/pricing/),
[limites](https://developers.cloudflare.com/r2/platform/limits/), [API S3](https://developers.cloudflare.com/r2/api/s3/api/),
[URLs pré-assinados](https://developers.cloudflare.com/r2/api/s3/presigned-urls/),
[uploads](https://developers.cloudflare.com/r2/objects/multipart-objects/)). Os pontos marcados «a provar» só
contam depois de um teste contra o MinIO **e** contra o bucket real.

| Facto | Consequência |
|---|---|
| PUT único até 5 GiB; multipart até ~5 TiB, partes de 5 MiB a 5 GiB, **todas do mesmo tamanho excepto a última**, até 10 000 | O tamanho da parte é fixado pelo servidor no início do upload e nunca muda nesse upload |
| URLs pré-assinados: GET, HEAD, PUT, DELETE; prazo de 1 s a 7 dias. **POST com política (`content-length-range`) não existe** | Não há forma de o R2 limitar o tamanho no envio por política. O tamanho é assinado no URL (a provar) e **verificado depois** com `HeadObject`; o que não bater é apagado |
| Os URLs pré-assinados não funcionam com domínio próprio | Os URLs apontam para `<conta>.r2.cloudflarestorage.com`. A CSP da Etapa 7 tem de o permitir em `connect-src` |
| `Content-MD5` suportado em PutObject e UploadPart; um MD5 errado dá `400 BadDigest`. Checksums SHA-256 só **compostos** (por parte). Não há SHA-256 do objecto inteiro | Integridade garantida por parte pelo próprio R2; o SHA-256 do ficheiro inteiro é calculado pelo browser e guardado como **declarado** (ADR-016 §2.5) |
| ETag de uma parte = MD5 da parte; ETag do objecto multipart = MD5 dos MD5 concatenados + `-N` | O backend recalcula o ETag esperado a partir das partes e compara com o do objecto concluído |
| `GetObject` com `Range` suportado | Confirmação do tipo real lendo só o início do objecto |
| `If-None-Match: *` em `CompleteMultipartUpload` só cria se a chave não existir | Uma conclusão repetida nunca substitui um objecto |
| Multipart incompleto abortado automaticamente aos 7 dias (regra activa no bucket) | Rede de segurança; a aplicação aborta os seus ao fim de 24 h (§5.6) |
| Escritas concorrentes na mesma chave: 1 por segundo | Irrelevante: cada ficheiro tem chave própria |
| Classe A (PutObject, UploadPart, Create/CompleteMultipartUpload, ListParts, ListObjects): 4,50 USD/milhão; classe B (HeadObject, GetObject): 0,36 USD/milhão; DeleteObject e AbortMultipartUpload gratuitos | Custo de operações desprezável (§8) |

## 4. Modelo de dados (resumo; detalhe nas ST-3.x, ST-4.x e ST-6.1)

Todas as alterações são **aditivas**. Tabelas novas com RLS forçada e FK compostas com a organização.
**Fase 3 implementada (18/11):** colunas e regras finais em
[`migrations/003-ficheiros-st3.md`](migrations/003-ficheiros-st3.md). Quatro diferenças em relação a
este resumo: `sizeBytes` em vez de `declaredSizeBytes`; `checksumSha256` em vez de
`checksumSha256Declared`; a disponibilidade é derivada; as categorias ficam numa tabela
`FileCategory`.

| Onde | O quê |
|---|---|
| `FileObject` | `projectId` (obrigatório nos ficheiros novos), `clientId` (derivado do projecto), `category`, `status` (`PENDING` → `UPLOADING` → `COMPLETED`, ou `ABORTED`/`FAILED`), `declaredSizeBytes`, `partSizeBytes`, `multipartUploadId`, `etag`, `checksumSha256Declared`, `version`, `storageClass`, `purgeAt`. `deliverableId` continua opcional (um ficheiro pode estar no projecto sem estar publicado) |
| `FileAction` (enum) | `UPLOAD_STARTED`, `UPLOAD_COMPLETED`, `UPLOAD_ABORTED`, `UPLOAD_REJECTED`, `ACCESS_DENIED` |
| `StoragePolicy` (nova, 1 por organização) | Limites configuráveis (§6.1). Alterações só com `org:update` e `AuditLog` |
| `StorageUsage` (nova) | Contadores `usedBytes` e `reservedBytes` por âmbito (organização, cliente, projecto). Alterados só dentro da transacção do upload, com `SELECT … FOR UPDATE` |
| `LedgerEntry` | `projectId` com FK composta, restrição «igual ao da factura quando há factura» e backfill (ST-6.1) |
| Função `app_project_balance(projectId)` | Devolve o saldo em dívida **por moeda**: Σ débitos − Σ créditos dos lançamentos do projecto (convenção de `src/domain/billing/ledger.ts`: factura = débito, pagamento = crédito) |

**Chave do objecto:** `org/{organizationId}/files/{fileId}`. É opaca, gerada pelo servidor e nunca
contém nomes, projecto ou categoria. Mudar um ficheiro de projecto ou de categoria altera só a
base: nada é copiado no R2 (ADR-016 §2.3). O prefixo da organização permite a reconciliação
por organização.

## 5. Fluxos

Todos os pedidos são rotas `POST`/`GET` em `/api/files/*`, com:
- sessão resolvida no servidor e `requirePermission`;
- verificação de origem (`Origin`/`Sec-Fetch-Site`), porque as rotas não têm a protecção automática
  das server actions;
- limites de frequência por utilizador no Redis.

Os corpos são JSON pequenos; o limite de 5 MB do Nginx mantém-se.

### 5.1 Iniciar um upload

```
browser ──POST /api/files/uploads { projectId, deliverableId?, fileName, sizeBytes, mimeType, category }──▶ app
app: actor → file:upload (âmbito own = atribuído ao projecto) → projecto da organização
     → extensão e MIME declarados na lista → sizeBytes ≤ máximo
     → numa transacção: bloqueia StorageUsage (projecto, cliente, organização) → cabe? → reservedBytes += size
       → FileObject PENDING (chave gerada) → FileAccessLog UPLOAD_STARTED
     → ≤ 32 MiB: URL PUT (15 min) com Content-Length, Content-Type e Content-MD5 assinados
     → > 32 MiB: CreateMultipartUpload, parte de 8 MiB (configurável, igual em todo o upload)
app ──▶ { fileId, mode: "single" | "multipart", partSizeBytes, partCount }
```

Recusas: tipo fora da lista → 415; acima do máximo → 413; quota → 507 com o espaço livre;
projecto de outra organização → 404.

### 5.2 Enviar as partes (multipart)

```
browser: lê a parte n do ficheiro → MD5 da parte
browser ──POST /api/files/uploads/{id}/parts { parts: [{ n, md5 }, …] (lote até 20) }──▶ app
app: dono do upload, UPLOADING, n dentro de 1..partCount → URL PUT por parte (15 min, Content-MD5 assinado)
browser ──PUT parte n──▶ R2 (2 em paralelo em rede móvel, até 6 em desktop)
```

**Retoma:** depois de uma falha, de fechar o separador ou de mudar de rede, o browser pede
`GET /api/files/uploads/{id}` e o servidor responde com as partes já recebidas (`ListParts`). O
browser só reenvia as que faltam. Os URLs são pedidos à medida, por isso um URL expirado é
substituído por outro, sem recomeçar o upload.

### 5.3 Concluir

```
browser ──POST /api/files/uploads/{id}/complete { sha256 }──▶ app
app: multipart → ListParts: número de partes = partCount; todas com partSize excepto a última; soma = declarado
               → CompleteMultipartUpload (If-None-Match: *) → ETag = MD5(MD5s)-N recalculado
     HeadObject: tamanho = declarado
     GetObject Range bytes=0-65535: assinatura do formato (§5.4)
     transacção: reservedBytes −= size; usedBytes += size; COMPLETED; checksumSha256Declared
     FileAccessLog UPLOAD_COMPLETED
```

Se alguma verificação falhar: `DeleteObject`, estado `FAILED`, reserva libertada,
`UPLOAD_REJECTED` com o motivo e `AuditLog` WARNING. O ficheiro nunca fica disponível.

### 5.4 Tipo real

O servidor lê no máximo os primeiros 64 KiB e confirma que a assinatura corresponde à extensão:

| Extensões | Assinatura |
|---|---|
| mp4, mov, m4a, heic | `ftyp` nos bytes 4–7 e marca compatível: `qt  ` para mov; `heic`/`heix`/`mif1`/`msf1` para heic; `M4A ` para m4a; `isom`/`mp41`/`mp42`/`avc1`/`iso*` para mp4 |
| wav | `RIFF`…`WAVE`, ou `RF64`/`BW64` (WAV acima de 4 GB, comum em áudio de produção) |
| mp3 | `ID3`, ou sincronismo de trama MPEG (`FF Ex`/`FF Fx`) |
| aac | ADTS (`FF F1`/`FF F9`), com ou sem `ID3` antes |
| jpg, jpeg | `FF D8 FF` |
| png | `89 50 4E 47 0D 0A 1A 0A` |
| webp | `RIFF`…`WEBP` |
| tiff | `II*\0`, `MM\0*` ou BigTIFF (`II+\0`, `MM\0+`) |
| pdf | `%PDF-` no primeiro KiB |
| zip | `PK\x03\x04` (ou `PK\x05\x06`, ZIP vazio) |
| mxf | Chave de partição SMPTE `06 0E 2B 34 02 05 01 01 0D 01 02 01 01`, admitindo *run-in* antes dela dentro dos 64 KiB |

O MIME guardado e enviado no download é o da extensão confirmada, nunca o que o browser declarou
(os browsers enviam MIME vazio para mxf e heic, que é aceite no início e decidido aqui).

### 5.5 Download

```
browser ──GET /api/files/{id}/download──▶ app
app: actor → file:download (âmbito own: atribuído ao projecto; cliente: o projecto é seu)
     → ficheiro COMPLETED, não eliminado, da organização (senão 404, sem dizer porquê)
     → cliente: entregável publicado, dentro do prazo e do limite de downloads
     → entregável protegido e actor cliente: app_project_balance ≤ 0 em todas as moedas
       e regra do projecto sem factura (ADR-016 §2.8) → senão 402
     → URL GET (5 min) com Content-Disposition: attachment e o nome original (RFC 6266)
     → FileAccessLog DOWNLOAD (sem o URL) → 302 para o R2
```

- **Prazo do URL:** o R2 valida a assinatura no início do pedido. Um download longo em 3G
  continua depois dos 5 min. Retomar mais tarde exige um URL novo, e com ele uma nova
  verificação de saldo: um pagamento estornado entretanto volta a bloquear.
- **Bytes servidos:** o R2 não diz à aplicação quantos bytes foram entregues. `bytesServed`
  regista o tamanho do ficheiro e o `downloadLimit` conta URLs emitidos, não downloads
  concluídos.

### 5.6 Cancelar, abandonar, eliminar

| Situação | O que acontece |
|---|---|
| Cancelar | `AbortMultipartUpload` (gratuito) → `ABORTED` → reserva libertada |
| Abandonar | Tarefa a cada hora: uploads `PENDING`/`UPLOADING` com mais de 24 h são abortados e a reserva libertada. A regra de 7 dias do R2 apanha o que escapar |
| Eliminação lógica | `deletedAt`; o objecto fica no R2 e continua a contar na quota; reversível |
| Eliminação definitiva | Desde a fase 7 (§5.9): só de um ficheiro já eliminado; à mão com `file:purge` (OWNER) e o nome escrito, ou automática quando passam os 30 dias. `purgeRequestedAt` + `AuditLog` → `DeleteObject` → `purgedAt` (quota libertada). Irreversível |
| Retenção | `Deliverable.purgeAt`: tarefa diária faz a eliminação definitiva dos ficheiros do entregável e regista cada um |

### 5.7 Implementado (19/11, fase 5)

ST-5.1 a ST-5.3: rotas em `src/app/api/files/uploads/`, casos de uso em
`src/application/storage/upload.ts`, motor do browser em `src/app/admin/_upload/` e página
`/admin/ficheiros`. Não há migração: as colunas e as regras da base são as das migrações 003 e 004.

| Rota | O quê |
|---|---|
| `POST /api/files/uploads` | Iniciar: valida e reserva; devolve `fileId`, modo, parte e número de partes. Nunca devolve a chave |
| `POST /api/files/uploads/{id}/parts` | URLs de até 20 partes, com o `Content-MD5` de cada uma assinado (15 min) |
| `GET /api/files/uploads/{id}` | Estado e partes já recebidas, com o ETag de cada uma (retoma) |
| `POST /api/files/uploads/{id}/complete` | Conclusão verificada (§5.3) |
| `POST /api/files/uploads/{id}/abort` | Cancelar |

**Diferenças em relação aos §5.1 a §5.6:**

| Previsto | Implementado | Porquê |
|---|---|---|
| O início devolve o URL do envio único | O envio único pede o URL como «parte 1» na rota das partes | O URL leva o MD5 assinado, e o browser só o tem depois de ler o ficheiro. Um só caminho para os dois modos |
| A retoma devolve os números das partes recebidas | Devolve também o ETag (= MD5) de cada parte; o browser só dá por enviada a parte com o mesmo MD5 local | Retomar com outro ficheiro do mesmo tamanho nunca mistura dois ficheiros: as partes diferentes voltam a ir |
| Dono do upload | Só o autor vê, continua, conclui ou cancela o seu upload; para os outros é 404 | Ninguém conclui, com o seu SHA-256, um envio que não fez |
| `FileAccessLog` em cada passo | `FileAccessLog` e também `AuditLog` (início e conclusão INFO, recusa WARNING, abandono pelo sistema) | CLAUDE.md, regra 16 |
| Tarefa de limpeza a cada hora | `deploy/storage-cleanup.sh` aos :20 de cada hora, no contentor `storage-tools` | Mesmo isolamento da reconciliação: só a ligação da app e o token dos ficheiros |
| MD5 e SHA-256 no browser | Implementação própria, sem dependências (`src/app/admin/_upload/hash.ts`), testada contra o `node:crypto` | O Web Crypto não tem MD5 e não calcula o SHA-256 por blocos; 5 GB não cabem em memória |
| Parte recusada pelo R2 (`400 BadDigest`) | O browser relê a parte: se o MD5 ainda bate, foi corrupção em trânsito e repete; se não, o ficheiro mudou e pára | As duas causas dão o mesmo erro do R2 |

**Regras das rotas:** `Origin` igual ao da aplicação e `Sec-Fetch-Site: same-origin` nos POST; só
JSON até 16 KiB; objectos estritos (um campo a mais, como `storageKey` ou `bucket`, dá 400); sessão,
2FA e organização resolvidos no servidor; limites por utilizador no Redis (30 inícios, 120 pedidos de
partes e 60 outros por minuto), que falham fechados. Códigos: 400, 401, 403, 404, 409 (`conflict`,
`incomplete` com as partes em falta), 413, 415, 422 (recusado na verificação), 429, 503, 507.

**Browser:** um ficheiro de cada vez, com as partes em paralelo (2 em rede móvel ou ecrã táctil, 4 no
resto); novas tentativas com espera crescente até 30 s; um URL expirado (403) é renovado; a página
retoma sozinha quando a rede volta e sugere a retoma quando se escolhe um ficheiro com o nome e o
tamanho de um envio por concluir.

**CSP:** desde a fase 6 o Nginx envia uma `Content-Security-Policy` com
`connect-src 'self' https://<conta>.r2.cloudflarestorage.com` (§5.8, ADR-019 §3).

### 5.8 Implementado (19/11, fase 6)

ST-6.1 a ST-6.3: migração `20261119180000_download_st6` ([005](migrations/005-download-st6.md)),
política em `src/domain/delivery/download-policy.ts`, casos de uso em
`src/application/storage/download.ts`, adaptador em `src/infra/storage/download-store.ts` e rota
`GET /api/files/{id}/download`. Decisões no [ADR-019](adr/ADR-019-download-livro-razao-e-csp.md).

| Resposta | Quando |
|---|---|
| `302` para o URL assinado (5 min), `Cache-Control: no-store`, `Referrer-Policy: no-referrer` | Tudo verificado |
| `401` | Sem sessão |
| `403` | Sem `file:download`, navegação vinda de outro site (`Sec-Fetch-Site: cross-site`), ou limite de downloads atingido |
| `404` | Ficheiro inexistente, de outra organização, fora da posse, não concluído, eliminado; para clientes, também entregável não publicado ou não `CLIENT_ONLY` |
| `402` | Cliente, entregável protegido, saldo > 0 nalguma moeda ou nenhuma factura emitida, e sem libertação |
| `410` | Cliente, entregável fora do prazo (`expiresAt`) |
| `429` (com `Retry-After`), `503` | Limite de frequência (60/min); armazenamento indisponível |

As respostas de erro são uma página curta em pt-AO (o pedido é uma navegação, não um `fetch`).

**Diferenças em relação ao §5.5:**

| Previsto | Implementado | Porquê |
|---|---|---|
| Saldo ≤ 0 e «regra do projecto sem factura» | Saldo ≤ 0 em todas as moedas **e** pelo menos uma `INVOICE`/`RECEIPT` emitida e não anulada; uma proforma não conta | Uma proforma não é cobrança: com ela, um projecto sem dívida real libertaria os masters |
| `downloadLimit` conta URLs emitidos | Conta-os com um `UPDATE` condicional (`downloadCount < downloadLimit`) | Dois pedidos simultâneos para o último download: só um recebe o URL |
| Download da equipa | Sem saldo, sem contagem; com `FileAccessLog` | ADR-016 §2.8, mantido no ADR-019 §2.4 |
| Libertação administrativa | Colunas no `Deliverable`, `deliverable:release`, `AuditLog` CRITICAL com o saldo no momento; revogável | ADR-019 §2.5. Sem interface nesta fase |
| — | Link «Descarregar» em `/admin/ficheiros` para quem tem `file:download` | A equipa já envia por essa página |


### 5.9 Implementado (20/11, fase 7)

ST-7.1 a ST-7.3: migração `20261120090000_biblioteca_st7` ([006](migrations/006-biblioteca-st7.md)),
casos de uso em `src/application/storage/library.ts` e `categories.ts`, adaptadores em
`src/infra/storage/library-store.ts` e páginas em `src/app/admin/(painel)/ficheiros/`. Decisões no
[ADR-021](adr/ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md).

| Página | O quê | Permissão |
|---|---|---|
| `/admin/ficheiros` | Biblioteca: a versão mais recente de cada ficheiro; filtros no URL (`cliente`, `projecto`, `categoria`, `tipo`, `desde`, `ate`, `minMb`, `maxMb`, `q`), vista `eliminados=1`, 50 por página por cursor. Quem só envia é levado para `/enviar` | `file:read` |
| `/admin/ficheiros/{id}` | Detalhe, download, nova versão, renomear, categoria, mover, eliminar, restaurar, eliminação definitiva, versões e histórico (últimos 100 registos do grupo) | `file:read` e a de cada acção |
| `/admin/ficheiros/categorias` | Criar, renomear, desactivar e activar | `file_category:manage` |
| `/admin/ficheiros/enviar` (`?versao={id}`) | O envio da fase 5 (§5.7); com `versao`, uma nova versão no projecto do ficheiro | `file:upload` (+ `file:update`) |

**Regras:**

| Operação | Unidade | Regra |
|---|---|---|
| Renomear | Versão | Só o nome; a chave no R2 não muda |
| Categoria | Grupo | Só categorias activas |
| Mover | Grupo | Só para um projecto do mesmo cliente; recusa se alguma versão estiver num entregável; a quota passa de um projecto para o outro pelo trigger da fase 4 (`quota_exceeded` com o espaço livre) |
| Nova versão | Grupo | Envio normal com `replacesFileId`; número calculado no servidor com a primeira versão bloqueada; herda projecto e categoria; não entra num entregável no envio |
| Eliminar | Versão | `file:delete`; `purgeAt` = +30 dias; recusa se estiver num entregável publicado; continua na quota. Eliminar a versão mais recente repõe a anterior |
| Restaurar | Versão | Até `purgeAt`, se a eliminação definitiva não tiver sido pedida |
| Eliminação definitiva | Versão | Base primeiro (`purgeRequestedAt`, irreversível), R2 depois, `purgedAt` no fim. Se o R2 falhar, a tarefa horária conclui. A linha fica |

Com âmbito «own» (PHO/VID/EDT/STF), todas as leituras e escritas filtram pelos projectos
atribuídos; o resto responde 404. Cada alteração escreve `FileAccessLog` (histórico do ficheiro) e
`AuditLog` (WARNING ao mover e eliminar; CRITICAL na eliminação definitiva; CRON na automática).

**Diferenças em relação ao §5.6:** a eliminação definitiva deixou de ser `file:delete` (passou a
`file:purge`, só OWNER) e a retenção corre na tarefa horária de limpeza, não numa tarefa diária nova
(ADR-021 §2.4). A retenção dos entregáveis (`Deliverable.purgeAt`) fica para a ST-8.3.

### 5.10 Implementado (20/11, fase 8; em produção em `0605f74`; ajustes do ADR-023 por pôr em produção)

ST-8.1 a ST-8.6: migração `20261121090000_seguranca_st8` ([007](migrations/007-seguranca-st8.md)),
decisões no [ADR-022](adr/ADR-022-verificacao-de-ficheiros-clamav.md) (substitui o §2.5 do ADR-016:
o SHA-256 passa a ser verificado no servidor).

```
browser ──PUT──▶ R2                       (inalterado: os bytes do envio não passam pela VPS)
conclusão (§5.3) ──▶ FileObject COMPLETED, scanStatus = PENDING
file-scanner ── scanner_claim() ──▶ GetObject em fluxo ──┬─▶ SHA-256 (memória, por blocos)
   (papel versaostudio_scanner)                          └─▶ clamd INSTREAM (rede «scan»)
              ◀── scanner_record() / scanner_fail()  ──  CLEAN · BLOCKED · CHECKSUM_MISMATCH · NOT_SCANNED · ERROR
```

| O quê | Regra |
|---|---|
| Download e entregáveis | Só `CLEAN` e `NOT_SCANNED`; um `NOT_SCANNED` enviado por um cliente só depois de um OWNER o libertar ([ADR-024](adr/ADR-024-nao-analisado-por-origem.md); senão `409` «Não analisado»). Um `NOT_SCANNED` da equipa chega ao cliente só depois de quem partilha confirmar ([ADR-025](adr/ADR-025-partilha-nao-analisado-e-rollback.md); senão `409` «Ainda não disponível»; a base recusa publicar ou associar sem a confirmação, `file_share_not_confirmed`). Por verificar ou em erro → `409` «Em verificação»; bloqueado → `409` «Ficheiro bloqueado» (sem o nome do vírus). Antes da regra financeira. A base recusa publicar ou associar um ficheiro não verificado (`file_not_verified`) |
| Bloqueado (vírus ou limites `MaxFiles`, `MaxRecursion`, `MaxScanTime`) | Eliminado logo (prazo de 30 dias), sem restauro, auditoria CRITICAL, alerta no `monitor.sh` |
| SHA-256 diferente | Bloqueado, sem eliminação automática; sem restauro |
| Erro (3 tentativas) | A equipa repete pela biblioteca (`file:update`) |
| Acima de 2 GB | Clientes não enviam (D2); da equipa fica `NOT_SCANNED` com o SHA-256 verificado |
| Arquivo com conteúdo acima de 2000 MiB ([ADR-023](adr/ADR-023-ajustes-verificacao-rollback-token.md)) | `MaxScanSize` = `MaxFileSize`: nunca `OK` sem análise; os alertas de tamanho dão `NOT_SCANNED` com o motivo. Ecrã: «Não analisado: …», nunca «Verificado»; registo `SCAN_SKIPPED` e `file.scan.not_scanned` |
| Token do R2 do verificador (ADR-023) | Próprio, «Object Read only»; o verificador só chama `GetObject` |
| Biblioteca | Estado na lista e no detalhe; «Descarregar» só depois de verificado; 60 alterações por minuto por utilizador |

**Diferenças em relação ao §5.5:** o download passou a exigir o resultado da verificação, também
para a equipa (D3).

## 6. Quotas e consumo

### 6.1 Limites (ST-0.4)

Guardados em `StoragePolicy`, editáveis pelo administrador (`org:update`), com `AuditLog` de
cada alteração (valor anterior e novo).

| Limite | Por omissão |
|---|---|
| Tamanho máximo por ficheiro | 5 GB (5 000 000 000 bytes; abaixo do máximo de 5 GiB de um PUT único) |
| Quota por projecto | 20 GB |
| Quota por cliente | sem limite (configurável) |
| Quota por organização | sem limite (configurável) |
| Alerta de ocupação da conta R2 | 8 GB |
| Tipos permitidos | mp4, mov, mxf, wav, mp3, m4a, aac, jpg, jpeg, png, webp, tiff, heic, pdf, zip |
| Tamanho da parte | 8 MiB (mínimo 8 MiB; máximo 64 MiB) |
| Limiar do multipart | 32 MiB |

A lista de tipos só pode ser **reduzida** no painel. Acrescentar um tipo exige código, porque cada
tipo precisa da sua assinatura (§5.4).

### 6.2 Reserva

A quota conta `usedBytes + reservedBytes`. O espaço é reservado **no início** do upload, numa
transacção que bloqueia as linhas de `StorageUsage` do projecto, do cliente e da organização, sempre
por esta ordem, para não haver bloqueios cruzados. Dois uploads simultâneos nunca passam juntos uma
quota que só caberia um (teste da ST-4.1). A reserva passa a uso na conclusão e é libertada em
`FAILED`, `ABORTED` ou abandono.

**Implementado (19/11, [migração 004](migrations/004-quotas-st4.md)):** o acerto é feito por um trigger
de `FileObject`, na transacção de cada INSERT, UPDATE e DELETE, e não pelo caso de uso; nenhum
caminho o pode esquecer. A eliminação lógica continua a ocupar; só `purgedAt` liberta. Mover entre
projectos ou clientes passa a ocupação para o destino, que confirma a quota. Um upload abandonado é
detectado pela reconciliação; a reserva sai quando a retenção (ST-8.3) o marca `ABORTED`.

### 6.3 Alerta dos 8 GB e reconciliação

- **Ocupação:** soma de `usedBytes + reservedBytes` de todas as organizações, mais o tamanho do
  bucket das cópias (o `backup.sh` já o conhece). O plano gratuito conta a conta inteira. A página de
  preços não diz «por conta», mas assume-se o pior caso.
- **Alerta:** o `monitor.sh` lê o total a cada 5 min e escreve `AVISO armazenamento R2 ≥ 8 GB` em
  `alerts.log`; o painel de armazenamento mostra o mesmo aviso ao OWNER. Não bloqueia uploads: o
  responsável aceitou o custo acima de 10 GB (2026-11-17).
- **Reconciliação diária (ST-4.4):** lista os objectos de cada prefixo `org/{id}/` e compara com a
  base. Encontra objectos sem registo, registos `COMPLETED` sem objecto e tamanhos diferentes.
  Reporta e não corrige sozinha.
- **Implementado (19/11):** `deploy/storage-reconcile.sh`, às 04:30 (Luanda), no contentor
  `storage-tools` (só a ligação da app e a chave R2 da app). Também conta uploads por concluir há
  mais de 24 h e contadores diferentes da soma dos ficheiros. Grava em `StorageReconciliation`;
  com divergências, escreve `AVISO armazenamento` em `alerts.log`. O painel
  (`/admin/armazenamento`) mostra o aviso quando a ocupação **da organização** passa o limite; o
  total da conta é do `monitor.sh`.

## 7. Autorização

Matriz em [`security/rbac.md`](security/rbac.md):
- `file:upload`: OWNER, ADMIN, PRODUCER e CONTENT_MANAGER em tudo; PHOTOGRAPHER, VIDEOGRAPHER,
  EDITOR e STAFF só nos projectos a que estão atribuídos;
- `file:download`: OWNER, ADMIN e PRODUCER em tudo; PHOTOGRAPHER, VIDEOGRAPHER, EDITOR e STAFF
  nos atribuídos; CLIENT no que é seu;
- `file:delete`: só OWNER e ADMIN.

A posse (`own`) é verificada na query (`ProjectAssignment` para a equipa; `ClientUser` → `clientId`
para clientes), nunca com `if (role === …)`.

**A regra financeira aplica-se aos downloads de clientes** (ADR-016 §2.8). A equipa precisa dos
masters para trabalhar, por isso os seus downloads não dependem do saldo, mas ficam todos em
`FileAccessLog`. Excepções para clientes (pré-visualizações não protegidas, libertação
administrativa com justificação e `AuditLog` CRITICAL) são a ST-6.3.

## 8. Custos

Preços de 2026-11-17 (classe Standard; a saída de dados é gratuita):

| Ocupação total | Custo de armazenamento por mês |
|---|---|
| até 10 GB | 0 USD (plano gratuito) |
| 100 GB | (100 − 10) × 0,015 ≈ **1,35 USD** |
| 500 GB | ≈ 7,35 USD |
| 1 TB | ≈ 15 USD |

**Operações:**
- Um ficheiro de 5 GB em partes de 8 MiB gasta cerca de 600 operações de classe A.
- O plano gratuito inclui 1 milhão de operações de classe A por mês, ou seja, cerca de 1 600
  ficheiros destes. Acima disso: 4,50 USD por milhão.
- Downloads: uma operação de classe B por URL (10 milhões gratuitas por mês).

**Infrequent Access** (0,01 USD/GB, mas 0,01 USD por GB lido, mínimo de 30 dias e sem plano gratuito)
não é usado agora. Só compensa para arquivo que quase nunca é lido; avaliado com dados reais na ST-8.3.

## 9. Segurança e observabilidade

**Segurança:**
- As credenciais `R2_FILES_*` existem só em `shared/app.env` (600). O teste da ST-2.2 prova que não
  estão no bundle do cliente.
- **Nunca se regista um URL assinado** nem uma credencial: os registos guardam o ficheiro, a
  operação e o prazo. O teste da ST-8.2 procura assinaturas nos logs.
- CORS do bucket só para `versaodigitallda.com` e `www`.
- Limites de frequência por utilizador:

  | Pedido | Limite |
  |---|---|
  | Iniciar upload | 30/min |
  | Pedir URLs de partes | 120/min |
  | Download | 60/min |

- **ZIP:** é aceite por decisão do responsável, mas o conteúdo não é inspeccionado. O risco é o do
  conteúdo de quem envia; só a equipa envia (CLIENT não tem `file:upload`).

**Observabilidade:**
- `FileAccessLog` regista cada início, conclusão, recusa, cancelamento e download.
- `AuditLog` regista eliminações, alterações de limites e libertações administrativas.
- `monitor.sh` emite o alerta de ocupação.
- `verify.sh` confirma as permissões das credenciais e que não há ficheiros grandes em volumes ou
  no `/tmp` (ST-8.4).

## 10. Dependências fora deste módulo

| O quê | Porquê | Até lá |
|---|---|---|
| Portal do cliente (sessão `ClientUser`) | O download por clientes precisa de um actor cliente | O fluxo e os testes de cliente usam actores de teste; em produção só a equipa descarrega |
| Módulo de facturação (Etapa 10) | É ele que gera os lançamentos com `projectId` | A função de saldo e a regra são testadas com lançamentos de teste |
| Variáveis `R2_FILES_*` no servidor (P-3) | Testes contra o bucket real | Testes contra MinIO no CI e localmente |
