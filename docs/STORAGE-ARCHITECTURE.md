# Arquitectura do armazenamento de ficheiros (Cloudflare R2)

**Estado:** em produção, conforme o que corre a 23/11/2026 (`e5ee27c`, fase 10). Desenho aprovado pelo
responsável a 17/11 (ST-1.2).
**Decisões:** [ADR-016](adr/ADR-016-armazenamento-r2.md) (substitui partes do [ADR-005](adr/ADR-005-cloudflare-r2.md)),
[ADR-019](adr/ADR-019-download-livro-razao-e-csp.md), [ADR-021](adr/ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md),
[ADR-022](adr/ADR-022-verificacao-de-ficheiros-clamav.md) a [ADR-028](adr/ADR-028-libertacao-e-retencao-dos-entregaveis.md).
**Testes:** cada regra crítica tem o teste que a prova em [`quality/storage-rules-map.md`](quality/storage-rules-map.md)
(134 regras). **Operação:** [`operations/storage-runbook.md`](operations/storage-runbook.md). **Equipa:**
[`operations/guia-ficheiros-equipa.md`](operations/guia-ficheiros-equipa.md).

Este documento descreve o módulo como está construído. O caminho até aqui (o que se previu, o que mudou
e porquê) fica nos ADR, no [QA](QUALITY-ASSURANCE.md) e no histórico do git. Onde uma regra tem ADR, o
ADR é a referência; aqui fica o resumo.

---

## 1. Princípios

1. **Os bytes nunca passam pela VPS.** O browser envia e recebe directamente do R2 por URLs
   pré-assinados; a aplicação autoriza, assina e regista. O Nginx mantém `client_max_body_size 5m`.
   Medido na fase 9: com 7,9 GB enviados, a saída da VPS subiu 25 MB.
2. **Nada é público.** Bucket privado; cada acesso passa por um pedido autenticado que verifica
   permissão, organização, posse, resultado da verificação e, nos downloads de clientes, o saldo do
   projecto.
3. **A base de dados manda.** Estado do envio, quotas, posse, verificação e saldo vivem no Postgres, com
   RLS forçada. O R2 guarda bytes. Um objecto sem registo é lixo a limpar; um registo sem objecto é uma
   falha a reportar (reconciliação diária).
4. **Na dúvida, recusa.** Tipo desconhecido, tamanho diferente, quota insuficiente, ficheiro por
   verificar, saldo por apurar, Redis em baixo: o pedido é recusado e o motivo fica registado.
5. **Nunca «Verificado» sem análise.** O que o antivírus não analisou por inteiro fica «Não analisado»,
   com regras próprias de partilha.

## 2. Componentes

| Componente | Faz | Não faz |
|---|---|---|
| **Browser** | Calcula o MD5 de cada parte e o SHA-256 do ficheiro; envia as partes em paralelo; retoma; mostra o progresso | Escolher a chave do objecto, o bucket, o tamanho das partes ou o prazo dos URLs |
| **Aplicação** (`app`) | Valida actor, permissão, posse, tipo, tamanho e quota; cria e conclui envios; assina URLs; confirma o tipo real (64 KiB); regista | Transportar ou guardar o conteúdo dos ficheiros |
| **Verificador** (`file-scanner`) | Lê cada ficheiro do R2 em fluxo, calcula o SHA-256, envia ao clamd e inspecciona os ZIPs; grava o resultado pelas funções da base | Escrever no R2 (token só de leitura) ou ler tabelas (só executa 3 funções) |
| **ClamAV** (`clamav`, 1.4.7, imagem fixa por digest) | Analisa o fluxo (INSTREAM) com os limites do `deploy/clamav/clamd.conf`; actualiza as assinaturas | Ter portas publicadas: só a rede interna «scan» e a de actualizações |
| **Tarefas** (`storage-tools`, por cron) | Limpeza horária e reconciliação diária | Correr com outra ligação que não a da app e o token da app |
| **Postgres** | `FileObject`, `FileCategory`, `StoragePolicy`, `StorageUsage`, `StorageReconciliation`, `Deliverable`, `FileAccessLog`, `AuditLog`; triggers de quota e de verificação; RLS por organização | Guardar bytes |
| **Redis** | Limites de frequência; falham fechados | Guardar estado do envio |
| **R2** (`versaostudio-app`) | Bytes; multipart; aborto automático de multipart incompleto aos 7 dias | Decidir quem lê ou escreve |

