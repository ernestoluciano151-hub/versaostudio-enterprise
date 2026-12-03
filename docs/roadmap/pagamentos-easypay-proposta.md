# Proposta: pagamentos automáticos em kwanzas pelo EasyPay (Banco BCS)

**Estado:** entregue para aprovação a 03/12/2026, actualizada no mesmo dia com os três guias do banco. **D2 aprovada a
03/12 («Pedido no backoffice») e D3 a D9 aprovadas a 03/12 («aprovado»)**; falta a D1 · **Branch:** `docs/pagamentos-easypay-proposta`
(a partir de `rebuild/hetzner` em `d780214`) · **Segue:** [ADR-006](../adr/ADR-006-stripe-emis-hibrido.md) e
[payments-strategy.md](../operations/payments-strategy.md)

Pedido do responsável a 03/12: ver a área de programadores do EasyPay e as formas de cobrar os serviços no site de
forma automática. Esta proposta descreve a integração por API. Nada de código antes da aprovação (CLAUDE.md, «Ordem de
trabalho obrigatória»). O ADR (o número livre seguinte, hoje 046) só é escrito depois das decisões do §11, porque
duas delas dependem de informação que o responsável ainda vai enviar (§12).

---

## 0. Resumo

- O EasyPay do Banco BCS corre sobre o gateway **AppyPay**. Tem uma API com ambiente de testes, cobrança por
  **referência** e por **Multicaixa Express**, aviso por webhook e consulta do estado de cada cobrança.
- O desenho já aprovado no ADR-006 serve sem mudanças de fundo: o webhook é só um gatilho, o servidor confirma
  sempre o estado no gateway, e uma tarefa periódica apanha os avisos perdidos. O ADR-006 já previa a AppyPay como
  mais um adaptador.
- A conta só tem hoje a **referência** activa. A proposta começa por aí e junta o Multicaixa Express quando o banco
  o activar.
- Começa-se pelo **pedido de pagamento** (D2, aprovada a 03/12): o Financeiro cria a cobrança no backoffice e o cliente paga numa
  página do site. A compra directa de pacotes de preço fixo vem a seguir, sobre a mesma base.

---

## 1. O que foi visto (03/12)

Lido no portal do EasyPay e na documentação pública da AppyPay. Nada foi criado nem alterado na conta, e nenhum
segredo foi lido.

**Conta**

| Ponto | O que está |
|---|---|
| Titular | Versão de Negócios (NIF 5002174308). A Versão Digital é uma marca desta empresa (responsável, 03/12) |
| Aplicações | Duas, «VN COMMERCE» e «VERSAO REF BCS», ambas só de referência |
| Movimento | 2 transacções, 37 300 AOA, por referência |
| Credenciais | Segredo da API (com validade), chave do widget e chave da aplicação |
| Webhooks | Nenhum configurado |
| Widgets | «Chegam em breve» |
| Verificação | A organização aparece como «Conta verificada»; o painel ainda mostra «Verificação em curso» e as duas contas bancárias estão «Pendente» |

**API (versão 2.0)**

| Ponto | O que a documentação diz |
|---|---|
| Ambientes | Testes `gwy-api-tst.appypay.co.ao`, produção `gwy-api.appypay.co.ao` |
| Autenticação | OAuth2, credenciais de cliente; o token dura 1 hora |
| Criar cobrança | `POST /charges`: montante, moeda (só AOA), descrição, identificador nosso (até 15 letras e algarismos) e método |
| Consultar cobrança | `GET /charges/{id}`, também pelo identificador nosso. Devolve o estado, o montante e a comissão |
| Estados | `Requested`, `Pending`, `Success`, `Failed` |
| Síncrono ou assíncrono | Síncrono por omissão (pode demorar até 90 s); assíncrono devolve 202 e avisa por webhook |
| Webhook | Um `POST` com o identificador, o montante e o estado. Obrigatório para a referência. A documentação não mostra assinatura |

**Guias do banco (recebidos do responsável a 03/12) e o que conferi no portal**

