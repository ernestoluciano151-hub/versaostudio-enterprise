# ADR-013 — Row-Level Security, regra do OWNER e integridade financeira na base

**Data:** 2026-11-16 · **Estado:** aceite (revisão pedida pelo responsável antes da Etapa 6)
**Substitui:** ADR-012 §2.2, na parte «não se usa Row-Level Security nesta etapa». O resto do ADR-012 mantém-se.
**Fonte:** migração `prisma/migrations/20261116150000_rls_owner_financeiro` · `src/infra/db/tenant.ts` ·
`src/domain/identity/owner-rule.ts` · `src/domain/billing/` · testes em `tests/db/` e `tests/domain/`.

---

## 1. Contexto

O ADR-012 deixou três coisas à aplicação: o filtro por organização em cada consulta (a RLS ficava
para a Etapa 8), a regra «pelo menos um OWNER» e as somas das faturas. O responsável pediu que as
três passassem a ter protecção na base antes da autenticação, para que um erro na aplicação não
chegue a dados de outra organização, a uma organização sem dono ou a uma fatura incoerente.

## 2. Row-Level Security

### 2.1 Modelo
- **Contexto por transacção.** `app_set_tenant(organização, utilizador)` (SECURITY DEFINER) valida
  na base que a organização existe e, havendo utilizador, que ele tem acesso activo (membro activo
  com utilizador activo, ou utilizador do portal desse cliente). Depois fixa
  `app.organization_id` com `set_config(..., true)`: vale até ao fim da transacção e desaparece
  com COMMIT ou ROLLBACK. Uma ligação devolvida ao pool não leva o contexto para o pedido seguinte.
  `utilizador = NULL` é uma tarefa de sistema (webhook, job), declarada explicitamente pelo código.
- **Na aplicação:** `withTenant({ organizationId, userId }, tx => …)` em `src/infra/db/tenant.ts`
  é o caminho para dados de negócio. O filtro por `organizationId` em cada consulta continua
  obrigatório (CLAUDE.md, regra 8); a RLS é a segunda barreira.
- **Políticas:** as 54 tabelas com `organizationId` têm RLS activa **e forçada**, com uma política
  `FOR ALL TO versaostudio_app`:
  - `organizationId` obrigatório (50 tabelas): `organizationId = app_current_org()` para ler e escrever;
  - `organizationId` opcional (AuditLog, DomainEvent, IdempotencyRecord, PaymentProviderEvent):
    `organizationId IS NOT DISTINCT FROM app_current_org()`. Dentro de uma organização vê-se só a
    sua; sem contexto, só as linhas globais.
  - `Organization`: ler e alterar só a do contexto. Criar e apagar não são da aplicação.
- **Sem contexto, nada:** `app_current_org()` devolve NULL e nenhuma linha passa. A falha é
  fechada: uma consulta esquecida fora de `withTenant` devolve vazio e uma escrita é recusada.
- **Sem RLS** ficam só as seis tabelas de identidade do Better Auth (User, Session, Account,
  Verification, TwoFactor, AuthEvent). Um utilizador pode pertencer a várias organizações e estas
  tabelas não têm dados de negócio.

### 2.2 O que atravessa organizações, e como
Só funções SECURITY DEFINER com `search_path` fixo, e só as cinco que a aplicação pode executar:
- `app_set_tenant` e `app_current_org`;
- `app_user_memberships(utilizador)` e `app_user_client_links(utilizador)`: a que organizações
  pertence alguém, antes de haver contexto (login);
- `app_create_organization(nome, slug, OWNER)`: a organização nasce já com o OWNER.

A todas as outras funções do projecto (triggers, verificações) o EXECUTE foi retirado a PUBLIC.
As procuras dentro das funções SECURITY DEFINER limitam-se à organização da linha. Uma mensagem de
erro nunca diz se um registo de outra organização existe (falha encontrada e corrigida nos testes, §5).

### 2.3 Credenciais que contornam a RLS
| Papel | Contorna? | Uso | Controlo |
|---|---|---|---|
| `versaostudio_app` | **Não** (sem SUPERUSER, sem BYPASSRLS, não é dono das tabelas) | Aplicação | `verify.sh` confirma os atributos e que o `DATABASE_URL` da app usa este papel |
| `versaostudio_owner` | **Sim** (é superutilizador: a imagem oficial do Postgres cria-o assim) | Migrações (contentor `migrate`) e cópias (`pg_dump`) | Só em `/etc/versao-studio/secrets` (`pg_owner_password`, `migration_database_url`; [ADR-018](ADR-018-segredos-em-ficheiros-e-bootstrap-owner.md)), fora do repositório; nunca no contentor da app |

O dono do esquema ser superutilizador é um risco remanescente (§6). Torná-lo um papel comum exige
mudar a criação das extensões e a inicialização do Postgres, e isso fica como trabalho próprio.
A RLS protege contra erros da aplicação (filtro esquecido, id trocado). **Não protege** contra quem
execute SQL arbitrário com o papel da aplicação: esse pode chamar `set_config` directamente.

## 3. Pelo menos um OWNER activo por organização
- **OWNER activo** = Membership com `role = OWNER`, `isActive` e utilizador sem `deletedAt`.
- **Domínio:** `assertKeepsActiveOwner(membros, alterações)` recusa a operação antes de chegar à
  base, com uma mensagem útil.
- **Base:** três *constraint triggers* **diferidos** verificam no COMMIT: criação de organização,
  alteração ou remoção de membership, e desactivação de utilizador. Diferidos para que trocar de
  OWNER numa só transacção funcione.
- **Concorrência:** a verificação bloqueia a linha da organização (`FOR NO KEY UPDATE`). Dois
  administradores a despromover dois OWNER diferentes ao mesmo tempo: um confirma, o outro falha.
  Sem o bloqueio, os dois passariam.