O bucket das cópias de segurança (`versaostudio-backups`) é outro, com token próprio
([`deploy/README.md`](../deploy/README.md) §5).

## 3. Factos do R2 que condicionam o desenho

Verificados na documentação oficial a 17/11 e provados no bucket real (`r2-real-proof.sh`, 19 provas).

| Facto | Consequência |
|---|---|
| PUT único até 5 GiB; multipart com partes iguais excepto a última, até 10 000 | O servidor fixa o tamanho da parte no início; nunca muda nesse envio |
| Não há POST com política (`content-length-range`) | O tamanho é assinado no URL e **verificado depois** com `HeadObject`; o que não bate é apagado |
| Os URLs pré-assinados não funcionam com domínio próprio | Apontam para `<conta>.r2.cloudflarestorage.com`, permitido na CSP (`connect-src`) |
| `Content-MD5` suportado em PutObject e UploadPart (`400 BadDigest` se errado). Não há SHA-256 do objecto inteiro | Integridade por parte garantida pelo R2; o SHA-256 do ficheiro é declarado pelo browser e **verificado no servidor** pelo verificador |
| ETag multipart = MD5 dos MD5 concatenados + `-N` | A conclusão recalcula o ETag esperado e compara |
| `If-None-Match: *` em `CompleteMultipartUpload` | Uma conclusão repetida nunca substitui um objecto |
| Classe A 4,50 USD/milhão, classe B 0,36 USD/milhão; DeleteObject e AbortMultipartUpload gratuitos; saída gratuita | Custo de operações desprezável (§9) |

## 4. Modelo de dados

Migrações aditivas descritas de 003 a 009 em [`migrations/`](migrations/). Tudo com RLS forçada e FK compostas com a
organização.

| Onde | O quê |
|---|---|
| `FileObject` | `projectId`, `clientId` (derivado), `categoryId`, `status` do envio (`PENDING` → `UPLOADING` → `COMPLETED`, ou `ABORTED`/`FAILED`), `sizeBytes`, partes, `etag`, `checksumSha256`, versão (`replacesFileId`, número), `deliverableId` opcional, `deletedAt`/`purgeAt`/`purgeRequestedAt`/`purgedAt`, verificação (`scanStatus`, `scanResult`, tentativas, `uploadedByClient`, libertação e confirmação de partilha do «não analisado») |
| `FileCategory` | Categorias por organização, activas ou desactivadas |
| `StoragePolicy` | Limites por organização (§7.1); alterações só com `org:update` e `AuditLog` |
| `StorageUsage` | `usedBytes`, `reservedBytes`, `fileCount` por âmbito (organização, cliente, projecto), mantidos por trigger |
| `StorageReconciliation` | Resultado de cada reconciliação diária |
| `Deliverable` | Estado, `publishedAt`, protecção, prazo e limite de downloads, libertação (`releasedAt`, quem, porquê), `purgeAt` (retenção, só aviso), `purgedAt` |
| `FileAccessLog` | Cada início, conclusão, recusa, download, verificação, movimento, eliminação. **Só de acrescentar** (trigger) |
| `LedgerEntry` + `app_project_balance(projectId)` | Saldo em dívida por moeda, a fonte da regra financeira (ADR-019) |
| Funções `scanner_claim`, `scanner_record`, `scanner_fail` | As únicas que o papel `versaostudio_scanner` executa |