Os guias 07 (credenciais), 08 (chave da aplicação) e 09 (webhook) são da versão 1.0.9 do portal. O portal da conta
está na 1.2.34 e alguns ecrãs mudaram; onde diferem, vale o que está no portal.

| Ponto | O que fica confirmado |
|---|---|
| Pedido do token | `https://login.microsoftonline.com/auth.appypay.co.ao/oauth2/token`, em formulário, com `grant_type=client_credentials`, `client_id`, `client_secret` e `resource` |
| `resource` por ambiente | Produção `bee57785-7a19-4f1c-9c8d-aa03f2f0e333`; testes `2aed7612-de64-46b5-9e59-1f48f8902d14`. São identificadores do ambiente, não segredos |
| Segredo da API | Cria-se em «Credenciais», com nome e data de expiração. Aparece uma só vez; o portal não o guarda |
| Chave da aplicação | Em «Aplicações», no separador «Programador». O método da cobrança é o prefixo mais a chave: `REF_<chave>` ou `GPO_<chave>`. Uma aplicação pode ter várias chaves |
| Webhook | No portal actual cria-se em «Programadores → Webhooks»: uma ou várias aplicações, nome, endereço `https`, método HTTP, tipo (transaccional ou não) e **parâmetros do tipo cabeçalho**, com nome e valor |
| Multicaixa Express | «Adicionar aplicação» oferece Multicaixa Express e Referência, em «adesão normal, liquidação gerida pelo Banco». Não avancei no formulário |
| Limite | Um ecrã do guia 07 mostra o aviso «conta limitada a 100.000 AOA até à verificação». A nossa conta ainda mostra «Verificação em curso»; falta confirmar se o limite se aplica |
| Comissões | «Facturação» não tem facturas nem taxas lançadas. Os guias não falam de comissões |

O guia 07 traz um exemplo com um identificador e um segredo preenchidos. Não foram copiados para aqui e não devem
ser usados.

**Portal da EMIS (Gateway de Pagamentos Online), visto a 03/12**

O responsável tem também uma conta directa na EMIS, em nome da Versão de Negócios. Foi vista sem alterar nada.

| Ponto | O que está |
|---|---|
| Conta | Comerciante activo, com um estabelecimento |
| Terminal | Um terminal virtual, «VN COMMERCE», aberto desde 17/07/2026, em kwanzas |
| Movimento | Nenhum pagamento; só aberturas e fechos de período |
| Terminal digital | Nenhum. O portal diz «para adicionar terminais de pagamento à sua conta, contacte o seu banco» |
| Integração | O portal não tem área de programadores nem código de iframe para colar. **Tem o token de frame**, no painel da conta (ícone da loja, separador «Comerciantes»), com um botão para o renovar. Mostrado pelo responsável a 03/12; na primeira leitura esse painel escapou |

O iframe da EMIS não é um código fixo que se cole no site. Segundo o [ADR-006](../adr/ADR-006-stripe-emis-hibrido.md),
o servidor pede um token novo para cada pagamento, com o token de frame, e só depois mostra o iframe. O token de
frame é uma credencial: fica só no servidor, posto pelo responsável, e nunca vai para o browser nem para o
repositório.

O guia de integração continua em falta. Sem credenciais, os endereços `…/portal/frameToken` e `…/portal/frame` do
gateway respondem (500 e 301), e um endereço inventado dá 404: é coerente com existirem, mas não prova o formato do
pedido nem do retorno.

O token de frame apareceu numa captura de ecrã na conversa de 03/12. Recomenda-se renová-lo no portal antes de o
pôr no servidor.

**Métodos**

| Método | Como paga o cliente | Prazo | Reembolso pela API | Estado na conta |
|---|---|---|---|---|
| Referência (REF) | Multicaixa, banco ou aplicação do banco | 72 h por omissão | Não | Activo |
| Multicaixa Express (GPO) | Aprova na aplicação, com o número de telemóvel | 60 s | Sim | Por activar |
| Unitel Money (UMM) | Aprova no telemóvel | 30 s | Sim | Por activar |

---

## 2. Requisitos

**Fase A: pedido de pagamento por referência**

