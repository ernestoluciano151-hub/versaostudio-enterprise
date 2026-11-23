# Plano de tarefas — Armazenamento audiovisual no Cloudflare R2

**Estado do módulo:** 🟢 **FECHADO, em produção, fases 1 a 10 executadas** (23/11/2026); fecho aprovado pelo responsável a 23/11 («Approve both»)
([relatório de entrega](../release/storage-r2-entrega.md)). Desbloqueado a 2026-11-17. Os 4 pré-requisitos estão cumpridos: Etapa 6
aprovada (ST-0.1), bucket da aplicação (ST-0.2), fonte do estado financeiro (ST-0.3) e limites, incluindo
o custo acima dos 10 GB (ST-0.4). Os testes contra o bucket real precisam das 4 variáveis `R2_FILES_*`
no servidor (§2.1, pendência P-3 do responsável); até lá testa-se contra um S3 descartável (MinIO).

**Política:** secção 13 das instruções do responsável (2026-11-16) · [ADR-005](../adr/ADR-005-cloudflare-r2.md) ·
[ADR-015](../adr/ADR-015-sem-vercel.md) · [capacity.md](../operations/capacity.md).
**Gate de qualidade:** Etapa 9 em [`QUALITY-ASSURANCE.md`](../QUALITY-ASSURANCE.md) («Uploads e downloads validados»).

**Estados:**
- PENDENTE · BLOQUEADO (dependência ou autorização em falta) · EM EXECUÇÃO · CONCLUÍDO (só com
  evidência) · NECESSITA DE APROVAÇÃO.
- Um teste que não correu nunca conta como aprovado.

**Prioridades:**
- **P0:** segurança, isolamento e dinheiro;
- **P1:** funcionalidade central;
- **P2:** gestão e optimização.

---

## 1. Auditoria inicial (2026-11-16, só leitura)

| Área | Estado real | Consequência para o plano |
|---|---|---|
| Código R2/S3 na aplicação | **Nenhum.** O R2 só é usado pelas cópias de segurança (`deploy/backup.sh`, rclone, bucket `versaostudio-backups`, token só desse bucket) | Integração nova (ST-2.x). Não há nada duplicado para retirar |
| Modelos | `Deliverable`, `FileObject` e `FileAccessLog` existem, com `organizationId`, FK compostas e **RLS forçada** (ADR-013). `FileObject.storageKey` é único, `checksumSha256` é opcional e `sizeBytes` é BigInt | Base reaproveitável; acrescentar sem apagar |
| O que falta nos modelos | `FileObject`: sem `projectId`/`clientId` próprios (só pelo entregável, opcional), sem estado do upload, sem id de multipart nem partes, sem categoria (só `FileKind` com 7 valores), sem versão, sem classe de armazenamento ou retenção. Não há quotas nem registo de consumo. `FileAction` não tem eventos de upload | ST-3.x (migração aditiva) e ST-4.x |
| Regra financeira | `src/domain/delivery/download-policy.ts`: `financialStatus === "PAGO"` **e** saldo 0, com testes. `Project.financialStatus` e `Project.balanceMinor` existem, e há um CHECK «PAGO só com saldo 0» | Reaproveitar. **Risco:** `balanceMinor` do projecto não está ligado às faturas nem ao livro-razão (ADR-013). É preciso decidir a fonte oficial (ST-0.3) |
| Permissões | A regra de download refere `delivery:download`, que **não existe** no catálogo. O `rbac.md` tem `file:upload`, `file:download`, `file:delete` e `deliverable:*` | Alinhar com `file:download` (ST-6.2), depois da Etapa 6. **Feito a 19/11:** `delivery:download` já não existe no código |
| Autenticação e actor | Por concluir (Etapa 6 em curso, pausada) | **Bloqueia** todos os endpoints (ST-0.1) |
| Nginx | `client_max_body_size 5m`: a VPS já recusa corpos grandes | Mantém-se: os ficheiros não passam pela VPS (§13.2) |
| Disco | 152 GB reais (o responsável indicou 120 GB), 131 GB livres. Nenhum ficheiro de cliente na VPS | Os ficheiros pesados nunca entram em volumes Docker (ST-8.4) |
| Documentação | ADR-005 (dois buckets: privado para entregas, público para o site) e `environment-variables.md` (variáveis `R2_*`) | Coerente com a política; actualizar na fase 10 |

---

## 2. Pré-requisitos (antes da fase 2)

| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-0.1 | Etapa 6 aprovada: actor no servidor, `requirePermission` e organização activa | P0 | — | **CONCLUÍDO** (Etapa 6 aprovada pelo responsável a 2026-11-17) | Gate 6 aprovado pelo responsável **depois** de implementado e testado |
| ST-0.2 | **Responsável:** bucket privado para a aplicação (ex.: `versaostudio-files`), separado do das cópias. Token R2 com «Object Read & Write» **só nesse bucket**. CORS só para `https://versaodigitallda.com` (PUT/GET, cabeçalho `ETag` exposto). Regra de ciclo de vida que aborta multipart incompletos ao fim de 7 dias | P0 | — | **FEITO pelo responsável** (2026-11-16); credenciais a colocar pelo responsável no servidor (§2.1) | Configuração verificada pelo `verify.sh`: escrita e leitura no bucket novo; recusa no das cópias; CORS de outra origem recusado |
| ST-0.3 | Decidir a fonte oficial do estado financeiro de um projecto | P0 | — | **DECIDIDO** (§2.2) | Decisão em ADR; teste que prova que o saldo usado no download é o mesmo do livro-razão |
| ST-0.4 | Valores por omissão das quotas (organização, cliente, projecto), tamanho máximo por ficheiro e tipos permitidos | P1 | — | **DECIDIDO** (§2.3), incluindo o custo acima dos 10 GB (2026-11-17) | Valores registados no ADR do módulo |

### 2.1 Bucket da aplicação (ST-0.2, feito pelo responsável)

| Item | Configuração |
|---|---|
| Bucket | `versaostudio-app`: privado, sem URL público nem domínio, Europa Ocidental (WEUR), sem jurisdição UE. Separado de `versaostudio-backups` |
| Token | `versaostudio-app-rw`: Object Read & Write só neste bucket, sem expiração. Rodado a 17/11 para `versaostudio-app-rw-2026-11` ([environment-variables.md §4.1](../operations/environment-variables.md)) |
| CORS | Origens: `https://versaodigitallda.com` e `https://www.versaodigitallda.com`. Métodos: GET, PUT, POST, HEAD. Cabeçalhos: todos. Expõe `ETag`. `max-age` 3600 |
| Multipart incompletos | Regra por omissão do R2 («Default Multipart Abort Rule», 7 dias), activa. Não se criou outra |

**Credenciais:** o responsável coloca-as directamente no servidor, em `/opt/versaostudio/shared/app.env`
(600). Nunca vão para o repositório nem para o chat. Nomes:

```
R2_FILES_ENDPOINT=https://<id-da-conta>.r2.cloudflarestorage.com
R2_FILES_BUCKET=versaostudio-app
R2_FILES_ACCESS_KEY_ID=<do token versaostudio-app-rw>
R2_FILES_SECRET_ACCESS_KEY=<do token versaostudio-app-rw>
```

A aplicação lê-as desde a ST-2.1 (validação no arranque, [environment-variables.md §2.1](../operations/environment-variables.md)).
O `verify.sh` confirma, sem mostrar valores: 600 `deploy`, as 4 ou nenhuma, bucket e chave diferentes
dos das cópias, endpoint `https://`. Provado no bucket real (17/11): o token não lê nem escreve no bucket
das cópias.

### 2.2 Fonte do estado financeiro (ST-0.3, decisão do responsável)

- **O livro-razão (`LedgerEntry`) é a única fonte de verdade.** Facturas e pagamentos geram
  lançamentos **por projecto**. O saldo de um projecto é sempre **calculado** a partir desses
  lançamentos e nunca é editado à mão.
- **O download só é libertado com saldo em dívida ≤ 0.** Aprovado com o ADR-016 §2.8 (17/11): para clientes, exige também pelo menos uma factura emitida e não anulada no projecto (sem ela o saldo é 0 antes de qualquer cobrança); a equipa não é bloqueada pelo saldo.
- A permissão é **`file:download`**, que já existe. A referência a `delivery:download` em
  `src/domain/delivery/download-policy.ts` sai (ST-6.2).

**O que isto exige do schema (confirmado no schema real):**
- **`LedgerEntry` não tem `projectId`.** Só tem `invoiceId`, e `Invoice.projectId` é opcional. Os
  pagamentos sem factura (só com `clientId`) não chegam a nenhum projecto.
- **Na ST-6.1:**
  - migração **aditiva** que acrescenta `LedgerEntry.projectId` (FK composta com a organização);
  - restrição na base: quando há `invoiceId`, o `projectId` é igual ao da factura;
  - backfill a partir das facturas.
- **Função na base** que devolve o saldo do projecto, por moeda: soma dos débitos menos a soma
  dos créditos. O download exige **saldo ≤ 0 em todas as moedas**.