**Chave do objecto:** `org/{organizationId}/files/{fileId}`. Opaca, gerada pelo servidor, sem nomes. Mover,
renomear ou mudar a categoria altera só a base (ADR-016 §2.3).

## 5. Fluxos

Rotas em `src/app/api/files/`; páginas em `src/app/admin/(painel)/ficheiros/` e `.../entregaveis/`. Em
todas: sessão, 2FA e organização resolvidos no servidor; `requirePermission`; filtro de posse na query;
nos POST, `Origin` da aplicação e `Sec-Fetch-Site: same-origin`; JSON estrito até 16 KiB (um campo a
mais dá 400).

### 5.1 Envio (ADR-016, ST-5)

```
browser ──POST /api/files/uploads { projectId, fileName, sizeBytes, mimeType, category, replacesFileId? }──▶ app
app: file:upload (own = projecto atribuído) → extensão e MIME na lista → tamanho ≤ máximo
     → FileObject PENDING (o trigger reserva a quota no projecto, cliente e organização) → UPLOAD_STARTED
app ──▶ { fileId, mode: single (≤ 32 MiB) | multipart (partes de 8 MiB), partCount }
browser ──POST /uploads/{id}/parts { parts: [{ n, md5 }] } (até 20)──▶ URLs PUT de 15 min, MD5 assinado
browser ──PUT parte n──▶ R2   (4 em paralelo; 2 em rede móvel ou ecrã táctil; um ficheiro de cada vez)
browser ──POST /uploads/{id}/complete { sha256 }──▶ app
app: ListParts (número, tamanhos, soma) → CompleteMultipartUpload (If-None-Match: *) → ETag recalculado
     → HeadObject (tamanho) → GetObject 64 KiB (assinatura do formato, §5.2)
     → COMPLETED, scanStatus PENDING (quota passa de reservada a usada) → UPLOAD_COMPLETED
```

- **Retoma:** `GET /api/files/uploads/{id}` devolve as partes recebidas com o ETag de cada uma; o browser
  só dá por enviada a parte com o mesmo MD5 local. Um URL expirado (403) é renovado sem recomeçar.
- **Só o autor** vê, continua, conclui ou cancela o seu envio; para os outros é 404.
- **Falha numa verificação da conclusão:** `DeleteObject`, `FAILED`, reserva libertada, `UPLOAD_REJECTED`
  e `AuditLog` WARNING.
- **Códigos:** 400, 401, 403, 404, 409, 413, 415, 422, 429, 503, 507 (quota, com o espaço livre).
- **Limites por utilizador:** 30 inícios, 120 pedidos de partes e 60 outros por minuto.

### 5.2 Tipo real

O servidor lê no máximo os primeiros 64 KiB e confirma que a assinatura corresponde à extensão. O MIME
guardado e enviado no download é o da extensão confirmada.

| Extensões | Assinatura |
|---|---|
| mp4, mov, m4a, heic | `ftyp` nos bytes 4–7 e marca compatível (`qt  `, `heic`/`heix`/`mif1`/`msf1`, `M4A `, `isom`/`mp41`/`mp42`/`avc1`/`iso*`) |
| wav | `RIFF`…`WAVE`, ou `RF64`/`BW64` |
| mp3 | `ID3`, ou sincronismo de trama MPEG |
| aac | ADTS, com ou sem `ID3` antes |
| jpg, jpeg | `FF D8 FF` |
| png | `89 50 4E 47 0D 0A 1A 0A` |
| webp | `RIFF`…`WEBP` |
| tiff | `II*\0`, `MM\0*` ou BigTIFF |
| pdf | `%PDF-` no primeiro KiB |
| zip | `PK\x03\x04` (ou `PK\x05\x06`) |
| mxf | Chave de partição SMPTE, admitindo *run-in* dentro dos 64 KiB |

### 5.3 Verificação no servidor (ADR-022 a ADR-026)

