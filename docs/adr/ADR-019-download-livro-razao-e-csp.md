# ADR-019 — Download condicionado ao livro-razão, libertação administrativa e CSP do Nginx

**Data:** 2026-11-19 · **Estado:** aceite (fase 6 aprovada pelo responsável a 2026-11-19, com cinco
condições: §2.1 a §2.6 e §4)
**Complementa:** ADR-016 §2.8 (regra de download aprovada a 17/11), ADR-013 (livro-razão e RLS),
ADR-014 (`requirePermission`), ADR-005 (prazos dos URLs).
**Não substitui nada:** concretiza o que o ADR-016 deixou para a ST-6.1 (o destino de
`Project.balanceMinor`/`financialStatus`) e o que o ADR-016 §4 pedia à CSP.
**Detalhe:** [`STORAGE-ARCHITECTURE.md` §5.8](../STORAGE-ARCHITECTURE.md) ·
**Migração:** [`005-download-st6.md`](../migrations/005-download-st6.md) ·
**Plano:** [`storage-r2-tasks.md`](../roadmap/storage-r2-tasks.md), fase 6

---

## 1. Contexto

- **Condições do responsável (19/11):**
  1. confirmar a limpeza agendada das 15:20 antes de começar;
  2. regras da ST-0.3: o saldo vem só do livro-razão, o download só é libertado com saldo em dívida
     ≤ 0, e a permissão é `file:download` (sai `delivery:download`);
  3. CSP no Nginx que permita o endpoint do R2 para envios e downloads, com teste de que os dois
     continuam a funcionar;
  4. links de download assinados e curtos («ex.: 15 minutos»), gerados só depois de verificar a
     permissão e o saldo;
  5. SHA-256 no servidor e antivírus registados como pendentes, antes de os clientes poderem enviar.
- **O schema tinha o saldo em dois sítios:** `Project.balanceMinor`/`financialStatus` (escritos pela
  aplicação) e o `LedgerEntry` (só de acrescentar), sem ligação directa do movimento ao projecto.
- **Não havia CSP.** O ADR-016 §4 lembrava que, quando houvesse, o `connect-src` teria de incluir o
  R2, porque o browser envia directamente para lá.

## 2. Decisões

### 2.1 O saldo de um projecto é o livro-razão, e só ele
- **`LedgerEntry.projectId`**, com chave estrangeira composta (`organizationId`, `projectId`). O
  trigger `ledger_entry_guard` preenche-o a partir da factura (directa, a do pagamento ou a do
  pagamento do reembolso) e recusa um projecto diferente. Um estorno herda o do original.
- **`app_project_balance(projectId)`** devolve Σ débitos − Σ créditos **por moeda**, com o RLS de
  quem chama (`SECURITY INVOKER`). Uma moeda sem movimentos não aparece: saldo 0.
- **`Project.balanceMinor` e `Project.financialStatus` ficam na tabela, mas congelados.** A aplicação
  perde `INSERT` e `UPDATE` nessas duas colunas (privilégios por coluna em
  `deploy/postgres/app-privileges.sql`); as outras colunas continuam editáveis. Nenhum código lê as
  duas para decidir um download.
  - **Porque não as apagar:** `DROP COLUMN` é uma migração destrutiva. As regras do projecto exigem
    autorização expressa, e o detector do `deploy.sh` bloqueia-a. Fica proposto para quando o módulo
    financeiro tiver uma vista de saldo própria.

### 2.2 Ordem do download (condição 4)
1. `requirePermission(actor, "file:download")` e limite de 60 pedidos por minuto e por utilizador
   (Redis, falha fechada);
2. ficheiro `COMPLETED`, não eliminado nem purgado, da organização e dentro da posse do actor, numa
   só query (senão 404, sem dizer porquê);