- **`Project.balanceMinor` e `Project.financialStatus` deixam de ser fonte.**
  - Na ST-6.1 decide-se entre removê-los (migração com autorização, porque é destrutiva) ou
    mantê-los só como cópia actualizada por trigger. Em nenhum caso a aplicação os escreve.
  - **Decidido a 19/11 ([ADR-019](../adr/ADR-019-download-livro-razao-e-csp.md) §2.1):** ficam na
    tabela, congelados. A aplicação perde `INSERT`/`UPDATE` nas duas colunas; nenhum trigger os
    mantém e nenhum código os lê. Removê-los fica proposto, com autorização.
  - Teste: um `UPDATE` directo é recusado.
- **A regra de download** (`isSettled`) passa a receber o saldo calculado, não o
  `financialStatus` guardado.

### 2.3 Limites por omissão (ST-0.4, decisão do responsável)

Todos configuráveis pelo administrador. As alterações ficam em `AuditLog`.

| Limite | Valor |
|---|---|
| Tamanho máximo por ficheiro | 5 GB |
| Quota por projecto | 20 GB |
| Alerta de ocupação do bucket | 8 GB |
| Tipos permitidos | `mp4`, `mov`, `mxf`, `wav`, `mp3`, `m4a`, `aac`, `jpg`, `jpeg`, `png`, `webp`, `tiff`, `heic`, `pdf`, `zip`. **Tudo o resto é recusado** |
| Validação | Extensão **e** tipo real do ficheiro |

**Como se valida o tipo real.** O upload vai directo do browser para o R2, por isso o servidor não
vê o ficheiro durante o envio:
1. **Antes do upload:** extensão e MIME declarado (lista acima).
2. **Depois do upload, antes de `COMPLETED`:** o backend lê os primeiros bytes do objecto com um
   GET parcial e confirma a assinatura do formato. Exemplos: `ftyp` para MP4, MOV, M4A e HEIC;
   `RIFF…WAVE`; `%PDF`; `PK`; cabeçalhos JPEG, PNG, WebP e TIFF; a chave de partição do MXF; ADTS
   ou ID3 para AAC e MP3.
3. Se não coincidir, o objecto é apagado, o registo fica `FAILED` e fica um alerta na auditoria.

**Custo — decidido pelo responsável (2026-11-17): aceita custos acima dos 10 GB.** O plano gratuito do R2 tem 10 GB de armazenamento (a página de preços não diz «por conta»; assume-se que sim), e
as cópias cifradas usam o mesmo espaço. Uma quota de 20 GB por projecto permite ultrapassar os
10 GB com um só projecto. A partir daí o R2 cobra por GB e por mês. O alerta dos 8 GB avisa mas
não impede.

**Decisão:** sem tecto global que bloqueie uploads. O R2 cobra o que passar dos 10 GB da conta;
o alerta dos 8 GB avisa o responsável antes de começar a cobrança. A quota de 20 GB por projecto e o
máximo de 5 GB por ficheiro continuam a limitar cada projecto. Opção rejeitada: tecto de 9,5 GB, que
pararia os uploads de todos os clientes ao chegar ao limite gratuito.

## 3. Tarefas

### Fase 1 — Auditoria e planeamento
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-1.1 | Auditar a arquitectura actual | P0 | — | **CONCLUÍDO** | §1 deste documento; nenhuma alteração feita |
| ST-1.2 | `docs/STORAGE-ARCHITECTURE.md`: responsabilidades VPS/Postgres/Redis/R2, fluxos de upload, download, autorização e eliminação, custos e controlo de consumo. ADR-016 com as decisões de ST-0.3 e ST-0.4 | P0 | ST-0.3, ST-0.4 | **CONCLUÍDO** (aprovados pelo responsável a 2026-11-17: [ARQ](../STORAGE-ARCHITECTURE.md), [ADR-016](../adr/ADR-016-armazenamento-r2.md)) | Revisto e aprovado pelo responsável |