```
file-scanner ── scanner_claim() (SKIP LOCKED, um de cada vez) ──▶ GetObject em fluxo ──┬─▶ SHA-256
   (papel versaostudio_scanner, token R2 só de leitura)                                └─▶ clamd INSTREAM
   ZIP com «OK»: segunda leitura e inspecção do índice e do conteúdo (ADR-026)
             ◀── scanner_record() / scanner_fail()
```

| Resultado | Quando | Efeito |
|---|---|---|
| `CLEAN` «Verificado» | clamd «OK», SHA-256 igual e, num ZIP, aberto por inteiro | Descarrega-se e entrega-se |
| `BLOCKED` «Bloqueado» | Vírus, ou limites `MaxFiles`/`MaxRecursion`/`MaxScanTime` | Eliminado no mesmo instante (30 dias), sem restauro, `AuditLog` CRITICAL, alerta no `monitor.sh`. O nome da ameaça nunca aparece a um cliente |
| `CHECKSUM_MISMATCH` | SHA-256 ou tamanho diferentes do declarado | Bloqueado, sem eliminação automática e sem restauro |
| `NOT_SCANNED` «Não analisado» | Acima de 2 GB (só a equipa envia até 5 GB); limites de tamanho do clamd; ZIP que o clamd não abre por inteiro (ZIP64, cifrado, compressão desconhecida, ZIPs internos grandes; ADR-026 §2.2) | SHA-256 verificado. Do cliente: bloqueado até um OWNER o libertar (`file:release_unscanned`, ADR-024). Da equipa: a equipa descarrega com aviso; o cliente só depois de quem partilha confirmar (ADR-025) |
| `ERROR` | 3 tentativas falhadas (clamd ou R2 indisponíveis), a 5 min umas das outras | «Repetir a verificação» na biblioteca (`file:update`) |

- **Ordem da decisão:** vírus ganha; depois SHA-256 diferente; um erro do clamd repete, nunca dá
  `NOT_SCANNED` até 2 GB.
- **Tempos:** o verificador desiste ao fim de 120 s sem actividade enquanto envia; depois do fim do envio,
  espera 120 s + 250 ms por MiB (falha 21, `src/infra/storage/clamd.ts`). Medido: o clamd responde a
  1 GB ao fim de ~125 s. Uma reserva da fila expira ao fim de 2 h.
- **Com o clamd em baixo**, o verificador não reserva ficheiros (não gasta tentativas).
- **A base impõe:** um ficheiro nasce `PENDING`; o resultado grava-se uma vez; publicar ou associar a um
  entregável exige `CLEAN` ou `NOT_SCANNED` partilhável; a app não escreve nas colunas da verificação.
- **Os bytes não ficam no disco:** o SHA-256 é em memória; o clamd escreve um temporário que apaga
  (`verify.sh` confirma que o directório fica vazio).

### 5.4 Download (ADR-019)

```
browser ──GET /api/files/{id}/download──▶ app
app: file:download (own; cliente: o projecto é seu) → ficheiro COMPLETED, não eliminado (senão 404)
     → verificação: só CLEAN e NOT_SCANNED permitido (senão 409, antes da regra financeira)
     → cliente: entregável publicado, CLIENT_ONLY, no prazo (410) e no limite (403, contado por UPDATE condicional)
     → cliente e entregável protegido: saldo ≤ 0 em todas as moedas E factura/recibo emitido, ou libertado (senão 402)
     → URL GET de 5 min, attachment com o nome original → DOWNLOAD (sem o URL)
     → 302, Cache-Control: no-store, Referrer-Policy: no-referrer
```

- A equipa descarrega sem regra financeira e sem contagem, sempre com registo.
- O R2 valida a assinatura no início; um download longo continua depois dos 5 min. Retomar mais tarde pede
  um URL novo, e com ele a regra outra vez.
- `downloadLimit` conta URLs emitidos, não downloads concluídos (o R2 não o diz).
- Limite: 60 downloads por minuto por utilizador.

### 5.5 Biblioteca (ADR-021)