1. O Financeiro cria um **pedido de pagamento** no backoffice: cliente, descrição, montante e, se houver, o projecto.
   O montante é escrito por quem tem a permissão e fica guardado no servidor.
2. O sistema gera um link `/pagar/<código>` para enviar pelo WhatsApp, com «Copiar mensagem», como nos convites.
3. Na página, o cliente vê a quem paga, o quê, quanto, e a **entidade, a referência e a validade**. Não precisa de
   conta.
4. Quando o cliente paga, o sistema confirma sozinho: o pedido passa a «Pago», o Financeiro é avisado e o cliente
   recebe um comprovativo por e-mail, se tiver dado o e-mail.
5. Um pedido por pagar expira com a referência. O Financeiro pode cancelar um pedido por pagar ou gerar outro.
6. O painel do Financeiro lista os pedidos com o estado.

**Fase B: Multicaixa Express na mesma página.** O cliente escolhe entre referência e Multicaixa Express, escreve o
número e aprova na aplicação. Só depois de o banco activar o método.

**Fase C: compra directa no site.** Para os serviços de preço fixo, o cliente escolhe o pacote, deixa o contacto e
paga. O pedido de pagamento nasce sozinho, com o montante calculado no servidor a partir da tabela de preços.

**Fora desta proposta:** emitir facturas (continua no VN INVOICE), reservas com agenda, Stripe, Unitel Money,
reembolsos automáticos, pagamentos recorrentes e o widget.

---

## 3. Riscos

| Risco | Mitigação |
|---|---|
| Webhook forjado ou repetido | Serve só de gatilho: o servidor consulta a cobrança no gateway antes de mudar qualquer estado. Um cabeçalho secreto configurado no portal e comparado em tempo constante, limite de pedidos, corpo bruto guardado antes de ser lido, repetidos ignorados |
| Webhook perdido | Tarefa de reconciliação de 5 em 5 minutos sobre os pagamentos por confirmar, até a referência expirar |
| Montante adulterado | O montante nunca vem do browser. O que o gateway devolve é comparado com o guardado; se diferir, não confirma e alerta |
| Cobrança duplicada por repetição ou falha de rede | `Idempotency-Key` na nossa rota; identificador nosso único por pagamento; antes de repetir um pedido ao gateway, consulta-se por esse identificador |
| Erros de arredondamento | A API recebe o montante em decimal. Guardamos em cêntimos (`BigInt`) e convertemos por texto, sem contas em vírgula flutuante |
| Segredo da API a expirar | O segredo tem validade. A data fica registada (sem o segredo) e o `monitor.sh` avisa 30 dias antes |
| Segredos expostos | Ficam em `/etc/versao-studio/secrets`, postos pelo responsável com um script, como os outros. Nada em `NEXT_PUBLIC_*`, nada nos registos |
| Gateway em baixo | A página mostra «tente daqui a pouco» e não cria pagamentos presos. O WhatsApp fica como alternativa visível |
| O cliente desconfia do nome | No Multicaixa aparece «Versão de Negócios». A página de pagamento diz as duas coisas: a marca e a empresa (D5) |
| Reembolso de uma referência | Não há pela API. Fica um processo manual, com registo e `AuditLog` (D7) |
| Custos | As comissões não estão na documentação pública. Têm de ser conhecidas antes da aprovação (§12) |

---

## 4. Arquitectura

Segue o ADR-006 sem mudar as regras: livro-razão só de acrescentar, estado nunca mudado por confiança num aviso, um
só verificador para todos os caminhos.

```
Financeiro cria o pedido ─▶ Payment(INITIATED) ─▶ POST /charges (REF) ─▶ Payment(PENDING) + referência

cliente paga no Multicaixa
        │
        ├─ webhook do gateway ──┐
        └─ tarefa de 5 em 5 min ┴─▶ verificar(pagamento) ─▶ GET /charges/{id}
                                          ├─ Success ─▶ CAPTURED + livro-razão + evento PaymentCaptured
                                          ├─ Failed  ─▶ FAILED
                                          └─ outro   ─▶ fica; volta no ciclo seguinte

PaymentCaptured ─▶ pedido «Pago» ─▶ aviso ao Financeiro ─▶ comprovativo ao cliente
```

