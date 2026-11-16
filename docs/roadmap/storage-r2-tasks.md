# Plano de tarefas — Armazenamento audiovisual no Cloudflare R2

**Estado do módulo:** 🔒 **EXECUÇÃO BLOQUEADA**. A auditoria inicial está feita (§1). Para
avançar faltam:
- a Etapa 6 (autenticação e RBAC) aprovada;
- os pré-requisitos ST-0.x;
- a autorização do responsável.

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
| Permissões | A regra de download refere `delivery:download`, que **não existe** no catálogo. O `rbac.md` tem `file:upload`, `file:download`, `file:delete` e `deliverable:*` | Alinhar com `file:download` (ST-6.2), depois da Etapa 6 |
| Autenticação e actor | Por concluir (Etapa 6 em curso, pausada) | **Bloqueia** todos os endpoints (ST-0.1) |
| Nginx | `client_max_body_size 5m`: a VPS já recusa corpos grandes | Mantém-se: os ficheiros não passam pela VPS (§13.2) |
| Disco | 152 GB reais (o responsável indicou 120 GB), 131 GB livres. Nenhum ficheiro de cliente na VPS | Os ficheiros pesados nunca entram em volumes Docker (ST-8.4) |
| Documentação | ADR-005 (dois buckets: privado para entregas, público para o site) e `environment-variables.md` (variáveis `R2_*`) | Coerente com a política; actualizar na fase 10 |

---

## 2. Pré-requisitos (antes da fase 2)

| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-0.1 | Etapa 6 aprovada: actor no servidor, `requirePermission` e organização activa | P0 | — | BLOQUEADO (Etapa 6 pausada) | Gate 6 aprovado pelo responsável |
| ST-0.2 | **Responsável:** bucket privado para a aplicação (ex.: `versaostudio-files`), separado do das cópias. Token R2 com «Object Read & Write» **só nesse bucket**. CORS só para `https://versaodigitallda.com` (PUT/GET, cabeçalho `ETag` exposto). Regra de ciclo de vida que aborta multipart incompletos ao fim de 7 dias | P0 | — | NECESSITA DE APROVAÇÃO (P-3) | Configuração verificada pelo `verify.sh`: escrita e leitura no bucket novo; recusa no das cópias; CORS de outra origem recusado |
| ST-0.3 | Decidir a fonte oficial do estado financeiro de um projecto: `Project.balanceMinor`/`financialStatus` mantidos pelos casos de uso de faturação, ou calculados a partir das faturas e do livro-razão | P0 | — | NECESSITA DE APROVAÇÃO | Decisão em ADR; teste que prova que o saldo usado no download é o mesmo do livro-razão |
| ST-0.4 | Valores por omissão das quotas (organização, cliente, projecto), tamanho máximo por ficheiro e tipos permitidos | P1 | — | NECESSITA DE APROVAÇÃO | Valores registados no ADR do módulo |

## 3. Tarefas

### Fase 1 — Auditoria e planeamento
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-1.1 | Auditar a arquitectura actual | P0 | — | **CONCLUÍDO** | §1 deste documento; nenhuma alteração feita |
| ST-1.2 | `docs/STORAGE-ARCHITECTURE.md`: responsabilidades VPS/Postgres/Redis/R2, fluxos de upload, download, autorização e eliminação, custos e controlo de consumo. ADR-016 com as decisões de ST-0.3 e ST-0.4 | P0 | ST-0.3, ST-0.4 | BLOQUEADO | Revisto e aprovado pelo responsável |

### Fase 2 — Integração S3 com o R2
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-2.1 | Serviço R2 único em `src/infra/storage/`, com AWS SDK S3 (versão exacta, ≥ 2 semanas de publicação), endpoint, bucket e timeouts. Configuração validada no arranque (Zod) e porta em `application/` | P0 | ST-0.2 | BLOQUEADO | Testes de ligação contra um S3 descartável (MinIO) e contra o bucket real; erros e timeouts testados |
| ST-2.2 | Credenciais só em `shared/app.env` (600). Nunca em `NEXT_PUBLIC_*`, nunca no repositório. Procedimento de rotação | P0 | ST-2.1 | BLOQUEADO | Teste: o bundle do cliente não contém as variáveis R2; `verify.sh` confirma permissões; rotação ensaiada |

