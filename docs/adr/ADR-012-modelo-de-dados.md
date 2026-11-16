# ADR-012 — Modelo de dados e invariantes na base (Etapa 5)

**Data:** 2026-11-16 · **Estado:** aceite (Etapa 5 autorizada pelo responsável a 16/11/2026)
**Mantém:** ADR-003 (PostgreSQL + Prisma), ADR-011 §2.5 (dinheiro em `BigInt`).
**Fonte:** [`prisma/schema.prisma`](../../prisma/schema.prisma) · migração
`prisma/migrations/*_inicial` · testes em `tests/db/` (`npm run test:db`).

---

## 1. Ponto de partida

O esquema de 61 modelos da fase anterior (branch `infra/prisma-neon`, Fase 0 aprovada) foi revisto
antes de migrar. Quatro problemas impediam usá-lo tal como estava:

| Problema | Consequência |
|---|---|
| Dinheiro em `Int` (32 bits) | Tecto de 2 147 483 647 cêntimos ≈ 21,5 milhões de kwanzas. Uma campanha ou um contrato anual passa isso. Contraria o ADR-011 §2.5 |
| Muitas tabelas-filhas sem `organizationId` (Activity, Refund, Document, SocialMediaPost, ProductionJob…) e chaves estrangeiras só por `id` | Nada impedia uma reserva da organização B de apontar para o cliente da organização A |
| Identidade no formato do NextAuth | A Etapa 6 usa o Better Auth (ADR-011 §2.3) |
| `onDelete: SetNull` em relações do AuditLog e do FileAccessLog | Apagar um utilizador faria um UPDATE numa tabela que tem de ser imutável |

## 2. Decisões

### 2.1 Dinheiro
`BigInt` na unidade menor em todas as colunas `*Minor`, mais `currency` ISO-4217. Na base: `CHECK (x >= 0)`
em todas as colunas `*Minor` e `CHECK (currency ~ '^[A-Z]{3}$')` em todas as de moeda, aplicados por
ciclo sobre o catálogo para nenhuma ficar esquecida. O sentido de um movimento está em `direction`
(livro-razão), nunca no sinal. Pagamentos, reembolsos e movimentos têm `amountMinor > 0`; um
pagamento nunca tem `refundedMinor > amountMinor`.

### 2.2 Isolamento entre organizações na própria base
- Todas as tabelas de dados de negócio têm `organizationId NOT NULL`. As excepções são só as globais
  por natureza: identidade (User, Session, Account, Verification, TwoFactor, AuthEvent), a própria
  Organization e quatro tabelas cuja organização pode ser desconhecida no momento da escrita
  (PaymentProviderEvent, IdempotencyRecord, AuditLog, DomainEvent).
- Toda a ligação entre tabelas de negócio é **composta**: `(organizationId, clientId)` →
  `Client(organizationId, id)`. Uma referência a dados de outra organização falha na base com
  violação de chave estrangeira. As tabelas-mãe têm por isso `@@unique([organizationId, id])`.
- Um teste lê o catálogo e falha se aparecer uma tabela de negócio sem `organizationId` ou uma
  chave estrangeira entre tabelas de negócio sem `organizationId` — uma tabela nova que esqueça a
  regra não passa.
- **Substituído pelo [ADR-013](ADR-013-rls-owner-integridade-financeira.md) (2026-11-16): a RLS foi antecipada.**
  Texto original: **Não** se usa Row-Level Security nesta etapa. Exigiria `SET app.organization_id` por transacção
  em todas as consultas do Prisma; fica como reforço possível, a decidir com a camada de acesso a
  dados (Etapa 8). O filtro por `organizationId` em cada consulta continua obrigatório (CLAUDE.md, regra 8).

### 2.3 Identidade: formato do Better Auth, autorização nossa
`User`, `Session`, `Account`, `Verification` e `TwoFactor` têm exactamente os campos que o Better Auth
1.7.15 espera (lidos com `getAuthTables()` da própria biblioteca, plugin `twoFactor`), com `Timestamptz`.
Organização, `Membership` (11 papéis), convites e acesso de clientes (`ClientUser`) são nossos e
**não** se usa o plugin de organizações: a autorização continua a ser `requirePermission()` sobre a
matriz de `docs/security/rbac.md`. Na base: um `Membership` ou `Invitation` nunca tem o papel `CLIENT`.