- **Porto** `PaymentGateway` em `application/`, com `createCharge`, `getCharge` e, na Fase B, `refund`.
- **Adaptador** `infra/payments/appypay`: token em cache até perto da validade, tempos limite, repetição só em
  leituras. É o único sítio que conhece a AppyPay.
- **Adaptador falso** para desenvolvimento e testes, recusado em produção no arranque.
- **Sem widget e sem iframe.** A referência e o Multicaixa Express não pedem dados de cartão, por isso a CSP do
  site não muda e não entra nenhum script de terceiros.
- **Sem custos de alojamento novos:** corre na aplicação e no servidor que já existem.

---

## 5. Domínio

Em `domain/billing/`, sem Prisma, Next nem rede:

- A máquina de estados de `Payment` de [payments-strategy.md](../operations/payments-strategy.md) §2, tal como está.
- A tradução dos estados do gateway: `Requested` e `Pending` ficam `PENDING`, `Success` passa a `CAPTURED`, `Failed`
  passa a `FAILED`. Um estado desconhecido não muda nada e alerta.
- A conversão entre cêntimos e o decimal da API, nos dois sentidos, por texto.
- O gerador do identificador nosso: 15 letras e algarismos, único.
- As regras do pedido de pagamento: quem pode criar e cancelar, quando expira, que só um pagamento por pedido pode
  estar em curso.

---

## 6. Modelo de dados

As tabelas `Payment`, `PaymentProviderEvent`, `LedgerEntry`, `IdempotencyRecord` e `EMISPaymentReference` já existem
(ADR-012). As migrações desta proposta só acrescentam; nenhuma apaga nem renomeia.

| Mudança | Para quê |
|---|---|
| Valor novo `APPYPAY` em `PaymentProvider` | Distinguir o gateway da EMIS directa |
| Coluna `Payment.merchantRef` (15 caracteres, única) | O identificador nosso que a API exige; o `id` actual é maior do que o limite |
| Tabela `PaymentRequest` | O pedido de pagamento: cliente, projecto opcional, descrição, montante em cêntimos, moeda, hash do código do link, validade, estado, quem criou e quem cancelou |
| Ligação `Payment.paymentRequestId` | Saber que pagamento pertence a que pedido |

A referência (entidade, número e validade) guarda-se em `EMISPaymentReference`, que já tem esses campos. O nome da
tabela fica, para não haver uma migração de renomeação.

`PaymentRequest` tem RLS por organização, como as outras tabelas de cliente, e as escritas geram `AuditLog`.

---

## 7. Contratos

| Rota | Quem | O que faz |
|---|---|---|
| Acção no backoffice «Novo pedido de pagamento» | `payment:request` | Valida (Zod), cria o pedido, o `Payment` e a cobrança. Exige `Idempotency-Key` |
| Acção «Cancelar pedido» | `payment:request` | Só pedidos por pagar. Com motivo |
| `GET /pagar/[codigo]` | Público | Mostra o pedido pelo hash do código. Não indexável. Com limite de pedidos |
| `GET /api/pagar/[codigo]/estado` | Público | Só leitura do estado, para a página se actualizar sozinha |
| `POST /api/payments/appypay/webhook` | Gateway | Exige o cabeçalho secreto; sem ele responde 401 e não guarda nada. Com ele, guarda o corpo bruto, ignora repetidos e desconhecidos, chama o verificador e responde 200 |
| Tarefa `deploy/payments-reconcile.sh` | Servidor, de 5 em 5 min | Chama o verificador para os pagamentos por confirmar. No padrão do `storage-reconcile.sh` |

Permissão nova **`payment:request`** (criar e cancelar pedidos), para `OWNER` e `FINANCE_MANAGER`. Entra primeiro no
[rbac.md](../security/rbac.md), que é a fonte única. Ver os pedidos usa a `payment:read` que já existe.

A página pública nunca devolve o NIF, o e-mail nem o telefone do cliente: só o primeiro nome, a descrição, o
montante e os dados para pagar.