- Apagar uma organização inteira não esbarra na regra. A purga continua sujeita às restrições do
  livro-razão (ADR-012 §2.5).

## 4. Integridade financeira
### 4.1 Regras de linha (CHECK, imediatas)
- **Fatura:**
  - `total = subtotal − desconto + IVA` e desconto ≤ subtotal;
  - pago e em dívida ≤ total;
  - emitida tem data;
  - `PAID` ⇒ dívida 0 e `PARTIALLY_PAID` ⇒ pago > 0 e dívida > 0;
  - `VOID` ⇒ dívida 0, data e motivo;
  - nota de crédito ⇔ fatura original, e sem saldo próprio.
- **Linha:** `total = quantidade × preço unitário`.
- **Pagamento:**
  - comissão ≤ valor;
  - capturado ⇒ `líquido = valor − comissão`;
  - o estado é coerente com o reembolsado: `REFUNDED` ⇒ tudo reembolsado; `PARTIALLY_REFUNDED`
    ⇒ entre 0 e o valor, exclusive; os outros estados ⇒ 0, excepto `DISPUTED`.

### 4.2 Regras no COMMIT (constraint triggers diferidos)
- **Fatura emitida:**
  - tem linhas e o subtotal é a soma delas;
  - o IVA é a soma por taxa, arredondada metade para cima (`tax_round`). Com desconto global, só
    se aceita uma taxa e o IVA é calculado sobre (subtotal − desconto);
  - **o valor em dívida é igual ao saldo do livro-razão** (débitos − créditos);
  - um rascunho não tem movimentos.
- **Nota de crédito:**
  - só sobre uma fatura emitida, do mesmo cliente e moeda;
  - a soma das notas não passa o total da original;
  - o crédito é lançado no livro-razão da fatura original.
- **Pagamento:**
  - `refundedMinor` = soma dos reembolsos `COMPLETED`;
  - a moeda é a mesma da fatura e dos reembolsos.
- **Concorrência:** cada verificação bloqueia a linha (`FOR NO KEY UPDATE`). Dois pagamentos
  calculados sobre o mesmo saldo: um confirma, o outro falha porque o livro-razão já não bate.

### 4.3 Protecções imediatas (triggers BEFORE)
- **Fatura emitida não se reescreve:**
  - valores, cliente, número, série, tipo, moeda, data de emissão e ligações ficam fixos;
  - não volta a rascunho, não se apaga, e `VOID` é definitivo;
  - mudam só o estado de cobrança, o pago, o valor em dívida e o documento (PDF/assinatura).
  - Vale também para o dono do esquema.
- **Linhas:** só mudam enquanto a fatura é rascunho.
- **Livro-razão:**
  - moeda igual à do documento ligado;
  - nada contra rascunhos;
  - estorno = mesmo valor, moeda e ligações, sentido oposto, uma só vez; nunca de um estorno.

### 4.4 Operações transaccionais
Emitir uma fatura é: rascunho → linhas → número e saldo → movimento `INVOICE_ISSUED`, tudo numa
transacção. Se faltar o movimento, ou se ele não bater, o COMMIT falha e não fica nada.

Corrigir é sempre acrescentar:
- **reduzir:** nota de crédito;
- **anular:** estornos até saldo 0, depois `VOID` com motivo;
- **devolver dinheiro:** reembolso, com `REFUND_ISSUED` no livro-razão e `refundedMinor` no pagamento.

O domínio (`src/domain/billing`) calcula da mesma forma. Um teste gera 60 faturas e prova que todas
as do domínio são aceites pela base.

### 4.5 O que fica de fora
- **Retenção na fonte:** não está modelada; quando estiver, entra como um tipo de movimento próprio.
- **`paidMinor`:** a base não o liga ao livro-razão. Uma nota de crédito reduz a dívida sem
  pagamento, e por isso a base verifica a dívida, não o pago.
- **Despesas:** continuam fora do modelo (rbac.md §4-A).

## 5. Falhas encontradas pelos testes antes do deploy
1. **Bloqueio mútuo (deadlock)** entre dois pagamentos simultâneos.
   - **Causa:** as chaves estrangeiras tomam `KEY SHARE` na fatura e a verificação pedia `FOR UPDATE`.
   - **Correcção:** `FOR NO KEY UPDATE` em todas as verificações.
2. **Fuga de existência entre organizações.**
   - **Causa:** o guarda do livro-razão (SECURITY DEFINER) procurava o movimento original sem filtrar
     pela organização. A organização B recebia «já foi estornado» sobre um movimento de A.
   - **Correcção:** todas as procuras destas funções limitadas à organização da linha. O teste
     existente passou a servir de regressão.

## 6. Consequências
- **Positivas:**
  - um filtro esquecido devolve vazio em vez de dados de outra organização;
  - uma organização nunca fica sem dono;
  - uma fatura emitida nunca diverge do livro-razão nem é reescrita.
  - O teste de mutação prova que os testes dependem das regras: sem RLS falham 28; sem a regra
    OWNER, 11; sem a integridade financeira, 24.
- **Negativas:**
  - todo o acesso a dados de negócio tem de passar por `withTenant`;
  - as escritas financeiras seguem uma ordem (rascunho antes das linhas);
  - os testes da base passaram a usar uma ligação por organização.
- **Riscos remanescentes:**
  - o dono do esquema é superutilizador (§2.3);
  - a RLS não defende de SQL arbitrário com o papel da aplicação;
  - as leituras de sistema de linhas globais (webhooks) terão de ser desenhadas com a Etapa de
    pagamentos;
  - aceitar convites (Etapa 6) vai precisar de uma função própria para procurar o convite pelo
    hash do token antes de haver contexto.