3. só para clientes: entregável publicado, no prazo e no limite de downloads; se for protegido,
   saldo ≤ 0 em **todas** as moedas **e** pelo menos uma factura emitida e não anulada, salvo
   libertação administrativa (senão 402). **Desde 03/12/2026
   ([ADR-046](ADR-046-pagamentos-por-referencia-easypay.md) D10)** a segunda condição é «pelo menos uma cobrança
   registada no projecto»: uma factura emitida e não anulada ou um pedido de pagamento não cancelado;
4. contagem do download (atómica: dois pedidos simultâneos para o último download, só um passa);
5. **só então** o URL GET assinado, com `Content-Disposition: attachment` e o nome original;
6. `FileAccessLog` DOWNLOAD (sem o URL) e `302` para o R2. Cada recusa depois do passo 2 fica em
   `FileAccessLog` ACCESS_DENIED, com o motivo.

### 2.3 Prazo do URL: 5 minutos, não 15
- **A condição 4 dá 15 minutos como exemplo.** Mantém-se o prazo de 5 min já aprovado no ADR-005 e
  no ADR-016, que o `R2ObjectStorage` impõe como máximo (`MAX_GET_EXPIRY`).
- **É mais restritivo e não prejudica o 3G:** o R2 valida a assinatura no início do pedido, por isso
  um download longo continua depois dos 5 min. Retomar mais tarde pede um URL novo e, com ele, uma
  nova verificação do saldo.
- **Mudar para 15 min** é uma constante (`DOWNLOAD_URL_SECONDS`) e o limite do adaptador, mais um
  ADR que substitua este parágrafo.

### 2.4 A equipa não depende do saldo
- **A condição 2 diz «o download só é libertado com saldo em dívida ≤ 0».** Aplica-se aos clientes,
  como no ADR-016 §2.8, aprovado a 17/11: a equipa precisa dos masters para trabalhar (editar,
  rever, reenviar).
- **O que limita a equipa:** a permissão `file:download` (o âmbito `own` só vê projectos
  atribuídos; `FINANCE_MANAGER`, `MARKETING` e `SALES` não têm a permissão). Cada download fica em
  `FileAccessLog`.
- **Se o responsável quiser a equipa também bloqueada**, é uma linha em `decideDownload` e um ADR
  novo.

### 2.5 Libertação administrativa (ST-6.3)
- **Permissão nova `deliverable:release`, só `OWNER` e `FINANCE_MANAGER`**, como `payment:override`:
  tem o mesmo efeito de confirmar um pagamento à mão.
- **Exige uma justificação** de 10 a 500 caracteres (CHECK `Deliverable_release_check`: as três
  colunas preenchidas ou nenhuma). Gera `AuditLog` CRITICAL com o saldo no momento. Não toca em
  facturas, pagamentos nem no livro-razão.
- **Revogável**, também com `AuditLog` CRITICAL: o entregável volta a depender do saldo.
- **Sem interface nesta fase:** os casos de uso estão testados, mas o botão fica para quando houver
  a página de entregáveis.

### 2.6 O que o cliente ainda não recebe
- **Só entregáveis `CLIENT_ONLY`.** `PASSWORD` e `PUBLIC_LINK` dão 404 a clientes até o portal os
  servir com as suas próprias regras.
- **Não há portal de cliente.** Os downloads de cliente estão provados com actores de teste nos
  testes da base de dados, não em produção (0 clientes a 19/11).

## 3. CSP no Nginx (condição 3)

```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self'; connect-src 'self' <origem do R2>; media-src 'self';
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests
```

- **Um valor só,** num `map` do template, repetido pelo snippet de cabeçalhos em todas as
  `location` (com `always`, também nas respostas de erro).
- **Envios:** o browser faz `PUT` por XHR para o URL assinado. A origem
  `https://<conta>.r2.cloudflarestorage.com` entra em `connect-src`. O `deploy.sh` tira-a do
  `R2_FILES_ENDPOINT` do `app.env`, valida-a contra `^https://[a-z0-9.-]+\.r2\.cloudflarestorage\.com$`
  e testa a configuração (`nginx -t`) num contentor descartável antes de recriar o Nginx.