### Fase 3 — Modelo de dados e metadados
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-3.1 | Migração **aditiva** em `FileObject`: `projectId`, `clientId`, categoria, estado do upload (`PENDING`/`UPLOADING`/`COMPLETED`/`ABORTED`/`FAILED`), id do multipart, quem enviou, versão, disponibilidade, classe de armazenamento e retenção. `checksumSha256` obrigatório quando `COMPLETED`. Novos `FileAction` (upload iniciado, concluído, abortado; acesso negado) | P0 | ST-1.2 | BLOQUEADO | `prisma migrate diff` vazio; detector de migrações sem bloqueio; restauro mantém tudo (`restore-test.sh`) |
| ST-3.2 | Isolamento: RLS nas tabelas novas, FK compostas, índices (organização+projecto, estado, categoria, data) | P0 | ST-3.1 | BLOQUEADO | Testes com 2 organizações: leitura, escrita e referência cruzadas recusadas; teste de mutação |

### Fase 4 — Quotas e consumo
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-4.1 | Quotas por organização. O consumo é reservado no início do upload, numa transacção com bloqueio da linha, para que uploads simultâneos não passem o limite. Alterações auditadas | P0 | ST-3.2, ST-0.4 | BLOQUEADO | Teste de concorrência: N uploads simultâneos nunca ultrapassam a quota |
| ST-4.2 | Quotas por cliente | P1 | ST-4.1 | BLOQUEADO | Igual a 4.1, ao nível do cliente |
| ST-4.3 | Quotas por projecto e consumo por categoria; consistência ao mover ou eliminar | P1 | ST-4.1 | BLOQUEADO | Mover e eliminar mantêm as somas iguais à soma dos ficheiros |
| ST-4.4 | Painel de armazenamento (§13.8 da política) e reconciliação periódica (base ↔ objectos no R2) | P2 | ST-4.3 | BLOQUEADO | A reconciliação encontra objectos órfãos e registos sem objecto, num teste com divergências provocadas |

### Fase 5 — Uploads directos e multipart
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-5.1 | Upload directo: o backend valida actor, permissão `file:upload`, organização, projecto e quota. Gera a chave (opaca, `organizations/{org}/projects/{proj}/{categoria}/{id}`; o cliente nunca a escolhe) e um URL PUT curto. Confirma com `HeadObject` (tamanho e SHA-256) | P0 | ST-4.1 | BLOQUEADO | Testes: upload pequeno; chave escolhida pelo cliente recusada; tamanho ou checksum diferentes rejeitados; o ficheiro não passa pela VPS (logs do Nginx e tráfego) |
| ST-5.2 | Multipart: iniciar, URLs por parte, paralelismo limitado, retoma (`ListParts`), cancelamento (`AbortMultipartUpload`), conclusão só no backend, limpeza dos incompletos | P1 | ST-5.1 | BLOQUEADO | Testes: ficheiro de vários GB, interrupção e retoma, cancelamento, parte corrompida, limpeza |
| ST-5.3 | Interface de upload: arrastar e largar, progresso, velocidade, cancelar, retomar, erros (mobile-first, 3G) | P1 | ST-5.2 | BLOQUEADO | Testado em desktop, tablet e telemóvel; rede lenta simulada |

### Fase 6 — Controlo financeiro dos downloads
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-6.1 | Documentar as regras financeiras oficiais a partir do schema real | P0 | ST-0.3 | BLOQUEADO | Documento revisto; nenhum campo assumido sem o confirmar |
| ST-6.2 | Download: actor → `file:download` → organização, projecto e posse → entregável do projecto → estado financeiro **lido no servidor** (`PAGO` e saldo 0) → URL GET curto → `FileAccessLog`. Corrigir a permissão `delivery:download` para `file:download` | P0 | ST-6.1, ST-5.1 | BLOQUEADO | Testes: sem pagamento → 402/negado; outra organização → 404; URL expirado → recusado; chamada directa à API sem sessão → recusada |
| ST-6.3 | Excepções: pré-visualizações (`isProtected=false`) e libertação administrativa com justificação, `AuditLog` CRITICAL e sem tocar nos registos financeiros | P1 | ST-6.2 | BLOQUEADO | Testes de tentativa de contorno |