---

## 8. Testes

Os seis testes obrigatórios do ADR-006 aplicam-se todos. Além desses:

| Bateria | O que prova |
|---|---|
| Unitários (domínio) | Máquina de estados, tradução de estados, conversão de montantes sem perda, identificador de 15 caracteres, regras do pedido |
| Unitários (adaptador) | Contra um servidor HTTP falso: token em cache e renovado, tempos limite, erro do gateway não deixa pagamento preso, segredos fora dos registos |
| Base de dados | RLS da `PaymentRequest`, unicidade do `merchantRef`, livro-razão só de acrescentar, um só pagamento em curso por pedido |
| e2e | Criar o pedido, abrir o link, pagar (gateway falso) e ver «Pago»; webhook forjado não confirma; webhook repetido não duplica; sem webhook, a reconciliação confirma; pedido expirado; outro papel não cria pedidos |
| Mutações | Uma por regra de dinheiro: comparação do montante, consulta ao gateway antes de confirmar, tratamento de repetidos |
| Ambiente de testes do gateway | Roteiro manual com as credenciais de teste, antes de produção: criar uma referência, pagá-la e ver o aviso |

---

## 9. Observabilidade

- **Registos estruturados** de cada passo, com o identificador do pagamento e sem segredos nem telefones completos.
- **`monitor.sh`:** pagamentos por confirmar há mais tempo do que o esperado, falhas seguidas do gateway, webhooks
  recusados, validade do segredo da API.
- **`verify.sh`:** os segredos existem, a rota do webhook recusa um pedido sem o cabeçalho secreto, a tarefa de reconciliação está
  instalada, a página `/pagar` de um código que não existe dá 404.
- **Runbook** de divergência: o de [payments-strategy.md](../operations/payments-strategy.md) §8, com os passos do
  portal do EasyPay.

---

## 10. Critérios de aceite

1. Um pedido criado no backoffice dá uma referência válida no ambiente de testes do gateway.
2. Pago no ambiente de testes, o pedido passa a «Pago» em menos de 1 minuto com webhook e em menos de 6 sem ele.
3. Um webhook com estado falso não muda nenhum pagamento.
4. O montante confirmado é sempre igual ao guardado; uma diferença bloqueia e alerta.
5. O livro-razão tem uma entrada por pagamento recebido e outra pela comissão, quando houver.
6. Nenhum segredo aparece no código, nos registos, nas respostas nem no browser.
7. `tsc`, lint, unitários, base de dados, mutações, build e e2e completo a passar; CI com os 6 checks verdes.
8. O responsável faz um pagamento real de valor baixo em produção e vê-o confirmado, antes de enviar links a
   clientes.

---

## 11. Decisões a aprovar

| # | Decisão | Recomendação |
|---|---|---|
| D1 | Fornecedor dos pagamentos em kwanzas | **Por aprovar.** Referência pelo EasyPay (AppyPay), por API, que já está activa. Para o Multicaixa Express há dois caminhos, a decidir na Fase B com as comissões de cada um: a aplicação de Multicaixa Express do EasyPay, pela mesma API, ou o iframe da EMIS directa, que já tem token de frame e precisa do guia do banco. O porto `PaymentGateway` serve os dois |
| D2 | Por onde começar | **Aprovada a 03/12 («Pedido no backoffice»).** Pedido de pagamento criado no backoffice (Fase A). Serve já os serviços por orçamento, que são a maioria, e não depende da tabela de preços nem das reservas. A compra directa no site (Fase C) vem depois, sobre a mesma base |
| D3 | Métodos | **Aprovada a 03/12.** Referência agora; Multicaixa Express quando o banco activar; Unitel Money fica de fora |
| D4 | Validade da referência | **Aprovada a 03/12.** 72 horas, o valor por omissão do gateway e o que a estratégia de pagamentos já previa |
| D5 | Nome mostrado a quem paga | **Aprovada a 03/12.** «Versão Digital, uma marca da Versão de Negócios», com o NIF, para coincidir com o que aparece no Multicaixa |
| D6 | Documento entregue ao cliente | **Aprovada a 03/12.** Um comprovativo de pagamento por e-mail. A factura continua a ser emitida no VN INVOICE; o Financeiro recebe o aviso «pago, por facturar» |
| D7 | Reembolsos | **Aprovada a 03/12.** Manuais na Fase A, com registo. Automáticos só com o Multicaixa Express, numa fase própria |
| D8 | Widget | **Aprovada a 03/12.** Não usar: o montante ficaria definido na página, contra a regra 2 do projecto, e obrigava a abrir a CSP a um script de terceiros |
| D9 | Aplicação no portal | **Aprovada a 03/12.** Uma aplicação de referência nova só para o site, com a sua chave e o seu webhook, para separar o movimento das duas que já existem. A de Multicaixa Express pede-se no mesmo ecrã (Fase B) |

