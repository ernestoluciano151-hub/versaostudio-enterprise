# ADR-016 — Armazenamento de ficheiros no R2: uploads directos, quotas e download condicionado ao livro-razão

**Data:** 2026-11-17 · **Estado:** aceite (aprovado pelo responsável a 2026-11-17, incluindo as duas regras do §2.8)
**Substitui no [ADR-005](ADR-005-cloudflare-r2.md):** os dois buckets, as rotas `/api/files/presign`
(pensadas para funções serverless) e a regra 7 (SHA-256 verificado pelo servidor). O resto do
ADR-005 mantém-se: R2 pela saída gratuita, bucket privado, URLs de 15 min (upload) e 5 min
(download), nome gerado, `FileAccessLog` em todos os downloads, retenção por `purgeAt`.
**Complementa:** ADR-013 (RLS e livro-razão), ADR-014 (actor e `requirePermission`), ADR-015 (sem Vercel).
**Detalhe:** [`STORAGE-ARCHITECTURE.md`](../STORAGE-ARCHITECTURE.md) · **Plano:** [`storage-r2-tasks.md`](../roadmap/storage-r2-tasks.md)

---

## 1. Contexto

- **Decisões do responsável (16 e 17/11):**
  - o livro-razão é a única fonte do estado financeiro, e o download exige saldo em dívida ≤ 0;
  - ficheiros até 5 GB, quota de 20 GB por projecto e alerta aos 8 GB, tudo configurável;
  - 15 tipos permitidos, validados pela extensão e pelo conteúdo real;
  - aceita custo acima dos 10 GB gratuitos.
- **A aplicação corre numa VPS** atrás do Nginx, com corpo máximo de 5 MB. Os ficheiros não podem
  passar por ela.
- **O R2 tem limitações** que o ADR-005 não considerou (verificadas a 17/11, ARQ §3):
  - não há upload por POST com política, por isso não se limita o tamanho no envio;
  - não há SHA-256 do objecto inteiro, só checksums por parte;
  - todas as partes de um multipart têm o mesmo tamanho, excepto a última;
  - os URLs pré-assinados não aceitam domínio próprio.

## 2. Decisões

### 2.1 Um bucket privado
- **`versaostudio-app`:** privado e separado de `versaostudio-backups`, com token só deste bucket.
- **Não há bucket público.** O site serve as imagens a partir da própria aplicação; um bucket
  público só com ADR próprio, quando houver necessidade.

### 2.2 Rotas próprias em `/api/files/*`
- **Rotas, não server actions:** o Next.js executa as server actions de um mesmo cliente uma de
  cada vez, e um upload em paralelo pede muitos URLs seguidos.
- **Cada rota:**
  - resolve a sessão no servidor e chama `requirePermission`;
  - verifica `Origin`/`Sec-Fetch-Site`;
  - aplica limites de frequência no Redis.
- **A API HTTP do Better Auth continua sem montar** (ADR-014 §2.10). Estas rotas são nossas.

### 2.3 Chave opaca e estável: `org/{organizationId}/files/{fileId}`
- **Sem projecto, categoria ou nome na chave.** Mover um ficheiro de projecto ou de categoria muda
  só a base.
- **Porquê:** no R2, mudar a chave é copiar o objecto (até 5 GB, classe A) e apagar o antigo.
- **Substitui o formato previsto na ST-5.1** (`…/projects/{proj}/{categoria}/{id}`).
- **O prefixo da organização serve a reconciliação.** A posse é decidida pela base, nunca pela chave.

### 2.4 Envio: PUT único até 32 MiB; multipart acima
- **Parte de 8 MiB por omissão,** fixada pelo servidor no início e igual em todo o upload. Um
  ficheiro de 5 GB dá cerca de 600 partes, abaixo do máximo de 10 000. Uma parte em 3G leva
  poucos minutos, dentro do prazo de 15 min do URL.
- **URLs de partes por lotes,** pedidos à medida. A retoma consulta `ListParts`, por isso um URL
  expirado não obriga a recomeçar.
- **O tamanho é assinado no URL** (`Content-Length`; a provar na ST-2.1) e **sempre verificado
  depois** com `HeadObject`. O que não bater é apagado.

### 2.5 Integridade: MD5 por parte no R2, SHA-256 declarado
> **Substituído pelo [ADR-022](ADR-022-verificacao-de-ficheiros-clamav.md) (fase 8, 20/11/2026):** o
> SHA-256 passa a ser calculado no servidor, lendo o objecto do R2 em fluxo (sem ficar no disco da
> VPS), e um ficheiro com SHA-256 diferente fica `CHECKSUM_MISMATCH` e não se descarrega. O MD5 por
> parte e o ETag na conclusão mantêm-se. O texto abaixo fica como registo da decisão anterior.

- **MD5 por parte:** o browser calcula o MD5 de cada parte e o servidor assina-o no URL
  (`Content-MD5`). O próprio R2 recusa uma parte corrompida (`400 BadDigest`; a provar na ST-2.1).
- **ETag na conclusão:** o backend recalcula o ETag esperado (MD5 dos MD5 + `-N`) e compara.
- **SHA-256 declarado:** o browser calcula o SHA-256 do ficheiro inteiro, que fica em
  `checksumSha256Declared`. Serve para o cliente confirmar o ficheiro que recebe; **não é
  verificado pelo servidor**.
- **Rejeitado:** verificar o SHA-256 no servidor. Obrigaria a VPS a ler o ficheiro inteiro do R2
  (até 5 GB por upload), contra o princípio de os bytes não passarem por ela. A garantia por parte
  cobre a corrupção em trânsito, que é o risco real.
- **Substitui a regra 7 do ADR-005.**

