# ADR-046: Pagamentos por referência pelo EasyPay (pedido de pagamento e download só depois de pago)

**Data:** 2026-12-03 · **Estado:** **aprovado** pelo responsável a 03/12 («Aprovo, começa»), com as decisões D1 a
D11 tomadas no mesmo dia sobre a [proposta](../roadmap/pagamentos-easypay-proposta.md). A aprovação abre o código.
**A entrada em produção continua presa** à tabela de comissões da referência e à autorização desse custo (§6).
Este ADR cobre a **Fase A** (pedido de pagamento por referência).
A Fase B (Multicaixa Express) e a Fase C (compra directa no site) têm ADR próprio e aprovação própria.

**Complementa:** [ADR-006](ADR-006-stripe-emis-hibrido.md) (as regras do dinheiro ficam como estão; a AppyPay entra
como o terceiro adaptador que esse ADR já previa), [ADR-012](ADR-012-modelo-de-dados.md) (tabelas de pagamentos),
[ADR-018](ADR-018-segredos-em-ficheiros-e-bootstrap-owner.md) (segredos em ficheiro), [ADR-040](ADR-040-papeis-unificados.md) (o
comercial é o papel `FINANCE_MANAGER`) e [ADR-042](ADR-042-portal-do-cliente.md) (portal do cliente).

**Substitui:** uma alínea do [ADR-016](ADR-016-armazenamento-r2.md) §2.8, a segunda condição da regra do download
para clientes (D10 abaixo), e a mesma condição onde o [ADR-019](ADR-019-download-livro-razao-e-csp.md) a repete.
O resto dos dois ADR fica como está.

---

## 1. Contexto

O responsável pediu a 03/12 que o site cobre os serviços de forma automática, em kwanzas, pelo EasyPay do Banco
BCS. O que se viu nesse dia está na proposta (§1). O que pesa nas decisões:

- O EasyPay corre sobre o gateway AppyPay. Tem API, cobrança por referência e por Multicaixa Express, aviso por
  webhook e consulta do estado de cada cobrança. Na conta da empresa só a **referência** está activa.
- O VN INVOICE já cobra por esta conta, na aplicação «VERSAO REF BCS». O primeiro pagamento real, a 03/12, foi
  confirmado em segundos e a referência valeu **24 horas**, não as 72 da documentação.
- O webhook do gateway não vem assinado. O portal só deixa pôr um cabeçalho secreto.
- O portal do cliente já bloqueia os entregáveis protegidos de um projecto com saldo em dívida (ADR-016 §2.8), mas
  **nada na aplicação escreve no livro-razão**, e a condição «factura emitida» nunca se cumpre no site, porque as
  facturas são emitidas no VN INVOICE. Na prática, hoje nenhum download protegido abre sozinho a um cliente.
- O responsável pediu que, sem pagamento, o cliente não descarregue, e que o comercial possa gerar uma referência
  ou um link para qualquer serviço, incluindo os feitos no local.

## 2. Decisão

### D1. Fornecedor: referência pelo EasyPay, por API. Multicaixa Express decidido mais tarde

A referência é cobrada pela API do EasyPay (AppyPay). O caminho do Multicaixa Express, pelo EasyPay ou pelo iframe
da EMIS, **só se escolhe com a tabela de comissões do banco** (decisão do responsável a 03/12). A Fase A não
depende dessa escolha: o porto serve os dois caminhos.

### D2. Começa-se pelo pedido de pagamento no backoffice

O comercial cria um **pedido de pagamento**: cliente, descrição, montante e, se houver, o projecto. O backoffice
mostra a entidade e a referência, para dar ao cliente no balcão, e um link `/pagar/<código>` para enviar pelo
WhatsApp. O cliente não precisa de conta para pagar.

O montante é escrito por quem tem a permissão `payment:request` e fica guardado no servidor. Nunca vem do browser
de quem paga. A regra 2 do CLAUDE.md (montante calculado da `PriceList`) aplica-se à compra directa, que é a Fase C.

### D3. Métodos

Referência nesta fase. O Multicaixa Express faz parte da integração e entra na Fase B. Unitel Money fica de fora.

### D4. Validade da referência: a que o banco devolver

O site pede 72 horas, se a API deixar. Se não deixar, ficam as 24 horas do banco. Em qualquer caso o site **não
assume** a validade: guarda e mostra a data que vem na resposta do gateway.

### D5. Nome mostrado a quem paga

«Versão Digital, uma marca da Versão de Negócios», com o NIF, para coincidir com o nome que aparece no Multicaixa.

### D6. Documento entregue ao cliente

Um comprovativo de pagamento por e-mail, se o cliente tiver dado o e-mail. A factura continua a ser emitida no VN
INVOICE; o Financeiro recebe o aviso «pago, por facturar».

### D7. Reembolsos

Manuais nesta fase, com registo e `AuditLog`. A API não devolve uma referência paga.

### D8. Sem widget

O widget do EasyPay não é usado: o montante ficaria definido na página, contra a regra 2, e obrigava a abrir a CSP
a um script de terceiros. A CSP do site não muda nesta fase.