### 2.4 Projecto genérico com estado financeiro
`SaaSProject` passa a `Project`: qualquer trabalho contratado (produção audiovisual, fotografia, podcast,
campanha, branding, site, aplicação). Leva `financialStatus` (PAGO, PARCIAL, PENDENTE, BLOQUEADO) e
`balanceMinor`, que a regra de fecho de caixa já aprovada na Etapa 3
(`src/domain/delivery/download-policy.ts`) consulta. Na base: `PAGO` implica saldo zero. O cliente de
um entregável é o do projecto (não se repete no `Deliverable`, para não poder divergir).

### 2.5 Tabelas só de acrescentar
`LedgerEntry`, `AuditLog`, `AuthEvent` e `FileAccessLog`:
1. o papel da aplicação perde `UPDATE`, `DELETE` e `TRUNCATE` (REVOKE na migração);
2. um trigger recusa `UPDATE`, `DELETE` e `TRUNCATE` a **qualquer** papel, incluindo o dono do esquema,
   contra erros em migrações ou scripts de manutenção.
Nenhuma relação de ou para estas tabelas usa `Cascade` nem `SetNull`. Por consequência, apagar uma
organização com movimentos é recusado; a purga, se um dia for necessária, é um procedimento próprio.

### 2.6 Reservas
Constraint de exclusão incondicional em `BookingResource`:
`EXCLUDE USING gist ("resourceId" WITH =, tstzrange("periodStart", "periodEnd", '[)') WITH &&)`.
A linha é o bloqueio; cancelar ou expirar apaga a linha. Intervalo `[)`: uma sessão que começa às 12:00
a seguir a outra que acaba às 12:00 é aceite. Fim depois do início em `Booking` e `BookingResource`.

### 2.7 Outras regras na base
Fatura emitida tem número; taxa de IVA em pontos base 0–10000; disponibilidade com regra semanal **ou**
data, horas `HH:MM` e fim depois do início; downloads nunca passam o limite; SHA-256 com 64 hexadecimais;
redirecções 301/302/307/308 e nunca para si mesmas; percentagens 0–100.

### 2.8 O que ficou de fora de propósito
- Somas aritméticas (`total = subtotal − desconto + imposto`) não são CHECK: a retenção na fonte
  angolana e outras regras fiscais mudam a fórmula. Ficam no domínio, testadas.
  **Revisto pelo [ADR-013](ADR-013-rls-owner-integridade-financeira.md) §4 (2026-11-16):** as somas
  passaram a ser verificadas também na base; a retenção na fonte entrará como movimento próprio.
- «Quem fez» (`createdById`, `approvedById`…) é texto e não chave estrangeira: a responsabilização
  vive no `AuditLog`. São chaves estrangeiras só as relações que dão acesso ou atribuição.
- Os *overrides* de permissões por membro (`permissions String[]`) foram retirados: a matriz é a
  fonte única.

## 3. Deploy: detecção de migrações destrutivas
O `deploy.sh` procurava `TRUNCATE` em qualquer parte do texto e bloquearia esta migração por causa da
própria protecção (`REVOKE … TRUNCATE ON`, `BEFORE TRUNCATE ON`). A detecção passou para
`deploy/lib/migration-guard.sh`: ignora comentários e só reconhece instruções que apagam dados. Tem
um teste próprio (`deploy/checks/migration-guard-test.sh`, 20 casos).

## 4. Consequências
- **Positivas:** os invariantes mais caros de violar (sobreposição de reservas, livro-razão alterado,
  dados de outra organização, dinheiro negativo ou truncado) são impossíveis mesmo com um erro na
  aplicação. Os testes provam-no, e provam que falham sem as regras (25 falhas sem a parte 2 da migração).
- **Negativas:** inserções nas tabelas-filhas têm de levar `organizationId`; o Prisma cria as relações
  compostas com campos escalares (`organizationId`, `clientId`) em vez de `connect` simples.
- ~~**A rever:** RLS (§2.2), quando existir a camada de acesso a dados.~~ Feito no [ADR-013](ADR-013-rls-owner-integridade-financeira.md).