### 2.6 Tipo real pelos primeiros 64 KiB
- Antes de `COMPLETED`, o servidor lê com `Range` no máximo 64 KiB e confirma a assinatura do
  formato (tabela em ARQ §5.4).
- O MIME guardado e servido é o da extensão confirmada, nunca o declarado pelo browser.
- Um tipo novo exige código (a sua assinatura e testes). O administrador só pode reduzir a lista.

### 2.7 Quotas com reserva no início
- **Contadores:** `StorageUsage` por projecto, cliente e organização, com `usedBytes` e
  `reservedBytes`.
- **Reserva no início do upload,** numa transacção que bloqueia as três linhas por ordem fixa.
  Passa a uso na conclusão e é libertada em falha, cancelamento ou abandono (24 h).
- **Limites em `StoragePolicy`,** por organização, editáveis com `org:update` e `AuditLog`.
- **Valores por omissão (ST-0.4):**

  | Limite | Valor |
  |---|---|
  | Tamanho por ficheiro | 5 GB |
  | Quota por projecto | 20 GB |
  | Quota por cliente | sem limite |
  | Quota por organização | sem limite |
  | Alerta | 8 GB |

- **Sem tecto global** (decisão de 17/11): o alerta avisa, não bloqueia.

### 2.8 Download: saldo calculado do livro-razão, por moeda
- **Saldo de um projecto:** `LedgerEntry.projectId` (migração aditiva com backfill, ST-6.1) e a
  função `app_project_balance`, que devolve Σ débitos − Σ créditos **por moeda**.
- **Regra para clientes:** o download é libertado a um cliente se o entregável não está protegido,
  **ou** se o saldo for ≤ 0 em todas as moedas **e** o projecto tiver pelo menos uma factura emitida
  e não anulada.
  - A segunda condição fecha uma brecha: um projecto ainda não facturado tem saldo 0 e libertaria
    os masters antes de qualquer cobrança.
  - Um projecto sem custo usa a libertação administrativa (ST-6.3).
  - **Substituída a 03/12/2026 pelo [ADR-046](ADR-046-pagamentos-por-referencia-easypay.md) D10:** a segunda
    condição passa a ser «pelo menos uma cobrança registada no projecto», que é uma factura emitida e não anulada
    ou um pedido de pagamento não cancelado. As facturas são emitidas no VN INVOICE, por isso a condição antiga
    nunca se cumpria no site.
- **`Project.balanceMinor` e `Project.financialStatus` deixam de ser fonte.** A aplicação não os
  escreve. Se ficam como cópia mantida por trigger ou se saem (migração destrutiva, com
  autorização) decide-se na ST-6.1.
- **A equipa não é bloqueada pelo saldo:** precisa dos masters para trabalhar. Cada download da
  equipa fica em `FileAccessLog`.
- **`delivery:download` sai** de `download-policy.ts`, a favor de `file:download`, que existe no
  catálogo.
- **O URL de 5 min é emitido por pedido.** Retomar depois de expirar repete a verificação de saldo.

### 2.9 Retenção e limpeza
- **Uploads abandonados:** abortados pela aplicação ao fim de 24 h; a regra de 7 dias do R2 é a
  rede de segurança.
- **Eliminação definitiva:** só com `file:delete`, confirmação e `AuditLog` CRITICAL. A eliminação
  lógica continua a contar na quota.
- **Infrequent Access:** não é usado. Mínimo de 30 dias, custo por GB lido e sem plano gratuito;
  reavaliado com dados reais (ST-8.3).

## 3. Alternativas rejeitadas

| Alternativa | Porquê não |
|---|---|
| Ficheiros através da VPS (streaming pelo Next.js) | Ocupa a rede, a CPU e o disco temporário da CPX32 e esbarra no limite de 5 MB do Nginx. Contraria a política 13 |
| Upload por POST com política de tamanho | Não existe no R2 |
| SHA-256 verificado no servidor | Ler 5 GB por upload na VPS (§2.5) |
| Projecto e categoria na chave | Mover = copiar até 5 GB no R2 |
| Server actions para os uploads | Execução em série por cliente |
| Saldo guardado em `Project.balanceMinor` | Duas fontes de verdade; não está ligado às facturas nem ao livro-razão (auditoria de 16/11) |
| Tecto global de 9,5 GB | Rejeitado pelo responsável (17/11): pararia os uploads de todos os clientes |

## 4. Consequências

**Positivas:**
- A VPS não toca nos ficheiros.
- As quotas resistem a uploads simultâneos.
- O saldo do download é o mesmo dos relatórios financeiros, porque vem do mesmo sítio.
- Mover ou reorganizar não custa operações no R2.

**Negativas:**
- O SHA-256 é declarado, não verificado.
- O tamanho só é confirmado depois do envio: um envio maior do que o declarado ocupa o R2 até ser
  apagado, minutos depois.
- Cada fluxo novo do R2 precisa de código nosso.
- A CSP tem de permitir o domínio do R2 em `connect-src`.

## 5. Riscos remanescentes

1. **A provar contra o bucket real** antes de qualquer upload de cliente (ST-2.1):
   - `Content-Length` e `Content-MD5` assinados num URL pré-assinado são impostos pelo R2;
   - `UploadPart` funciona por URL pré-assinado (a documentação lista só GET, HEAD, PUT e DELETE).
   - Se algum falhar, o desenho muda e volta a aprovação.
2. **Os downloads de clientes dependem do portal** (sessão `ClientUser`), que ainda não existe.
3. **O saldo real depende do módulo de facturação** (Etapa 10), que ainda não gera lançamentos.
4. **Conteúdo de ZIP não inspeccionado.** Mitigação: só a equipa envia ficheiros.
5. **Não está escrito que o plano gratuito seja por conta.** Assume-se que sim, e as cópias
   contam para os 10 GB.