### Fase 2 — Integração S3 com o R2
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-2.1 | Serviço R2 único em `src/infra/storage/`, com AWS SDK S3 (versão exacta, ≥ 2 semanas de publicação), endpoint, bucket e timeouts. Configuração validada no arranque (Zod) e porta em `application/` | P0 | ST-0.2 | **CONCLUÍDO** (17/11) — local 14/14; bucket real 12/12 ([prova](../operations/r2-real-bucket-proof.md)) | Testes de ligação contra um S3 descartável e contra o bucket real; erros e timeouts testados. **Provar no bucket real** (ADR-016 §5.1): `Content-Length` e `Content-MD5` assinados são impostos; `UploadPart` por URL pré-assinado funciona. *Local:* `tests/db/storage.test.ts`, 14 testes contra o Versity S3 Gateway v1.10.0 (o MinIO deixou de publicar imagens), estáveis em 15 execuções seguidas. *Nota:* um corpo grande recusado pode chegar ao cliente como ligação fechada (ECONNRESET) em vez de 403; o cliente trata as duas como falha da parte (ST-5.3) |
| ST-2.2 | Credenciais só em `shared/app.env` (600). Nunca em `NEXT_PUBLIC_*`, nunca no repositório. Procedimento de rotação | P0 | ST-2.1 | **CONCLUÍDO** (17/11) — bundle limpo no CI; `verify.sh` 68/0; rotação ensaiada: token novo, prova real 12/12 antes e depois de revogar o antigo | Teste: o bundle do cliente não contém as variáveis R2 (`deploy/checks/bundle-secrets.sh` no CI, com canários); `verify.sh` confirma permissões; rotação ensaiada ([environment-variables.md §4.1](../operations/environment-variables.md)) |

### Fase 3 — Modelo de dados e metadados
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-3.1 | Migração **aditiva** em `FileObject`: `projectId`, `clientId`, categoria, estado do upload (`PENDING`/`UPLOADING`/`COMPLETED`/`ABORTED`/`FAILED`), id do multipart, quem enviou, versão, disponibilidade, classe de armazenamento e retenção. `checksumSha256` obrigatório quando `COMPLETED`. Novos `FileAction` (upload iniciado, concluído, abortado; acesso negado) | P0 | ST-1.2 | **CONCLUÍDO** (18/11) — migração `20261118090000_ficheiros_st3` em produção (`a512f55`); 27 testes da base, teste de mutação; [003-ficheiros-st3.md](../migrations/003-ficheiros-st3.md) | `prisma migrate diff` vazio; detector de migrações sem bloqueio; restauro mantém tudo (`restore-test.sh`) |
| ST-3.2 | Isolamento: RLS nas tabelas novas, FK compostas, índices (organização+projecto, estado, categoria, data) | P0 | ST-3.1 | **CONCLUÍDO** (18/11) — migração `20261118090000_ficheiros_st3` em produção (`a512f55`); 27 testes da base, teste de mutação; [003-ficheiros-st3.md](../migrations/003-ficheiros-st3.md) | Testes com 2 organizações: leitura, escrita e referência cruzadas recusadas; teste de mutação |

### Fase 4 — Quotas e consumo
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-4.1 | Quotas por organização. O consumo é reservado no início do upload, numa transacção com bloqueio da linha, para que uploads simultâneos não passem o limite. Alterações auditadas | P0 | ST-3.2, ST-0.4 | **CONCLUÍDO** (19/11) — reserva no INSERT, por trigger, com as linhas bloqueadas; 8 × 3 GB em 20 GB → 6; teste de mutação; alterações da política auditadas; [004-quotas-st4.md](../migrations/004-quotas-st4.md) | Teste de concorrência: N uploads simultâneos nunca ultrapassam a quota |
| ST-4.2 | Quotas por cliente | P1 | ST-4.1 | **CONCLUÍDO** (19/11) — mesmo trigger, ao nível do cliente; [004-quotas-st4.md](../migrations/004-quotas-st4.md) | Igual a 4.1, ao nível do cliente |
| ST-4.3 | Quotas por projecto e consumo por categoria; consistência ao mover ou eliminar | P1 | ST-4.1 | **CONCLUÍDO** (19/11) — projecto, categoria; mover e eliminar mantêm as somas (`app_storage_usage_drift()` vazio); [004-quotas-st4.md](../migrations/004-quotas-st4.md) | Mover e eliminar mantêm as somas iguais à soma dos ficheiros |
| ST-4.4 | Painel de armazenamento (§13.8 da política) e reconciliação periódica (base ↔ objectos no R2) | P2 | ST-4.3 | **CONCLUÍDO** (19/11) — `/admin/armazenamento`; reconciliação diária (`deploy/storage-reconcile.sh`) com 6 divergências provocadas num S3 descartável; [004-quotas-st4.md](../migrations/004-quotas-st4.md) | A reconciliação encontra objectos órfãos e registos sem objecto, num teste com divergências provocadas |