- **Downloads:** são navegações (`302` para o R2), que a CSP não restringe. O teste em produção
  confirma que a navegação não é bloqueada.
- **Falha fechada:** sem `R2_FILES_ENDPOINT`, o `connect-src` fica só `'self'`. Os envios param, mas
  a política não abre.
- **`'unsafe-inline'` em `script-src` e `style-src` (risco aceite):**
  - o Next.js injecta scripts inline sem nonce;
  - uma CSP com nonce obriga a renderizar todas as páginas por pedido (sem páginas estáticas nem
    cache), o que custa CPU na VPS;
  - a mitigação está no resto: React escapa o conteúdo, não há HTML vindo de utilizadores,
    `object-src`/`base-uri`/`frame-ancestors` estão fechados e `connect-src` só conhece o R2;
  - fica para reavaliar quando o CMS publicar conteúdo de terceiros.
- **Testes:**
  - `tests/tooling/nginx-csp.test.ts` arranca o `nginx:1.28-alpine` com os templates do
    repositório e o filtro do `docker-compose.yml`, e lê os cabeçalhos;
  - o `verify.sh` confirma o cabeçalho em produção;
  - o browser em produção confirma: XHR para o R2 sem violação, XHR para outra origem bloqueado,
    navegação para o R2 permitida.

## 4. Pendente antes de os clientes poderem enviar ficheiros (condição 5)

> **Cumprido pelo [ADR-022](ADR-022-verificacao-de-ficheiros-clamav.md) (fase 8, 20/11/2026):** o
> SHA-256 é calculado no servidor (ST-8.5) e cada ficheiro passa pelo ClamAV (ST-8.6) antes de
> alguém o descarregar. Um cliente com `file:upload` fica limitado a 2 GB por ficheiro (D2). Dar
> `file:upload` ao `CLIENT` continua a ser uma decisão do responsável, e o teste em
> `tests/domain/permissions.test.ts` mantém-se.

Hoje só a equipa tem `file:upload` (o `CLIENT` não tem; `rbac.md`). Antes de conceder `file:upload`
a `CLIENT`, ou a qualquer origem não confiável, têm de existir:

| Pendente | Porquê | Onde fica |
|---|---|---|
| **SHA-256 calculado no servidor** | Hoje o SHA-256 é declarado pelo browser (ADR-016 §2.5); o R2 só garante o MD5 de cada parte. Um cliente pode declarar um SHA-256 falso | ST-8.5 (roadmap) |
| **Antivírus** | Um master enviado por um cliente pode ser descarregado pela equipa | ST-8.6 (roadmap) |

As duas leem o objecto do R2 fora da VPS ou em fluxo (5 GB não cabem no disco da CPX32), por isso
precisam de uma proposta de custos e de autorização. Um teste em `tests/domain/permissions.test.ts`
falha se `CLIENT` receber `file:upload` sem que esta tabela mude.

## 5. Alternativas rejeitadas

| Alternativa | Porquê não |
|---|---|
| Manter `Project.balanceMinor` actualizado por trigger | Duas fontes para o mesmo número: uma divergência decidiria um download. O livro-razão já é a fonte |
| `DROP COLUMN` das duas colunas já | Destrutivo, precisa de autorização e não traz segurança adicional: sem privilégio de escrita, os valores não mudam |
| Devolver o URL em JSON ao browser | O `302` evita que o URL fique em JavaScript da página; o `Referrer-Policy: no-referrer` evita que passe ao R2 |
| `connect-src https:` ou `*.r2.cloudflarestorage.com` | Abriria a qualquer conta do R2 (exfiltração para um bucket de terceiros) |
| CSP só na aplicação (`next.config`) | Não cobre as respostas do Nginx (erros, 502) e mistura configuração da infra no código |