| Página | O quê | Permissão |
|---|---|---|
| `/admin/ficheiros` | A versão mais recente de cada ficheiro; filtros; separador «Eliminados»; 50 por página | `file:read` |
| `/admin/ficheiros/{id}` | Detalhe, etiqueta da verificação, download, nova versão, renomear, categoria, mover, eliminar, restaurar, eliminação definitiva, versões, histórico | `file:read` e a de cada acção |
| `/admin/ficheiros/enviar` | Envio; com `?versao={id}`, nova versão | `file:upload` (+ `file:update`) |
| `/admin/ficheiros/categorias` | Criar, renomear, desactivar | `file_category:manage` |

| Operação | Regra |
|---|---|
| Nova versão | Número calculado no servidor; herda projecto e categoria |
| Mover | Grupo inteiro, só para um projecto do mesmo cliente; recusado se alguma versão estiver num entregável; a quota passa para o destino |
| Eliminar | `file:delete`; restaura-se até `purgeAt` (+30 dias); continua na quota; recusado num entregável publicado |
| Eliminação definitiva | `file:purge` (só OWNER) com o nome escrito, ou automática aos 30 dias. Base primeiro (`purgeRequestedAt`, irreversível), R2 depois (`storage-cleanup.sh`), `purgedAt` no fim; a linha fica |

Com âmbito `own`, tudo filtra pelos projectos atribuídos; o resto é 404. 60 alterações por minuto por
utilizador.

### 5.6 Entregáveis (ADR-027, ADR-028)

| Acção | Quando | Permissão | Auditoria |
|---|---|---|---|
| Lista e detalhe (`/admin/entregaveis`) | Sempre; os eliminados só com o filtro «Eliminado» | `deliverable:read` | — |
| «Retirar do cliente» | Entregável com o cliente → `ARCHIVED`; `publishedAt` fica | `deliverable:publish` | WARNING |
| «Tirar do entregável» | Só fora do cliente; o ficheiro fica na biblioteca | `deliverable:publish` | WARNING |
| «Eliminar» (título escrito) | Nunca publicado e sem acessos: a linha apaga-se. Os outros: `PURGED`, ficheiros eliminados com 30 dias de restauro | `deliverable:delete` | CRITICAL |
| «Libertar ao cliente» / «Revogar» | Protegido, não eliminado; justificação de 10 a 500 caracteres; nada financeiro muda | `deliverable:release` | CRITICAL, com o saldo |
| Data de retenção | Um dia de Luanda, depois de hoje, até 10 anos. **Não elimina nada:** no dia mostra «Retenção vencida» e quem tem `deliverable:delete` decide | `deliverable:delete` | WARNING |

- O que o cliente vê agora aparece a toda a equipa sem valores («Bloqueado: pagamento pendente»); o saldo
  e a factura só a quem tem `ledger:read`.
- O store bloqueia a linha, escreve condicionado ao estado lido e grava `AuditLog` e `FileAccessLog` na
  mesma transacção. 30 alterações por minuto por utilizador.
- Criar entregáveis e associar-lhes ficheiros pelo ecrã fica para a fase do portal.

### 5.7 Tarefas agendadas

| Quando (o servidor está em UTC; Luanda = UTC+1) | Tarefa | Faz |
|---|---|---|
| A cada 5 min | `deploy/monitor.sh` | Alertas em `alerts.log`: ocupação do R2 ≥ 8 GB, ficheiro bloqueado novo (CRÍTICO), ficheiros por verificar há mais de 30 min, ficheiros em ERROR, antivírus sem resposta ou assinaturas antigas, limpeza sem concluir há 3 h; e os do servidor (disco, RAM, carga, contentores) |
| Aos :20 de cada hora | `deploy/storage-cleanup.sh` | Aborta envios com mais de 24 h; elimina do R2 o que tem eliminação definitiva pedida ou `purgeAt` vencido |
| 04:30 UTC (05:30 em Luanda) | `deploy/storage-reconcile.sh` | Compara cada prefixo `org/{id}/` com a base: órfãos, em falta, tamanhos, envios abandonados, contadores. Reporta, não corrige |
| Contínuo | `file-scanner` | A fila da verificação; batimento a cada 15 s para o healthcheck |
| 12 vezes por dia | `freshclam` (no contentor `clamav`) | Assinaturas novas; o clamd recarrega-as (`SelfCheck` de hora a hora); o `verify.sh` exige menos de 3 dias |