### Fase 5 — Uploads directos e multipart
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-5.1 | Upload directo: o backend valida actor, permissão `file:upload`, organização, projecto e quota. Gera a chave (opaca, `org/{org}/files/{id}`, ADR-016 §2.3; o cliente nunca a escolhe) e um URL PUT curto. Confirma com `HeadObject` (tamanho e ETag) e a assinatura do formato; SHA-256 declarado pelo browser (ADR-016 §2.5) | P0 | ST-4.1 | **CONCLUÍDO** (19/11) — rotas `/api/files/uploads`, chave gerada no servidor, conclusão com `HeadObject`, ETag e assinatura do formato; `uploads.test.ts`; bucket real ([prova](../operations/r2-real-bucket-proof.md) 13 e 15); [ARQ §5.7](../STORAGE-ARCHITECTURE.md) | Testes: upload pequeno; chave escolhida pelo cliente recusada; tamanho ou checksum diferentes rejeitados; o ficheiro não passa pela VPS (logs do Nginx e tráfego) |
| ST-5.2 | Multipart: iniciar, URLs por parte, paralelismo limitado, retoma (`ListParts`), cancelamento (`AbortMultipartUpload`), conclusão só no backend, limpeza dos incompletos | P1 | ST-5.1 | **CONCLUÍDO** (19/11) — lotes de 20 URLs, retoma por `ListParts` com ETag, cancelamento, limpeza horária dos abandonados (`deploy/storage-cleanup.sh`); 4,5 GB interrompido e retomado; bucket real (prova 14 e 16) | Testes: ficheiro de vários GB, interrupção e retoma, cancelamento, parte corrompida, limpeza |
| ST-5.3 | Interface de upload: arrastar e largar, progresso, velocidade, cancelar, retomar, erros (mobile-first, 3G) | P1 | ST-5.2 | **CONCLUÍDO** (validado na fase 9: Playwright nos três tamanhos e envios reais de 4,9 GB e 3 × 1 GB em produção) — antes: **IMPLEMENTADO, validação parcial** (20/11) — `/admin/ficheiros/enviar`; motor testado em Node (paralelismo, retoma, falhas de rede, parte corrompida); o responsável reportou o teste em desktop, tablet e telemóvel como bem sucedido a 20/11 («teste feito com sucesso, tudo certo»), mas a produção tem 0 clientes, 0 projectos e 0 ficheiros e nenhuma alteração de categorias no `AuditLog`: ficaram validadas as páginas, não os fluxos com ficheiros (envio, nova versão, mover, eliminar, categorias). Falta um envio real com sessão (precisa de um cliente e de um projecto reais) | Testado em desktop, tablet e telemóvel; rede lenta simulada |

### Fase 6 — Controlo financeiro dos downloads
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-6.1 | Regras financeiras oficiais a partir do schema real (§2.2): `LedgerEntry.projectId` (aditiva + backfill + restrição), função de saldo por moeda, `Project.balanceMinor`/`financialStatus` sem escrita pela aplicação | P0 | ST-0.3 | **CONCLUÍDO** (19/11) — migração `20261119180000_download_st6` ([005](../migrations/005-download-st6.md)), trigger do projecto do movimento, `app_project_balance`, privilégios por coluna; `downloads.test.ts` | Teste: saldo do download = soma do livro-razão; pagamento, estorno e nota de crédito mudam o saldo; `UPDATE` manual do saldo recusado |
| ST-6.2 | Download: actor → `file:download` → organização, projecto e posse → entregável do projecto → saldo **calculado no servidor a partir do livro-razão** (≤ 0 em todas as moedas) → URL GET curto → `FileAccessLog`. Corrigir a permissão `delivery:download` para `file:download` | P0 | ST-6.1, ST-5.1 | **CONCLUÍDO** (19/11) — `GET /api/files/{id}/download` (302, URL de 5 min), `src/application/storage/download.ts`, `file:download`; CSP no Nginx com o R2 em `connect-src` ([ADR-019](../adr/ADR-019-download-livro-razao-e-csp.md) §3). Cliente provado só com actores de teste: não há portal. **Requisito do portal** ([ADR-025](../adr/ADR-025-partilha-nao-analisado-e-rollback.md) §2.3): junto do download de um `NOT_SCANNED`, mostrar ao cliente o aviso `clientNotScannedNotice()` | Testes: sem pagamento → 402/negado; outra organização → 404; URL expirado → recusado; chamada directa à API sem sessão → recusada |
| ST-6.3 | Excepções: pré-visualizações (`isProtected=false`) e libertação administrativa com justificação, `AuditLog` CRITICAL e sem tocar nos registos financeiros | P1 | ST-6.2 | **CONCLUÍDO** (21/11, interface em `/admin/entregaveis` pelo [ADR-028](../adr/ADR-028-libertacao-e-retencao-dos-entregaveis.md), `7d1c887`; validada em produção a 21/11) — antes: **IMPLEMENTADO, sem interface** (19/11) — `deliverable:release` (OWNER e FINANCE_MANAGER), `releaseDeliverable`/`revokeRelease` com `AuditLog` CRITICAL; o botão fica para a página de entregáveis | Testes de tentativa de contorno |

