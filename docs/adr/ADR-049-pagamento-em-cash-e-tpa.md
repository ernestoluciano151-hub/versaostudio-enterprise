# ADR-049: Pagamento em cash e por TPA num pedido de pagamento

**Data:** 2026-12-17 · **Estado:** **aprovado** pelo responsável a 17/12 («Sim, aprovo»), sobre o plano apresentado
no mesmo dia. Migração 032, num PR próprio. A entrada em produção é pedida por ele, com cópia de segurança antes.

**Complementa:** [ADR-046](ADR-046-pagamentos-por-referencia-easypay.md) (pedido de pagamento por referência). O
ADR-046 fica como está: a referência continua a ser a forma de pagamento por defeito e a única que um pagamento
confirma sozinha. Este ADR acrescenta duas formas de pagamento ao balcão e usa a permissão `payment:override`, que
já existe no [rbac.md](../security/rbac.md) e no `permissions.ts`, mas que nenhum código usava.

---

## 1. Contexto

Pedido do responsável a 17/12: «aqui na pagina de pagamento as vezes o cliente podem pagar por cash, ou TPA, so deve
estar tres opções de pagamento, cash, tpa e por referencia!».

Hoje (produção `85d4481`) um pedido de pagamento só fica pago quando o EasyPay confirma a referência. Quem paga ao
balcão, em dinheiro ou no TPA do estúdio, fica com um pedido «por pagar», sem livro-razão nem comprovativo.

A base de dados já obriga a que um pedido só fique pago com um pagamento seu confirmado (`payment_request_guard`,
migração 025). O caminho natural é registar o dinheiro do balcão como um pagamento do pedido, já confirmado.

## 2. Decisão

### D1. Três formas de pagamento

| Forma | Quem confirma | O que fica no pagamento |
|---|---|---|
| **Referência** (como hoje) | O EasyPay, sempre re-consultado (ADR-046) | `APPYPAY`, `MULTICAIXA_REFERENCE` |
| **Cash** | Quem recebeu o dinheiro, no backoffice | `CASH`, `CASH` |
| **TPA** | Quem passou o cartão, no backoffice, com o n.º do talão | `POS_TERMINAL` (valor novo), `CARD_LOCAL`, talão em `providerRef` |

Não há fornecedor novo nem custo novo. O TPA é o terminal do estúdio, do banco da empresa.

### D2. Onde se escolhe

- **No «Novo pedido»**, a forma de pagamento. Referência por defeito. Cash e TPA só aparecem a quem tem
  `payment:override`. Com cash ou TPA, o pedido nasce e fica pago na mesma transacção, sem pedir nada ao gateway.
- **Num pedido por pagar**, o botão «Pago em cash ou TPA». Serve quando o cliente recebeu a referência mas acabou
  por pagar ao balcão.

### D3. Quem pode

Só quem tem `payment:override`: titular (`OWNER`) e Financeiro (`FINANCE_MANAGER`). É dar um pagamento por recebido
sem confirmação de um fornecedor, que é exactamente o que esta permissão descreve. A justificação exigida pelo
rbac.md é a forma de pagamento e, no TPA, o número do talão. A regra é imposta duas vezes: no caso de uso e na base
(`business_can(..., 'payment:override', ...)`), como as outras permissões de dinheiro.

### D4. O que fica registado

- No pagamento: quem confirmou (`Payment.confirmedById`, novo, preenchido pela base com o utilizador da sessão), a
  hora (`capturedAt`, escrita pela base) e, no TPA, o talão (`providerRef`, obrigatório, 3 a 30 letras, algarismos,
  «/» ou «-»).
- `AuditLog` **CRITICAL** `payment.manual_confirmed`, com quem, a forma, o talão e o montante. Sem dados pessoais.
- O resto é igual a um pagamento por referência confirmado: crédito no livro-razão, pedido pago, evento
  `PaymentCaptured`, aviso «Pago, por facturar» ao Financeiro e comprovativo por e-mail ao cliente (com a forma de
  pagamento certa). Quem registou não recebe aviso de si próprio: vai para os outros do Financeiro ou, sem nenhum,
  para os outros titulares, com quem registou como autor.