### D9. Aplicação partilhada com o VN INVOICE, com chave e segredo próprios

O site usa a aplicação «VERSAO REF BCS», a mesma do VN INVOICE. Para os dois sistemas não se pisarem:

- **Chave própria:** uma segunda chave nessa aplicação, só para o site, com um webhook próprio.
- **Segredo da API próprio**, com nome próprio. Renovar o de um sistema não pára o outro.
- **Prefixo próprio no identificador** de cada cobrança (15 letras e algarismos). O do VN INVOICE começa por «VN»;
  o do site nunca começa assim. Cada sistema ignora os avisos de identificadores que não são seus.

A chave, o segredo e o webhook são criados pelo responsável no portal. Falta confirmar, num pagamento de teste, que
o aviso segue a chave usada na cobrança. Se não seguir, o site funciona por consulta (§3).

### D10. Condição do download (substitui uma alínea do ADR-016 §2.8)

A regra para clientes passa a ser: o download é libertado se o entregável não está protegido, **ou** se o saldo for
≤ 0 em todas as moedas **e** o projecto tiver **pelo menos uma cobrança registada**. Conta como cobrança uma
factura emitida e não anulada **ou** um pedido de pagamento não cancelado.

- A brecha que a alínea antiga fechava continua fechada: um projecto sem nenhuma cobrança tem saldo 0 e fica
  bloqueado.
- Um projecto sem custo continua a usar a libertação administrativa (`deliverable:release`), com justificação.
- A equipa continua a não ser bloqueada pelo saldo.

### D11. A referência expira; o pedido e a dívida não

Num pedido por pagar com a referência expirada ou falhada, o comercial gera **outra referência no mesmo pedido**.
Só o cancelamento, com motivo, tira a dívida. Só um pagamento por pedido pode estar em curso.

## 3. Desenho

```
comercial cria o pedido ─▶ Payment(INITIATED) ─▶ POST /charges (REF) ─▶ Payment(PENDING) + referência

cliente paga no Multicaixa
        │
        ├─ webhook do gateway ───────────┐
        ├─ página /pagar aberta (5 s) ───┤
        └─ tarefa de 5 em 5 minutos ─────┴─▶ verificar(pagamento) ─▶ GET /charges/{id}
                                                  ├─ Success ─▶ CAPTURED + livro-razão + PaymentCaptured
                                                  ├─ Failed  ─▶ FAILED
                                                  └─ outro   ─▶ fica; volta no ciclo seguinte
```

- **Um só verificador.** O webhook, a página aberta e a tarefa periódica são gatilhos. Nenhum muda o estado: o
  verificador consulta sempre a cobrança no gateway e compara o montante com o guardado (regra 3 do CLAUDE.md).
- **Livro-razão.** Criar um pedido com projecto lança um débito no projecto; o pagamento confirmado lança o
  crédito; cancelar um pedido por pagar lança o estorno, com motivo. Nunca se altera nem apaga um lançamento.
  O download continua a ser decidido por `decideDownload`, que lê o saldo a cada pedido.
- **Porto `PaymentGateway`** em `application/`, com `createCharge` e `getCharge`. O ADR-006 chama-lhe
  `PaymentProvider`; o nome muda porque `PaymentProvider` já é o enum do Prisma.
- **Adaptador `infra/payments/appypay`:** o único sítio que conhece a AppyPay. Token em cache, tempos limite,
  repetição só em leituras.
- **Adaptador falso** para desenvolvimento e testes, recusado em produção no arranque.
- **Domínio em `domain/billing/`:** máquina de estados do `Payment`, tradução dos estados do gateway, conversão
  entre cêntimos (`BigInt`) e o decimal da API por texto, gerador do identificador, lançamentos do pedido, limpeza
  da descrição enviada ao gateway.
- **Modelo de dados (migrações só de acrescentar, [025](../migrations/025-pedido-pagamento.md)):** valor `APPYPAY`
  no enum `PaymentProvider`; valor `PAYMENT_REQUESTED` no enum `LedgerEntryType` (o débito do pedido); coluna
  `Payment.merchantRef` (15 caracteres, única); tabela `PaymentRequest` com RLS por organização; ligações
  `Payment.paymentRequestId` e `LedgerEntry.paymentRequestId`. A referência guarda-se em `EMISPaymentReference`,
  que já tem os campos.
- **Regras impostas pela base, mesmo que a aplicação erre:** o pedido só muda de estado, uma vez; «pago» só com
  um pagamento confirmado do próprio pedido; um só pagamento em curso por pedido; o pagamento tem o cliente, o
  montante e a moeda do pedido; um só débito por pedido e um só crédito por pagamento, para um aviso repetido
  não duplicar.
- **Permissão nova `payment:request`** (criar pedido, cancelar, gerar nova referência), para `OWNER` e
  `FINANCE_MANAGER`. Entra primeiro no [rbac.md](../security/rbac.md). Ver os pedidos usa a `payment:read`.