### Fase 7 — Biblioteca de ficheiros
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-7.1 | Biblioteca: filtros por cliente, projecto, categoria, data, tipo e tamanho; pesquisa; detalhe; histórico | P1 | ST-5.1 | **CONCLUÍDO** (validado na fase 9: biblioteca no Playwright e nos fluxos «[TESTE]» do responsável) — antes: **IMPLEMENTADO, validação parcial** (20/11) — `/admin/ficheiros` com filtros no URL (cliente, projecto, categoria, tipo, datas, tamanho, nome), 50 por página por cursor, eliminados à parte; detalhe e histórico (`FileAccessLog`); âmbito «own» para PHO/VID/EDT/STF; `library.test.ts`; [ARQ §5.9](../STORAGE-ARCHITECTURE.md); o responsável reportou o teste em desktop, tablet e telemóvel como bem sucedido a 20/11 («teste feito com sucesso, tudo certo»), mas a produção tem 0 clientes, 0 projectos e 0 ficheiros e nenhuma alteração de categorias no `AuditLog`: ficaram validadas as páginas, não os fluxos com ficheiros (envio, nova versão, mover, eliminar, categorias) | Testes funcionais e de isolamento |
| ST-7.2 | Categorias configuráveis (4K/6K/8K, ProRes, RAW, MP4, verticais, WAV, podcasts, documentos, arquivo) | P2 | ST-3.1 | **CONCLUÍDO** (20/11) — 11 iniciais por organização (migração e trigger), `/admin/ficheiros/categorias` com `file_category:manage`; nunca se apagam, desactivam-se. Página aberta pelo responsável (20/11); criar, renomear e desactivar não exercitados em produção | Categorias validadas no servidor |
| ST-7.3 | Renomear (metadados), mover entre projectos (permissões e quotas), versões, eliminação lógica e definitiva autorizada | P1 | ST-4.3 | **CONCLUÍDO** (20/11) — renomear (só metadado), mover só no mesmo cliente e dentro da quota, versões por `replacesFileId`, eliminação lógica com restauro 30 dias, definitiva por `file:purge` (OWNER, nome escrito) ou automática na tarefa horária; `AuditLog` e `FileAccessLog` em cada passo; [ADR-021](../adr/ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md); bucket real 17/17. Fluxos com ficheiros não exercitados em produção (0 ficheiros) | Eliminação definitiva só com permissão e confirmação; histórico completo |

### Fase 8 — Segurança, auditoria e retenção

> **Aprovada a 20/11 («Aprovo D1–D6»):** [`storage-fase-8-proposta.md`](storage-fase-8-proposta.md). Decisões em [ADR-022](../adr/ADR-022-verificacao-de-ficheiros-clamav.md). **Em produção desde 20/11 (`0605f74`) e validada na fase 9.**

| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-8.1 | Bucket privado; chaves opacas; MIME, extensão e tamanho validados; limites de frequência nos endpoints | P0 | ST-5.1 | **CONCLUÍDO** (provado de novo na fase 9; em produção em `e5ee27c`, `verify.sh` 135/0) — antes: **IMPLEMENTADO, em produção** (20/11, `0605f74`, `verify.sh` 126/0) — `tests/db/abuse.test.ts` (ids de outra organização e de outro cliente → 404 sem mudar nada, cursor e pesquisa manipulados, contrato do envio, 60 alterações por minuto na biblioteca no Redis real, GET sem assinatura, URL expirado e chave trocada → 403); o resto já tinha teste (lista no cabeçalho do ficheiro) | Testes de abuso e de ficheiros inválidos |
| ST-8.2 | Auditoria de uploads, downloads, eliminações, quotas e permissões. **Nunca registar URLs assinados completos nem credenciais** | P0 | ST-5.1 | **CONCLUÍDO** (provado de novo na fase 9; em produção em `e5ee27c`, `verify.sh` 135/0) — antes: **IMPLEMENTADO, em produção** (20/11, `0605f74`, `verify.sh` 126/0) — `tests/db/no-secrets.test.ts`: envio, verificação (limpo e EICAR), download, eliminação e eliminação definitiva, e o verificador empacotado como processo; saída e `AuditLog`/`FileAccessLog` sem `X-Amz-*`, chave do S3 nem palavras-passe dos papéis. `verify.sh`: 0 `X-Amz-*` nos registos de 24 h | Teste que procura assinaturas e credenciais nos logs e na auditoria |
| ST-8.3 | Retenção: multipart incompletos (regra de ciclo de vida + tarefa própria), arquivo, `purgeAt`. Standard vs Infrequent Access avaliado com custos reais. Nada migra sem aprovação | P2 | ST-4.4 | **DECIDIDO** (20/11, D6) — sem Infrequent Access por agora (reavaliar com 3 meses de uso); multipart como está; `Deliverable.purgeAt` passa para a página dos entregáveis | Proposta de custos aprovada pelo responsável |
| ST-8.4 | Protecção da VPS: nenhum ficheiro pesado em contentores ou volumes. O `verify.sh` verifica o tamanho dos volumes e do `/tmp` | P0 | ST-5.1 | **CONCLUÍDO** (provado de novo na fase 9; em produção em `e5ee27c`, `verify.sh` 135/0) — antes: **IMPLEMENTADO, em produção** (20/11, `0605f74`, `verify.sh` 126/0) — `verify.sh`: camada gravável da app e do verificador vazia, assinaturas abaixo de 1 GB, temporários do clamd vazios entre análises, `/tmp` da app sem ficheiros grandes; [capacity.md](../operations/capacity.md) | Verificação no `verify.sh` e em `capacity.md` |
| ST-8.5 | **SHA-256 calculado no servidor** (hoje é declarado pelo browser, ADR-016 §2.5). Lê o objecto do R2 em fluxo, sem o guardar na VPS. Condição 5 da aprovação da fase 6 (19/11) | P0 | ST-5.1 | **CONCLUÍDO** (provado de novo na fase 9; em produção em `e5ee27c`, `verify.sh` 135/0) — antes: **IMPLEMENTADO, em produção** (20/11, `0605f74`, `verify.sh` 126/0) — o verificador lê do R2 em fluxo e calcula o SHA-256; diferente → `CHECKSUM_MISMATCH`, não se descarrega nem se restaura. [ADR-022](../adr/ADR-022-verificacao-de-ficheiros-clamav.md) | Um SHA-256 declarado errado é detectado e o ficheiro fica bloqueado; proposta de custos (leitura do R2, CPU) aprovada |
| ST-8.6 | **Antivírus** dos ficheiros enviados, antes de chegarem à equipa ou a outro cliente. Condição 5 da aprovação da fase 6 (19/11) | P0 | ST-8.5 | **CONCLUÍDO** (provado de novo na fase 9; em produção em `e5ee27c`, `verify.sh` 135/0) — antes: **IMPLEMENTADO, em produção** (20/11, `0605f74`, `verify.sh` 126/0) — ClamAV na CPX32 (D1); EICAR → `BLOCKED` com clamd real no CI; ninguém descarrega antes do resultado (D3); clientes até 2 GB (D2). Prova no bucket real com o clamd de produção: EICAR → `BLOCKED` (`r2-real-proof.sh` 18/18). **Ajustes de 20/11 ([ADR-023](../adr/ADR-023-ajustes-verificacao-rollback-token.md)):** `MaxScanSize` = `MaxFileSize` (um ZIP com ficheiro interno acima do `MaxFileSize` dava `OK`), «Não analisado» na interface e no registo, token do R2 só de leitura, rollback com os scripts da base aplicados — **em produção** (`4281587`, `verify.sh` 130/0). **[ADR-024](../adr/ADR-024-nao-analisado-por-origem.md) (20/11):** «não analisado» de um cliente bloqueado até um OWNER o libertar; da equipa, com aviso — **em produção** (`06d6bbc`, `verify.sh` 132/0). **[ADR-025](../adr/ADR-025-partilha-nao-analisado-e-rollback.md) (20/11):** «não analisado» da equipa chega ao cliente só depois de quem partilha confirmar (auditado); `deploy.sh` avisa e pede confirmação num rollback para antes da 008 — **em produção** (`7389f2c`, `verify.sh` 133/0) | Ficheiro de teste EICAR bloqueado; nenhum fornecedor novo sem autorização; custos aprovados |

### Fase 9 — Testes e qualidade

> **Aprovada a 21/11 («Approve D1–D7»), executada a 21–22/11, fecho aprovado a 23/11:** [`storage-fase-9-proposta.md`](storage-fase-9-proposta.md).

| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-9.1 | Unitários: quotas, permissões, URLs assinados, regras financeiras, validação, checksum, estados | P0 | fases 4–6 | **CONCLUÍDO** (21–22/11, fase 9 D2/D3) — unitários 524 passados; cobertura domínio 99 % (mínimo 90 % no CI), aplicação 83 %; catálogo de 36 mutações (`tests/mutations/catalog.ts`), todas apanhadas; [QA](../QUALITY-ASSURANCE.md) | 100 % aprovados |
| ST-9.2 | Integração: Postgres, Redis, R2 (MinIO no CI + bucket real), multipart, confirmação, eliminação, concorrência nas quotas | P0 | fases 4–6 | **CONCLUÍDO** (21–22/11) — `test:db` 547 passados (Postgres, Redis, S3 local, clamd real); `r2-real-proof.sh` 19 no bucket real; mapa de 134 regras → teste ([storage-rules-map.md](../quality/storage-rules-map.md)), as 5 lacunas fechadas | 100 % aprovados |
| ST-9.3 | Segurança: isolamento, outro cliente, URL expirado, sem pagamento, ids manipulados, acima da quota, ficheiro inválido, credenciais expostas | P0 | fases 5–8 | **CONCLUÍDO** (21–22/11, D3) — testes de abuso e de segredos; mutações das regras críticas repetíveis (`node scripts/qa/mutate.ts`: unitárias no CI, da base antes de cada aprovação); 36/36 apanhadas | 100 % aprovados; teste de mutação nas regras críticas |
| ST-9.4 | Interface e desempenho: desktop, tablet, telemóvel; uploads simultâneos; ficheiros grandes; CPU, RAM, disco e rede da VPS durante os testes | P1 | ST-5.3 | **CONCLUÍDO** (21–22/11, D1/D4) — Playwright 13/13 em desktop, tablet e telemóvel; fluxos «[TESTE]» do responsável em produção; 4,9 GB e 3 × 1 GB sem bytes pela VPS (saída +25 MB), disco igual. Falhas 20 e 21 encontradas e corrigidas. **Não medidos:** CPU e RAM durante os envios e vários utilizadores ao mesmo tempo; [QA](../QUALITY-ASSURANCE.md) | Métricas da monitorização sem alertas; prova de que a VPS não intermediou ficheiros |
| ST-9.5 | Regressão: clientes, projectos, faturação, pagamentos e permissões | P0 | todas | **CONCLUÍDO** (21–22/11, D5) — `restore-test.sh` 58/0 em produção; regressão completa; `verify.sh` 135/0; fecho da fase 9 aprovado a 23/11 | `test:db`, unitários, `verify.sh`, `restore-test.sh` sem regressões |

### Fase 10 — Documentação e entrega

> **Aprovada a 23/11 («Aprovo D1–D5»):** [`storage-fase-10-proposta.md`](storage-fase-10-proposta.md). Executada a 23/11; fecho do módulo aprovado pelo responsável a 23/11 («Approve both»).

| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-10.1 | README, configuração do R2, variáveis (sem valores), multipart, quotas, regras financeiras, retenção, custos | P1 | fase 9 | **CONCLUÍDO** (23/11, fase 10 D1/D2; aprovado) — [STORAGE-ARCHITECTURE.md](../STORAGE-ARCHITECTURE.md) reescrito como «o que corre hoje»; [storage-runbook.md](../operations/storage-runbook.md) e [guia da equipa](../operations/guia-ficheiros-equipa.md) novos; variáveis, capacidade, custos, nota no ADR-005 e índice actualizados | Documentos revistos |
| ST-10.2 | `EXECUTION-LOG.md` e `QUALITY-ASSURANCE.md` com testes, falhas, correcções, decisões e riscos | P0 | fase 9 | **CONCLUÍDO** (23/11, D3; aprovado) — QA e EXECUTION-LOG com a fase 9 e a fase 10; [relatório de entrega](../release/storage-r2-entrega.md) com os riscos, cada um com dono | Gate 9 aprovado pelo responsável |

## 4. Ordem de execução

```
ST-0.1 (Etapa 6) ─┐
ST-0.2 (bucket) ──┼─▶ ST-1.2 ─▶ ST-2.x ─▶ ST-3.x ─▶ ST-4.1 ─▶ ST-5.1 ─▶ ST-6.x ─▶ ST-5.2 ─▶ ST-7/8 ─▶ ST-9 ─▶ ST-10
ST-0.3 / ST-0.4 ──┘                                         └▶ ST-4.2/4.3 ─▶ ST-4.4
```

O download com bloqueio financeiro (ST-6) entra **antes** do multipart. Assim, nada fica
disponível ao cliente sem a regra de pagamento.

**Alteração da ordem (19/11):** o responsável aprovou a fase 5 inteira antes da fase 6 («aprovo a
fase 4 e 5»). O objectivo da ordem mantém-se: não há rota de download, por isso nenhum ficheiro
chega a um cliente antes da ST-6.2.