## 6. Autorização

Matriz única em [`security/rbac.md`](security/rbac.md). Resumo:

| Permissão | Quem |
|---|---|
| `file:read`, `file:upload`, `file:download` | OWNER, ADMIN, PRODUCER em tudo; fotógrafo, videógrafo, editor e STAFF só nos projectos atribuídos. `file:upload` também CONTENT_MANAGER; `file:download` também o CLIENT no que é seu |
| `file:update` | OWNER, ADMIN, PRODUCER |
| `file:delete`, `file_category:manage` | OWNER, ADMIN |
| `file:purge`, `file:release_unscanned` | OWNER |
| `deliverable:read` | OWNER, ADMIN, PRODUCER; atribuídos; CLIENT no que é seu |
| `deliverable:publish` | OWNER, ADMIN, PRODUCER |
| `deliverable:delete` | OWNER, ADMIN |
| `deliverable:release` | OWNER, FINANCE_MANAGER (o FINANCE_MANAGER não tem `deliverable:read`: na página, só o OWNER liberta) |

O CLIENT não tem `file:upload`; quando o tiver, o máximo por ficheiro dele é 2 GB (o limite do
antivírus), imposto no domínio. A posse é verificada na query, nunca com `if (role === …)`.

## 7. Quotas e consumo

### 7.1 Limites (`StoragePolicy`, editáveis com `org:update` e auditoria)

| Limite | Por omissão |
|---|---|
| Tamanho máximo por ficheiro | 5 GB da equipa; 2 GB de um cliente |
| Quota por projecto | 20 GB |
| Quota por cliente e por organização | Sem limite (configurável) |
| Alerta de ocupação da conta R2 | 8 GB (não bloqueia; custo acima de 10 GB aceite a 17/11) |
| Tipos | mp4, mov, mxf, wav, mp3, m4a, aac, jpg, jpeg, png, webp, tiff, heic, pdf, zip (no painel só se reduz) |
| Parte do multipart | 8 MiB; envio único até 32 MiB |

### 7.2 Reserva

A quota conta `usedBytes + reservedBytes`. Um trigger de `FileObject` acerta os contadores na transacção de
cada INSERT, UPDATE e DELETE, bloqueando as linhas de projecto, cliente e organização sempre por esta
ordem. Oito envios simultâneos de 3 GB numa quota de 20 GB: passam 6. A eliminação lógica continua a
ocupar; só `purgedAt` liberta.

### 7.3 Ocupação e reconciliação

- O `monitor.sh` soma a ocupação de todas as organizações e do bucket das cópias e avisa aos 8 GB; o painel
  `/admin/armazenamento` mostra a da organização ao OWNER.
- A reconciliação diária grava em `StorageReconciliation` e, com divergências, escreve
  `AVISO armazenamento` em `alerts.log`.

## 8. Segurança

- **Credenciais:** `R2_FILES_*` só no servidor (`shared/app.env`, 600, e um segredo Docker para a chave).
  O verificador tem token próprio, só de leitura. Nada em `NEXT_PUBLIC_*`; o bundle é verificado no CI
  (`deploy/checks/bundle-secrets.sh`). Variáveis em [`environment-variables.md`](operations/environment-variables.md).
- **Registos:** nunca um URL assinado, uma chave ou uma credencial (`tests/db/no-secrets.test.ts`; o
  `verify.sh` procura `X-Amz-*` nos registos de 24 h).