### D5. Comissão

Zero, nesta fase. A comissão do TPA é cobrada pelo banco ao estúdio, por mês, e não se sabe por pagamento. Fica para
quando o responsável a quiser registar.

### D6. A referência que já foi dada

Dar o pedido por pago em cash ou TPA não cancela a referência no banco: o EasyPay não tem essa operação na
integração que usamos. A referência fica pendente até expirar e a tarefa periódica continua a consultá-la. Se o
cliente pagar também por referência, o pagamento entra com o alerta «pago outra vez» (`PAID_TWICE`, ADR-046), que já
existe, e o reembolso é manual. O ecrã avisa disto antes de confirmar.

### D7. Idempotência

Cada formulário traz a sua chave (`idempotencyKey` do pagamento, única por organização). Repetir o envio devolve o
que já foi feito e não cria um segundo pagamento.

## 3. Desenho

- **Migração 032**, em duas pastas (o Postgres não usa um valor de enum na transacção que o cria):
  1. `PaymentProvider` ganha `POS_TERMINAL`.
  2. `Payment.confirmedById` (chave estrangeira para `User`) e o guarda `payment_request_method_guard`, só para
     pagamentos de um pedido:
     - `APPYPAY` nasce `INITIATED`, sem quem confirmou;
     - `CASH` e `POS_TERMINAL` nascem `CAPTURED`, com identificador, com o método certo, sem comissão, confirmados
       pelo utilizador da sessão com `payment:override`; o TPA com talão, o cash sem;
     - nenhum outro fornecedor paga um pedido;
     - depois de criado, o fornecedor, o método, quem confirmou e o talão de um pagamento manual não mudam.
- **Domínio** (`payment-request.ts`): as formas de pagamento, o talão e o método de cada uma; o comprovativo mostra a
  forma de pagamento.
- **Aplicação** (`manual-payments.ts`): `createPaidRequest` e `recordManualPayment`, com Zod, limite de pedidos e
  `payment:override`.
- **Infra** (`store.ts`): `openPaidRequest` e `recordManualPayment`, que partilham com `capturePayment` o que se faz
  depois de um pagamento confirmado.
- **Ecrã:** a escolha no «Novo pedido» e o cartão «Pago em cash ou TPA» na ficha do pedido; na lista de pagamentos
  do pedido, a forma, o talão e quem confirmou.

## 4. Riscos

| Risco | Mitigação |
|---|---|
| Alguém dá por pago sem ter recebido | Só titular e Financeiro; AuditLog CRITICAL com o nome; o talão confere-se com o extracto do TPA |
| Pagamento a dobrar (balcão e referência) | Alerta `PAID_TWICE` já existente; aviso no ecrã antes de confirmar |
| Duplo clique ou reenvio | Chave de idempotência e índice único |
| O mesmo talão registado duas vezes | O talão é único por fornecedor (`Payment` já tem `@@unique([provider, providerRef])`): o segundo registo é recusado com uma mensagem clara |
| Erro de talão | Fica no AuditLog; corrige-se com um reembolso e novo registo (o pagamento não se edita) |

## 5. Fica de fora

- Comissão do TPA por pagamento (D5).
- Cancelar a referência no EasyPay (D6).
- Cash e TPA fora de um pedido de pagamento (reservas, facturas).

## 6. Rollback

A versão anterior da aplicação não usa a coluna nova nem o valor novo e continua a funcionar com eles. Ver
[docs/migrations/032-pagamento-cash-tpa.md](../migrations/032-pagamento-cash-tpa.md).

## 7. Testes

- Unitários: domínio (talão, método, comprovativo) e casos de uso (permissão, validação, idempotência, resultados).
- Base: o guarda novo, um a um (permissão, estado, método, talão, comissão, imutabilidade), e o caminho completo
  (pedido pago, livro-razão, aviso, comprovativo), com mutações que provam que cada regra é testada.
- E2E: criar um pedido em cash, um por TPA e dar por pago um pedido por referência.