---

## 12. O que falta do responsável e do banco

| # | O quê | Bloqueia |
|---|---|---|
| 1 | Da EMIS, pelo banco: o guia de integração do iframe (pedido do token, retorno e consulta do estado), o ambiente de testes e as comissões. O token de frame já existe no portal | O iframe da EMIS (Fase B) |
| 2 | ~~A documentação recebida por e-mail do banco~~ Recebidos a 03/12 os guias 07, 08 e 09. Os outros guias da série (01 a 06 e seguintes), se existirem, ajudam | Nada |
| 3 | Comissões por método e por transacção. Não estão nos guias nem no portal | A aprovação: é um custo novo |
| 4 | Se as credenciais do portal servem no ambiente de testes com o `resource` de testes, ou se há credenciais próprias | Começar a Fase A |
| 5 | ~~Defesa do webhook~~ Resolvido em parte: o portal deixa pôr um cabeçalho secreto. Continua sem assinatura documentada, por isso a consulta ao gateway mantém-se obrigatória | Nada |
| 6 | ~~O endereço do pedido do token~~ Confirmado no guia 07. Faltam os campos da referência na resposta, que se confirmam no ambiente de testes | O adaptador |
| 7 | Se as contas bancárias «Pendente» impedem os levantamentos | Receber o dinheiro |
| 8 | Com o contabilista: se o comprovativo e a factura emitida depois servem (D6) | D6 |
| 9 | Se a conta está limitada a 100.000 AOA enquanto mostra «Verificação em curso» | Pedidos de valor alto |

**Ponto à parte:** o rodapé do site diz «Versão Digital, Lda.» com o NIF 5002174308, que é o da Versão de Negócios.
Se a Versão Digital é uma marca, o nome legal mostrado no site devia ser o da empresa. Não mexi; fica para decisão.

As credenciais são postas pelo responsável directamente no servidor, com um script novo no padrão dos outros
(`deploy/configure-payments.sh set`). Nunca passam pelo chat nem pelo repositório. São quatro valores: o
identificador do cliente, o segredo da API, a chave da aplicação e o valor do cabeçalho do webhook. O mesmo script
gera o valor do cabeçalho e mostra-o uma vez, para o responsável o colar no portal.

---

## Fontes

- Portal do EasyPay, área «Programadores» (`easypay.bancobcs.ao`), lido a 03/12/2026.
- Documentação da AppyPay (`appypay.stoplight.io/docs/appypay-payment-gateway`), lida a 03/12/2026: introdução,
  métodos de pagamento, cobranças, autenticação, webhook de cobranças, widget, «Post a Charge» e «Get a charge».
- Guias do banco, feitos na versão 1.0.9 do portal, recebidos do responsável a 03/12/2026: «07 - Gerir e criar Client
  Secret & Client ID», «08 - Gerir API Key» e «09 - Configurar webhook».
- Portal do EasyPay a 03/12/2026, sem guardar nada: formulário «Novo webhook», formulário «Adicionar aplicação» e
  «Facturação».
- Portal da EMIS (`pagamentonline.emis.co.ao`), visto a 03/12/2026: pedidos, movimentos, gestão e código QR.
- Não lido: erros, documentos fiscais, transferências e o guia de migração. O exemplo de resposta da referência não
  abriu; os campos confirmam-se no ambiente de testes.