- **Abuso:** ids de outra organização ou cliente dão 404 sem efeito; cursores e pesquisa manipulados,
  URL expirado e chave trocada são recusados (`tests/db/abuse.test.ts`).
- **CSP** do Nginx com `connect-src 'self' https://<conta>.r2.cloudflarestorage.com`; CORS do bucket só
  para `versaodigitallda.com` e `www`.
- **VPS:** camada gravável dos contentores vazia, `/tmp` sem ficheiros grandes, temporários do clamd
  vazios (`verify.sh`, ST-8.4).

## 9. Custos

Preços de 17/11 (classe Standard; saída gratuita). Uso a 23/11: **0 B** no bucket da aplicação.

| Ocupação total | Por mês |
|---|---|
| Até 10 GB | 0 USD (plano gratuito, conta inteira) |
| 100 GB | ≈ 1,35 USD |
| 500 GB | ≈ 7,35 USD |
| 1 TB | ≈ 15 USD |

- Um ficheiro de 5 GB em partes de 8 MiB gasta cerca de 600 operações de classe A; o plano gratuito tem
  1 milhão por mês.
- O verificador lê cada ficheiro uma vez do R2 (duas nos ZIPs): operações de classe B e saída gratuitas.
- **Infrequent Access** não é usado (fase 8, D6): reavaliar com 3 meses de uso real.
- Sem fornecedores novos: o ClamAV corre na CPX32 que já existe.

## 10. Capacidade

Medições da fase 9 em [`operations/capacity.md`](operations/capacity.md): o envio é limitado pela ligação de
quem envia (cerca de 0,56 MB/s a 4,5 Mbit/s); o SHA-256 de 4,9 GB leva 121 s no verificador; a resposta do
clamd a 1 GB leva cerca de 125 s. O verificador tem 256 MiB e o clamd 1750 MiB de memória.

## 11. Limites conhecidos

| Limite | Onde está decidido |
|---|---|
| O ClamAV 1.4.7 não abre ZIP64 nem ZIPs cifrados; o 1.5.4 detecta 2 de 4 variantes. A inspecção própria mantém-se | ADR-026; fase 9, D7 |
| Acima de 2 GB não há análise antivírus, só SHA-256 | ADR-022 D2 |
| A data de retenção não elimina; não há aviso por e-mail | ADR-028 §1.2; [relatório de entrega](release/storage-r2-entrega.md) |
| O FINANCE_MANAGER não usa o ecrã de entregáveis | ADR-027 §1.5 |
| Sem ecrã para criar entregáveis nem associar ficheiros; o portal do cliente não existe ainda | Fase do portal |
| As linhas eliminadas ficam na base (registos só de acrescentar com FK RESTRICT) | ADR-021, ADR-027 |

## 12. Referências à numeração anterior

O código e os testes citam este documento como «ARQ §…» com a numeração do desenho de 17/11. Essa versão
está no git (`git show 88faca4:docs/STORAGE-ARCHITECTURE.md`). Correspondência:

| Antes | O quê | Agora |
|---|---|---|
| §3 | Factos do R2 | §3 |
| §4 | Modelo de dados e chave | §4 |
| §5.1, §5.2, §5.3 | Iniciar, enviar as partes, concluir | §5.1 |
| §5.4 | Tipo real | §5.2 |
| §5.5 | Download | §5.4 |
| §5.6 | Cancelar, abandonar, eliminar | §5.1 (cancelar), §5.5 (eliminar), §5.7 (limpeza) |
| §5.7 a §5.10 | Implementado nas fases 5 a 8 | §5.1 a §5.5 |
| §6, §6.1, §6.2, §6.3 | Quotas, limites, reserva, reconciliação | §7, §7.1, §7.2, §7.3 |
| §7 | Autorização | §6 |
| §8 | Custos | §9 |
| §9 | Segurança, limites de frequência | §8 e os limites em cada fluxo do §5 |