### Fase 7 — Biblioteca de ficheiros
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-7.1 | Biblioteca: filtros por cliente, projecto, categoria, data, tipo e tamanho; pesquisa; detalhe; histórico | P1 | ST-5.1 | BLOQUEADO | Testes funcionais e de isolamento |
| ST-7.2 | Categorias configuráveis (4K/6K/8K, ProRes, RAW, MP4, verticais, WAV, podcasts, documentos, arquivo) | P2 | ST-3.1 | BLOQUEADO | Categorias validadas no servidor |
| ST-7.3 | Renomear (metadados), mover entre projectos (permissões e quotas), versões, eliminação lógica e definitiva autorizada | P1 | ST-4.3 | BLOQUEADO | Eliminação definitiva só com permissão e confirmação; histórico completo |

### Fase 8 — Segurança, auditoria e retenção
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-8.1 | Bucket privado; chaves opacas; MIME, extensão e tamanho validados; limites de frequência nos endpoints | P0 | ST-5.1 | BLOQUEADO | Testes de abuso e de ficheiros inválidos |
| ST-8.2 | Auditoria de uploads, downloads, eliminações, quotas e permissões. **Nunca registar URLs assinados completos nem credenciais** | P0 | ST-5.1 | BLOQUEADO | Teste que procura assinaturas e credenciais nos logs e na auditoria |
| ST-8.3 | Retenção: multipart incompletos (regra de ciclo de vida + tarefa própria), arquivo, `purgeAt`. Standard vs Infrequent Access avaliado com custos reais. Nada migra sem aprovação | P2 | ST-4.4 | BLOQUEADO | Proposta de custos aprovada pelo responsável |
| ST-8.4 | Protecção da VPS: nenhum ficheiro pesado em contentores ou volumes. O `verify.sh` verifica o tamanho dos volumes e do `/tmp` | P0 | ST-5.1 | BLOQUEADO | Verificação no `verify.sh` e em `capacity.md` |

### Fase 9 — Testes e qualidade
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-9.1 | Unitários: quotas, permissões, URLs assinados, regras financeiras, validação, checksum, estados | P0 | fases 4–6 | BLOQUEADO | 100 % aprovados |
| ST-9.2 | Integração: Postgres, Redis, R2 (MinIO no CI + bucket real), multipart, confirmação, eliminação, concorrência nas quotas | P0 | fases 4–6 | BLOQUEADO | 100 % aprovados |
| ST-9.3 | Segurança: isolamento, outro cliente, URL expirado, sem pagamento, ids manipulados, acima da quota, ficheiro inválido, credenciais expostas | P0 | fases 5–8 | BLOQUEADO | 100 % aprovados; teste de mutação nas regras críticas |
| ST-9.4 | Interface e desempenho: desktop, tablet, telemóvel; uploads simultâneos; ficheiros grandes; CPU, RAM, disco e rede da VPS durante os testes | P1 | ST-5.3 | BLOQUEADO | Métricas da monitorização sem alertas; prova de que a VPS não intermediou ficheiros |
| ST-9.5 | Regressão: clientes, projectos, faturação, pagamentos e permissões | P0 | todas | BLOQUEADO | `test:db`, unitários, `verify.sh`, `restore-test.sh` sem regressões |

### Fase 10 — Documentação e entrega
| ID | Tarefa | P | Depende de | Estado | Critério de aceitação |
|---|---|---|---|---|---|
| ST-10.1 | README, configuração do R2, variáveis (sem valores), multipart, quotas, regras financeiras, retenção, custos | P1 | fase 9 | BLOQUEADO | Documentos revistos |
| ST-10.2 | `EXECUTION-LOG.md` e `QUALITY-ASSURANCE.md` com testes, falhas, correcções, decisões e riscos | P0 | fase 9 | BLOQUEADO | Gate 9 aprovado pelo responsável |

## 4. Ordem de execução

```
ST-0.1 (Etapa 6) ─┐
ST-0.2 (bucket) ──┼─▶ ST-1.2 ─▶ ST-2.x ─▶ ST-3.x ─▶ ST-4.1 ─▶ ST-5.1 ─▶ ST-6.x ─▶ ST-5.2 ─▶ ST-7/8 ─▶ ST-9 ─▶ ST-10
ST-0.3 / ST-0.4 ──┘                                         └▶ ST-4.2/4.3 ─▶ ST-4.4
```

O download com bloqueio financeiro (ST-6) entra **antes** do multipart. Assim, nada fica
disponível ao cliente sem a regra de pagamento.