- **Rotas:** acções do backoffice com `Idempotency-Key`; `GET /pagar/[codigo]` (público, não indexável, pelo hash
  do código); `GET /api/pagar/[codigo]/estado` (leitura mínima; chama o verificador, que consulta o gateway no
  máximo uma vez de 10 em 10 segundos por pagamento); `POST /api/payments/appypay/webhook` (exige o cabeçalho
  secreto, guarda o corpo bruto, ignora repetidos e identificadores de outro sistema); tarefa
  `deploy/payments-reconcile.sh`.
- **Página pública:** só o primeiro nome do cliente, a descrição, o montante e os dados para pagar. Nunca o NIF,
  o e-mail nem o telefone.
- **Segredos:** quatro valores em `/etc/versao-studio/secrets`, postos pelo responsável com
  `deploy/configure-payments.sh set` (ADR-018). Nada em `NEXT_PUBLIC_*`, no repositório ou nos registos.

Os contratos completos, os riscos e a observabilidade estão na proposta (§3, §7 e §9).

## 4. Fica de fora (fases seguintes, cada uma com aprovação)

- **Fase B:** Multicaixa Express, pelo caminho que a D1 escolher. Se for o iframe da EMIS, entra um segundo
  adaptador e a CSP passa a permitir o endereço da EMIS só na página de pagamento.
- **Fase C:** compra directa de serviços de preço fixo, com o montante calculado no servidor a partir da tabela.
- Emitir facturas (continua no VN INVOICE), reservas com agenda, Stripe, Unitel Money, reembolsos automáticos e
  pagamentos recorrentes.

## 5. Consequências

- O download protegido passa a abrir sozinho ao cliente que pagou, e só a esse. Hoje não abre a ninguém sem a
  libertação manual.
- Se só o sinal foi cobrado e pago, o saldo é zero e o download abria. Por isso, ao publicar um entregável
  protegido, a página mostra o que foi cobrado e pago no projecto e pede confirmação de que o total está registado.
- A aplicação do EasyPay é partilhada: o movimento do site e o do VN INVOICE aparecem juntos no portal do banco e
  separam-se pelo prefixo. Se a conta tiver o limite de 100.000 AOA, é partilhado.
- **Custo novo:** uma comissão por cobrança paga. O único valor conhecido é de 25,00 Kz numa referência de
  6.500,00 Kz (VN INVOICE, 03/12). Falta a tabela do banco. Cada comissão entra no livro-razão.
- Sem custos de alojamento e sem fornecedor de alojamento novo: corre na aplicação e no servidor que já existem.
- Sem assinatura no webhook, a consulta ao gateway é obrigatória e a tarefa periódica também.
- Rollback: as migrações só acrescentam. Desligar é retirar a permissão `payment:request` e parar a tarefa; os
  pedidos e os lançamentos ficam. A alínea do download volta atrás com a reversão do commit.

## 6. O que tem de existir antes de produção

| # | O quê | De quem |
|---|---|---|
| 1 | ~~A aprovação deste ADR~~ Dada a 03/12 | Responsável |
| 2 | ~~A autorização do custo~~ Dada a 14/12 («Sim, aprovo»), com o valor conhecido do VN INVOICE (25,00 Kz em 6.500,00 Kz). A tabela de comissões do banco continua por receber: decide o D1 | Banco e responsável |
| 3 | ~~Saber se as credenciais do portal servem no ambiente de testes~~ Substituído a 14/12, com a mesma aprovação, por um ensaio real de 100,00 Kz em produção, como o D-34 do VN INVOICE ([roteiro](../release/pagamentos-ligar-roteiro.md) §5) | Responsável |
| 4 | O segredo da API do site, a segunda chave da aplicação e o webhook dessa chave | Responsável, no portal |

Os pontos 3 e 4 não impedem o domínio, o modelo de dados nem os testes com o adaptador falso. Impedem o roteiro no
ambiente de testes do gateway e a entrada em produção.

**Nota de 14/12, sobre a D4 e a consulta (§3), sem mudar nenhuma decisão.** A AppyPay respondeu ao VN INVOICE, a
03/12, que a validade da referência se define no portal do EasyPay. A D4 já previa o caso: «se não deixar, ficam as
24 horas do banco» e o site guarda a data que vem na resposta. Por isso o adaptador deixa de enviar
`paymentInfo.dueDate`, campo que o VN INVOICE nunca usou. A consulta continua a ser a única que confirma; passa a ir
primeiro pelo identificador da cobrança (`GET /charges/{id}`), o caminho que o VN INVOICE provou em produção, e só
depois pela procura pelo identificador nosso. Nos dois casos só conta a cobrança que traz o identificador nosso.

## 7. Testes

Os seis testes obrigatórios do ADR-006 aplicam-se. Além desses: unitários do domínio e do adaptador (contra um
servidor HTTP falso), base de dados (RLS da `PaymentRequest`, unicidade do `merchantRef`, livro-razão só de
acrescentar, um só pagamento em curso por pedido), e2e do pedido e do download, uma mutação por regra de dinheiro
(incluindo a condição «pelo menos uma cobrança») e o roteiro manual no ambiente de testes do gateway. A lista
completa e os dez critérios de aceite estão na proposta (§8 e §10).
