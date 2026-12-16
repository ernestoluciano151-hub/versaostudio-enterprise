# Proposta: pagamentos automáticos em kwanzas pelo EasyPay (Banco BCS)

**Estado:** entregue para aprovação a 03/12/2026, actualizada no mesmo dia com os três guias do banco, a
documentação da EMIS e as notas da integração no VN INVOICE. **D2 aprovada a 03/12 («Pedido no backoffice») e D3 a D9
aprovadas a 03/12 («aprovado»)**. Mais tarde no mesmo dia o responsável alterou a D3 (entram os dois métodos) e a D9
(a mesma aplicação que o VN INVOICE usa) e pediu o bloqueio do download até ao pagamento. **A 03/12, à tarde, o
responsável decidiu as quatro que faltavam:** D1 adiada até haver comissões (avança só a referência), D4 lida do
banco, D10 e D11 aprovadas · **Branch:** `docs/pagamentos-easypay-proposta`
(a partir de `rebuild/hetzner` em `d780214`) · **Segue:** [ADR-006](../adr/ADR-006-stripe-emis-hibrido.md) e
[payments-strategy.md](../operations/payments-strategy.md)

Pedido do responsável a 03/12: ver a área de programadores do EasyPay e as formas de cobrar os serviços no site de
forma automática. Esta proposta descreve a integração por API. Nada de código antes da aprovação (CLAUDE.md, «Ordem de
trabalho obrigatória»). As decisões do §11 estão tomadas e passam para o
[ADR-046](../adr/ADR-046-pagamentos-por-referencia-easypay.md), que cobre a Fase A. O código só começa com o ADR
aprovado e com as comissões da referência conhecidas (§12, ponto 3).

---

## 0. Resumo

- O EasyPay do Banco BCS corre sobre o gateway **AppyPay**. Tem uma API com ambiente de testes, cobrança por
  **referência** e por **Multicaixa Express**, aviso por webhook e consulta do estado de cada cobrança.
- O desenho já aprovado no ADR-006 serve sem mudanças de fundo: o webhook é só um gatilho, o servidor confirma
  sempre o estado no gateway, e uma tarefa periódica apanha os avisos perdidos. O ADR-006 já previa a AppyPay como
  mais um adaptador.
- A conta do EasyPay só tem hoje a **referência** activa. A proposta começa por aí. O **Multicaixa Express** também
  entra (D3), mas o caminho, pelo EasyPay ou pelo iframe da EMIS, só se escolhe com a tabela de comissões do banco
  (D1, decidido a 03/12).
- O site usa a **mesma aplicação do EasyPay que o VN INVOICE**, a «VERSAO REF BCS» (D9), com um prefixo próprio nos
  identificadores e um segredo da API só seu.
- Começa-se pelo **pedido de pagamento** (D2, aprovada a 03/12): o Financeiro cria a cobrança no backoffice e o cliente paga numa
  página do site. A compra directa de pacotes de preço fixo vem a seguir, sobre a mesma base.
- **Sem pagamento não há download** (pedido do responsável a 03/12). O portal do cliente já bloqueia os entregáveis
  protegidos de um projecto com saldo em dívida ([ADR-016](../adr/ADR-016-armazenamento-r2.md) §2.8), mas hoje
  nada escreve no livro-razão. Esta proposta liga as duas coisas: o pedido de pagamento cria a dívida, o pagamento
  confirmado salda-a e o download abre sozinho.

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
| Procurar pelo identificador nosso | `GET /charges?merchantTransactionId=<identificador>` devolve a lista `payments`. É a consulta que o adaptador usa (lido a 04/12). O exemplo da documentação escreve o parâmetro como `merchantTransactionID` |
| Validade da referência | Pede-se em `paymentInfo.dueDate`, no formato `2022-01-01T15:00:00`, sem fuso. Sem ela, o gateway calcula a data. A resposta traz `reference` com `referenceNumber`, `dueDate` e `entity` |
| Resposta de criar (referência) | `responseStatus.status` vem «Success» com o código 101 quando a referência fica **criada**. Não quer dizer paga: o adaptador nunca confirma um pagamento a partir desta resposta |
| Estados | `Requested`, `Pending`, `Success`, `Failed`. A página de erros lista também `Cancelled` e `Expired`, «não disponíveis em todos os métodos» |
| Síncrono ou assíncrono | Síncrono por omissão (pode demorar até 90 s); assíncrono devolve 202 e avisa por webhook |
| Webhook | Um `POST` com o identificador, o montante e o estado. Obrigatório para a referência. A documentação não mostra assinatura |

**Guias do banco (recebidos do responsável a 03/12) e o que conferi no portal**

Os guias 07 (credenciais), 08 (chave da aplicação) e 09 (webhook) são da versão 1.0.9 do portal. O portal da conta
está na 1.2.34 e alguns ecrãs mudaram; onde diferem, vale o que está no portal.

| Ponto | O que fica confirmado |
|---|---|
| Pedido do token | `https://login.microsoftonline.com/auth.appypay.co.ao/oauth2/token`, em formulário, com `grant_type=client_credentials`, `client_id`, `client_secret` e `resource` |
| Pedido do token no ambiente de testes | **Outro endereço**: `https://login.microsoftonline.com/appypaydev.onmicrosoft.com/oauth2/token` (documentação, lido a 04/12). Não muda só o `resource` |
| `resource` por ambiente | Produção `bee57785-7a19-4f1c-9c8d-aa03f2f0e333`; testes `2aed7612-de64-46b5-9e59-1f48f8902d14`. São identificadores do ambiente, não segredos |
| Segredo da API | Cria-se em «Credenciais», com nome e data de expiração. Aparece uma só vez; o portal não o guarda |
| Chave da aplicação | Em «Aplicações», no separador «Programador». O método da cobrança é o prefixo mais a chave: `REF_<chave>` ou `GPO_<chave>`. Uma aplicação pode ter várias chaves |
| Webhook | No portal actual cria-se em «Programadores → Webhooks»: uma ou várias aplicações, nome, endereço `https`, método HTTP, tipo (transaccional ou não) e **parâmetros do tipo cabeçalho**, com nome e valor |
| Multicaixa Express | «Adicionar aplicação» oferece Multicaixa Express e Referência, em «adesão normal, liquidação gerida pelo Banco». Não avancei no formulário |
| Limite | Um ecrã do guia 07 mostra o aviso «conta limitada a 100.000 AOA até à verificação». A nossa conta ainda mostra «Verificação em curso»; falta confirmar se o limite se aplica |
| Comissões | «Facturação» não tem facturas nem taxas lançadas. Os guias não falam de comissões |

O guia 07 traz um exemplo com um identificador e um segredo preenchidos. Não foram copiados para aqui e não devem
ser usados.

**Notas da integração do EasyPay no VN INVOICE (recebidas do responsável a 03/12)**

O VN INVOICE já fez esta integração. As notas confirmam o que está acima e acrescentam:

| Ponto | O que acrescentam |
|---|---|
| Estado no VN INVOICE | Ligado em produção: o token é aceite e o webhook está configurado. **O primeiro pagamento real por referência correu a 03/12/2026**: 6.500 Kz, pago no Multicaixa Express e confirmado em cerca de um minuto. Por saber, também do lado deles: comissões, limite da conta, devoluções, assinatura do webhook e endereços de origem |
| O que esse pagamento mostrou | A entidade é a 11620 e a referência tem 9 algarismos. **A validade real foi de 24 horas, não de 72.** No Multicaixa Express, o cliente vê a nossa descrição no campo «Informação». O EasyPay não manda e-mail nem SMS ao cliente quando não se envia o campo `notify` |
| Tempos e comissão desse pagamento | A confirmação veio pelo **webhook**, 7 segundos depois do pagamento; a consulta à API e a activação levaram mais 2 segundos. Ao criar a cobrança chegou logo um webhook com o estado `Pending`. **Comissão: 25,00 Kz em 6.500,00 Kz.** É um só caso: não diz se a comissão é fixa ou em percentagem |
| Lição para a página do cliente | O cliente paga noutra aplicação e volta. Uma página que se actualizava de 15 em 15 segundos pareceu atrasada. No VN INVOICE passou a perguntar pelo estado de 5 em 5 segundos e logo ao voltar à página |
| Aplicação que usam | «VERSAO REF BCS», com o webhook a apontar para o VN INVOICE. A «VN COMMERCE» tem chave própria e nenhum webhook |
| Identificador deles | Sempre 15 caracteres, a começar por «VN». O do site nunca começa por «VN» |
| Webhook por chave | No portal, cada chave de aplicação tem no máximo um webhook. Uma aplicação com várias chaves indica qual fica ligada ao webhook |
| Segredos da API | Há dois, ambos válidos: criar o segundo não invalidou o primeiro. O site pode ter o seu. O identificador do cliente e o `resource` são um só para a conta |
| Resposta da referência | Confirmados no pagamento real os campos `referenceNumber`, `entity` e `dueDate`. Falta saber se vêm dentro de `responseStatus.reference` ou de `reference` na raiz; o adaptador aceita os dois |
| Contas bancárias | As duas estão «Pendente». Uma tem o IBAN com 21 caracteres, quando devia ter 25 |
| `resource` | Não aparece no portal; só vem no guia 07. Um `resource` errado dá o erro `AADSTS90013` e um segredo errado dá `AADSTS7000215` |
| API de produção | A 03/12/2026 respondia «HTTP Error 500.30» a todos os pedidos. Mais tarde no mesmo dia, sem credenciais, os dois ambientes já respondiam 401, que é o esperado. Fica o registo de que a API de produção pode cair |
| Chave do método | O botão do portal copia só o identificador. O prefixo `REF_` ou `GPO_` é acrescentado por nós |
| Descrição da cobrança | Sem caracteres especiais |
| Identificador nosso | Até 15 letras e algarismos. Serve de chave de idempotência do lado do gateway |
| Webhook | Também se chega por «Aplicações → aplicação → Programador → Habilitar webhook». `POST`, tipo transaccional, com um cabeçalho fixo nos parâmetros. Não vem assinado: nada se activa pelo corpo dele |

**Portal da EMIS (Gateway de Pagamentos Online), visto a 03/12**

O responsável tem também uma conta directa na EMIS, em nome da Versão de Negócios. Foi vista sem alterar nada.

| Ponto | O que está |
|---|---|
| Conta | Comerciante activo, com um estabelecimento |
| Terminal | Um terminal virtual, «VN COMMERCE», aberto desde 17/07/2026, em kwanzas |
| Movimento | Nenhum pagamento; só aberturas e fechos de período |
| Terminal digital | Nenhum. O portal diz «para adicionar terminais de pagamento à sua conta, contacte o seu banco» |
| Integração | O portal não tem área de programadores nem código de iframe para colar. **Tem o token de frame**, no painel da conta (ícone da loja, separador «Comerciantes»), com um botão para o renovar. Mostrado pelo responsável a 03/12; na primeira leitura esse painel escapou |

O iframe da EMIS não é um código fixo que se cole no site: o servidor pede um token novo para cada pagamento, com o
token de frame, e só depois mostra o iframe. O token de frame é uma credencial: fica só no servidor, posto pelo
responsável, e nunca vai para o browser nem para o repositório. Apareceu numa captura de ecrã na conversa de 03/12;
recomenda-se renová-lo no portal antes de o pôr no servidor.

**Documentação da EMIS (recebida do responsável a 03/12)**

Quatro documentos: o manual de integração da API do GPO (v02.80, de 07/07/2023, 141 páginas), a folha de exemplos de
endpoints do frame (v2.01), o manual do utilizador do portal (v5.5, de 04/04/2023) e a ficha do comerciante. Os dois
manuais estão classificados como «Restrito»: ficam fora do repositório e aqui só entra o que é preciso para decidir.

A ficha do comerciante traz os dados de acesso ao portal, com a palavra-passe em claro. Não foi copiada. Recomenda-se
mudá-la no portal e não reenviar o ficheiro (§12).

A EMIS dá dois modelos de integração: o **webframe** (um iframe no site) e os **webservices REST**.

*Webframe, passo a passo*

| Passo | O que acontece |
|---|---|
| 1. Pedido do token da compra | O **servidor** faz `POST`, em JSON, para `https://gpo.emis.co.ao/online-payment-gateway/webframe/v1/frameToken`. A folha de exemplos usa o endereço antigo, `https://pagamentonline.emis.co.ao/online-payment-gateway/portal/frameToken`. O manual dá os dois |
| 2. Resposta | `id`, que é o token desta compra, e `timeToLive` em milissegundos (5 minutos no manual, 30 na folha de exemplos) |
| 3. Mostrar | Um `<iframe>` com `…/webframe/frame?token=<id>`, ou `…/portal/frame?token=<id>` no endereço antigo. Tamanho mínimo 562 x 816 px |
| 4. Retorno no browser | O iframe envia uma mensagem (`postMessage`, origem `https://gpo.emis.co.ao`) com o identificador da transacção, aceite ou recusada, ou vazia |
| 5. Retorno no servidor | A EMIS faz `POST` para o `callbackUrl` com os dados da transacção: identificador, montante, estado (por exemplo `ACCEPTED`), tipo, a nossa referência, o terminal e a moeda |

*Campos do pedido do token*

| Campo | Regra |
|---|---|
| `reference` | Obrigatório. Até 15 letras e algarismos, única. Uma referência já usada é recusada (erro 101), mesmo que o pagamento anterior tenha falhado |
| `amount` | Obrigatório. A tabela do manual diz que os dois últimos algarismos são as casas decimais, o exemplo do manual usa `"123.12"` e a folha de exemplos usa `200`. **Tem de ser confirmado** antes de qualquer pagamento real |
| `token` | Obrigatório. O token de frame da conta |
| `terminal` | Opcional. Sem ele, a EMIS usa o terminal principal |
| `mobile` | Multicaixa Express pelo número: `PAYMENT` (cobra logo), `AUTHORIZATION` (só cativa) ou `DISABLED`. Por omissão `AUTHORIZATION` |
| `qrCode` | Multicaixa Express por código QR: `PAYMENT` ou `DISABLED`. Por omissão `DISABLED` |
| `card` | Cartão: `AUTHORIZATION` ou `DISABLED`. Por omissão `AUTHORIZATION` |
| `cssUrl` | Opcional. Uma folha de estilos nossa, em `https` |
| `callbackUrl` | O endereço do retorno no servidor |

Erros do pedido: 100 (falta a referência), 101 (referência já usada), 102 (montante inválido), 103 (sem acesso ao
terminal), 104 (token de frame inválido), 105 e 106 (folha de estilos), 107 (todos os métodos desligados) e 201 (erro
interno). O iframe, de propósito, não diz ao cliente qual foi o problema da conta ou do terminal.

*O que isto implica*

- **Cobrar logo ou só cativar.** Com `AUTHORIZATION` o dinheiro fica cativo e a cobrança é um segundo passo, no
  portal ou pela API REST. O cartão só funciona assim. Para o site serve `mobile` e `qrCode` em `PAYMENT` e `card`
  em `DISABLED`: o cliente paga pelo Multicaixa Express e a cobrança é imediata.
- **Consulta do estado.** O retorno no servidor traz o estado, mas é um aviso externo. A consulta (uma transacção
  ou uma referência) só existe na API REST, que pede um certificado de cliente e um token emitidos pela EMIS. Sem
  esse acesso, o iframe não cumpre a regra 3 do projecto (§12).
- **Terminal.** Só aceita pagamentos aberto. Abrir e fechar pede o cartão de supervisor. O fecho manda transferir os
  fundos para a conta e apura as comissões. O portal deixa agendar um fecho automático diário, que fecha e volta a
  abrir.
- **Devoluções.** No portal, no detalhe do pedido, totais ou parciais, dentro do prazo que a rede definir e com
  saldo no terminal. Pela API REST pedem o supervisor.
- **Comissões.** Nenhum documento traz valores. O portal mostra o total gasto em comissões.
- **Ambiente de testes.** A ficha do comerciante só traz os endereços de produção.
- **Obrigações do comerciante** (folha de exemplos): chamar ao método «Pagamento Online», «Pagar pelo MULTICAIXA
  Express» ou «PAGAR ONLINE»; dizer ao cliente que o número tem de estar activo no Multicaixa Express, que a
  confirmação se faz na aplicação e que o código QR se lê no menu «COMPRAS»; não aceita cartões internacionais; o
  uso do logótipo pede-se à EMIS.

**Métodos**

| Método | Como paga o cliente | Prazo | Reembolso pela API | Estado na conta |
|---|---|---|---|---|
| Referência (REF) | Multicaixa, banco ou aplicação do banco | 72 h na documentação; 24 h no pagamento real de 03/12 | Não | Activo |
| Multicaixa Express (GPO) | Aprova na aplicação, com o número de telemóvel | 60 s | Sim | Por activar |
| Unitel Money (UMM) | Aprova no telemóvel | 30 s | Sim | Por activar |

---

## 2. Requisitos

**Fase A: pedido de pagamento por referência**

1. O comercial cria um **pedido de pagamento** no backoffice: cliente, descrição, montante e, se houver, o projecto.
   Serve para qualquer serviço, incluindo os feitos no local, como fotos no estúdio. O montante é escrito por quem
   tem a permissão e fica guardado no servidor. O comercial é o papel «Financeiro e comercial»
   (`FINANCE_MANAGER`), que desde o ADR-040 inclui o antigo `SALES`.
2. O backoffice mostra logo a **entidade e a referência**, para dar ao cliente no balcão, e um link
   `/pagar/<código>` para enviar pelo WhatsApp, com «Copiar mensagem», como nos convites.
3. Na página, o cliente vê a quem paga, o quê, quanto, e a **entidade, a referência e a validade**. Não precisa de
   conta.
4. Quando o cliente paga, o sistema confirma sozinho: o pedido passa a «Pago», o Financeiro é avisado e o cliente
   recebe um comprovativo por e-mail, se tiver dado o e-mail.
5. A referência expira; a dívida não (D11). Num pedido por pagar com a referência expirada, o comercial gera uma
   referência nova no mesmo pedido. Cancelar um pedido por pagar pede um motivo.
6. O painel do Financeiro lista os pedidos com o estado.
7. **Download só depois de pago.** Um pedido ligado a um projecto regista a dívida do projecto. Enquanto houver
   dívida, o cliente vê os entregáveis protegidos no portal mas não os descarrega. A regra e o bloqueio já existem
   (`decideDownload`); falta alimentá-los e ajustar uma condição (D10).
8. No portal, o entregável bloqueado mostra quanto falta pagar e os dados para pagar (entidade, referência e
   validade), sem o cliente precisar do link.
9. Confirmado o pagamento, o download abre sozinho, sem ninguém da equipa mexer. A libertação com justificação
   (`deliverable:release`, que já existe) continua a ser a excepção auditada, por exemplo para um projecto sem custo.

**Fase B: Multicaixa Express na mesma página.** O cliente escolhe entre referência e Multicaixa Express, escreve o
número e aprova na aplicação. No balcão, o comercial pode pedir a aprovação para o número do cliente ou mostrar o
código QR. Entra na integração por decisão do responsável (D3); o caminho depende da D1.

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
| Download aberto antes de tudo estar cobrado | Um projecto sem nenhuma cobrança registada fica bloqueado (D10). Se só o sinal foi cobrado e pago, o saldo é zero e o download abria: ao publicar um entregável protegido, a página mostra o que foi cobrado e pago no projecto e pede confirmação de que o total está registado |
| Cliente bloqueado por atraso da confirmação | Com webhook, a confirmação chega em menos de 1 minuto; sem ele, em menos de 6. O portal diz «pagamento em confirmação» em vez de «por pagar» quando o cliente volta da página de pagamento |

**Riscos de partilhar a aplicação com o VN INVOICE** (D9, como decidido a 03/12)

| Risco | Mitigação |
|---|---|
| Identificadores iguais nos dois sistemas | O identificador do site leva um prefixo fixo, combinado com o VN INVOICE, que usa outro. Cada sistema ignora os avisos de identificadores que não são seus |
| Um só webhook por chave | Confirmado pelo VN INVOICE a 03/12: cada chave tem no máximo um webhook, e o da «VERSAO REF BCS» é deles. Com a mesma chave, os avisos do site chegam ao VN INVOICE, que os guarda e ignora, e não ao site. O site usa uma segunda chave na mesma aplicação, com webhook próprio (D9, decidido a 03/12); falta confirmar em teste que o aviso segue a chave usada na cobrança. Se não seguir, a página do cliente pede a consulta ao gateway enquanto está aberta (§7), e a confirmação chega em segundos na mesma. Com a página fechada, o site vive da tarefa de 5 em 5 minutos, que já está no desenho, e a confirmação demora até 6 minutos |
| Segredo da API partilhado | Renovar ou revogar um segredo partilhado pára os dois sistemas. O portal deixa ter vários segredos válidos ao mesmo tempo (confirmado a 03/12), por isso o site fica com um segredo só seu, com nome próprio |
| Movimento misturado no portal do EasyPay | O portal não separa o que é do site do que é do VN INVOICE. Separa-se pelo prefixo do identificador e pelos nossos registos |
| Limite da conta | Se o limite de 100.000 AOA se aplicar, é partilhado pelos dois sistemas |

**Riscos próprios do iframe da EMIS** (só contam se a D1 o escolher para o Multicaixa Express)

| Risco | Mitigação |
|---|---|
| Retorno forjado | O retorno no servidor não vem assinado. Serve só de gatilho; o estado confirma-se pela API REST. Sem o acesso à API REST, este caminho não avança |
| Formato do montante | Os documentos contradizem-se (§1). Confirma-se com a EMIS e com um pagamento de valor baixo antes de abrir a clientes |
| Terminal fechado | Os pagamentos são recusados sem explicação ao cliente. Fecho automático diário agendado no portal e alerta no `monitor.sh` quando há recusas seguidas |
| Ecrã do telemóvel | O mínimo de 562 px é mais largo do que a maioria dos telemóveis. Testar em ecrã pequeno, com folha de estilos nossa (`cssUrl`), antes de decidir |
| Token de frame renovado | Renovar no portal invalida o que está no servidor. Fica no runbook: renovar e actualizar o servidor no mesmo momento |
| Referência gasta | Cada tentativa de pagamento gasta uma referência. O identificador de 15 caracteres é por tentativa, não por pedido |
| CSP | O site passa a permitir o iframe da EMIS em `frame-src`, só na página de pagamento. A mensagem do iframe só é aceite se vier da origem da EMIS |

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

O livro-razão liga o pagamento ao download. Criar um pedido com projecto lança um débito no projecto; o pagamento
confirmado lança o crédito; cancelar um pedido por pagar lança o estorno, com motivo. O portal continua a decidir
com a função que já existe (`decideDownload`), que lê o saldo do livro-razão a cada download.

- **Porto** `PaymentGateway` em `application/`, com `createCharge`, `getCharge` e, na Fase B, `refund`.
- **Adaptador** `infra/payments/appypay`: token em cache até perto da validade, tempos limite, repetição só em
  leituras. É o único sítio que conhece a AppyPay.
- **Adaptador falso** para desenvolvimento e testes, recusado em produção no arranque.
- **Sem widget e sem iframe.** A referência e o Multicaixa Express não pedem dados de cartão, por isso a CSP do
  site não muda e não entra nenhum script de terceiros.
- **Sem custos de alojamento novos:** corre na aplicação e no servidor que já existem.

**Se a D1 escolher o iframe da EMIS para o Multicaixa Express (Fase B),** entra um segundo adaptador,
`infra/payments/emis`, atrás do mesmo porto. O verificador e o livro-razão não mudam:

```
cliente escolhe Multicaixa Express ─▶ servidor pede o token da compra (com o token de frame) ─▶ iframe da EMIS
        │
        ├─ mensagem do iframe (browser) ─┐
        ├─ retorno da EMIS (servidor) ───┤
        └─ tarefa de 5 em 5 min ─────────┴─▶ verificar(pagamento) ─▶ consulta na API REST da EMIS
```

O token de frame nunca sai do servidor: o browser só recebe o token da compra, que vale minutos e serve para um
pagamento.

---

## 5. Domínio

Em `domain/billing/`, sem Prisma, Next nem rede:

- A máquina de estados de `Payment` de [payments-strategy.md](../operations/payments-strategy.md) §2, tal como está.
- A tradução dos estados do gateway: `Requested` e `Pending` ficam `PENDING`, `Success` passa a `CAPTURED`, `Failed`
  passa a `FAILED`. Um estado desconhecido não muda nada e alerta.
- A conversão entre cêntimos e o decimal da API, nos dois sentidos, por texto.
- O gerador do identificador nosso: 15 letras e algarismos, único, com o prefixo fixo do site (a aplicação é
  partilhada com o VN INVOICE).
- Os lançamentos do pedido no livro-razão: débito ao criar, crédito ao confirmar, estorno ao cancelar. Nunca se
  altera nem apaga um lançamento.
- A condição do download em `domain/delivery/download-policy.ts` (D10): saldo saldado em todas as moedas **e** pelo
  menos uma cobrança registada no projecto, que passa a ser uma factura emitida ou um pedido de pagamento não
  cancelado.
- A descrição enviada ao gateway: só letras sem acento, algarismos e espaços. A descrição completa fica no nosso
  pedido.
- As regras do pedido de pagamento: quem pode criar e cancelar, que a referência expira e o pedido não (D11), que só
  um pagamento por pedido pode estar em curso.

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
| Acção «Cancelar pedido» | `payment:request` | Só pedidos por pagar. Com motivo. Lança o estorno no livro-razão |
| Acção «Nova referência» | `payment:request` | Só pedidos por pagar com a referência expirada ou falhada. Cria outro `Payment` no mesmo pedido. Exige `Idempotency-Key` |
| Portal do cliente, página do projecto e do entregável | Cliente, com posse | Mostra o que falta pagar e os dados para pagar dos pedidos do próprio cliente. O download continua a passar pela verificação que já existe e responde «pagamento em falta» enquanto houver dívida |
| `GET /pagar/[codigo]` | Público | Mostra o pedido pelo hash do código. Não indexável. Com limite de pedidos |
| `GET /api/pagar/[codigo]/estado` | Público | Só leitura do estado, para a página se actualizar sozinha: de 5 em 5 segundos enquanto está visível e logo que o cliente volta a ela. Resposta mínima e com limite de pedidos. Enquanto o pagamento está por confirmar, esta rota chama o verificador, que consulta o gateway no máximo uma vez de 10 em 10 segundos por pagamento. Assim o site confirma em segundos mesmo sem webhook próprio |
| `POST /api/payments/appypay/webhook` | Gateway | Exige o cabeçalho secreto; sem ele responde 401 e não guarda nada. Com ele, guarda o corpo bruto, ignora repetidos e desconhecidos, chama o verificador e responde 200. Conta com um aviso `Pending` logo na criação da cobrança, que não muda nada |
| Tarefa `deploy/payments-reconcile.sh` | Servidor, de 5 em 5 min | Chama o verificador para os pagamentos por confirmar. No padrão do `storage-reconcile.sh` |

Permissão nova **`payment:request`** (criar e cancelar pedidos), para `OWNER` e `FINANCE_MANAGER`, que é o papel do
comercial. Entra primeiro no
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
| e2e do download | Com dívida, o cliente vê o entregável e o download é recusado; pago o pedido (gateway falso), o download abre sem intervenção; projecto sem nenhuma cobrança continua bloqueado; pedido cancelado deixa de contar; a equipa nunca é bloqueada |
| Mutações | Uma por regra de dinheiro: comparação do montante, consulta ao gateway antes de confirmar, tratamento de repetidos, a condição «pelo menos uma cobrança» do download |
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
9. Um cliente com dívida no projecto não descarrega nenhum entregável protegido, nem pelo portal nem por um endereço
   directo. Pago o pedido, descarrega sem a equipa intervir.
10. Um pagamento feito pelo VN INVOICE na mesma aplicação não muda nada no site, e o contrário também.

---

## 11. Decisões a aprovar

| # | Decisão | Recomendação |
|---|---|---|
| D1 | Fornecedor dos pagamentos em kwanzas | **Decidida a 03/12 («Decidir com as comissões»).** A referência fica pelo EasyPay (AppyPay), por API, e avança já (Fase A). O caminho do Multicaixa Express, comparado abaixo, só se escolhe com a tabela de comissões do banco. O porto `PaymentGateway` serve os dois |
| D2 | Por onde começar | **Aprovada a 03/12 («Pedido no backoffice»).** Pedido de pagamento criado no backoffice (Fase A). Serve já os serviços por orçamento, que são a maioria, e não depende da tabela de preços nem das reservas. A compra directa no site (Fase C) vem depois, sobre a mesma base |
| D3 | Métodos | **Aprovada a 03/12 e alterada no mesmo dia pelo responsável: entram os dois métodos.** Referência e Multicaixa Express fazem parte da integração. A referência sai primeiro por já estar activa; o Multicaixa Express sai logo que a D1 esteja decidida. Unitel Money fica de fora |
| D4 | Validade da referência | **Revista e aprovada a 03/12 («Ler do banco»).** Tinha sido aprovada com 72 horas, mas o pagamento real do VN INVOICE teve 24 horas de validade. O site nunca assume a validade: lê-a da resposta do gateway (`dueDate`) e mostra essa. Se a API deixar pedir 72 horas, pede-se; senão ficam as 24 horas do banco, e a D11 (nova referência no mesmo pedido) passa a ser usada mais vezes |
| D5 | Nome mostrado a quem paga | **Aprovada a 03/12.** «Versão Digital, uma marca da Versão de Negócios», com o NIF, para coincidir com o que aparece no Multicaixa |
| D6 | Documento entregue ao cliente | **Aprovada a 03/12.** Um comprovativo de pagamento por e-mail. A factura continua a ser emitida no VN INVOICE; o Financeiro recebe o aviso «pago, por facturar» |
| D7 | Reembolsos | **Aprovada a 03/12.** Manuais na Fase A, com registo. Automáticos só com o Multicaixa Express, numa fase própria |
| D8 | Widget | **Aprovada a 03/12.** Não usar: o montante ficaria definido na página, contra a regra 2 do projecto, e obrigava a abrir a CSP a um script de terceiros |
| D9 | Aplicação no portal | **Alterada pelo responsável a 03/12: o site usa a mesma aplicação que o VN INVOICE usa.** Não se cria aplicação nova. O que isso obriga está nos riscos (§3): prefixo próprio nos identificadores, cuidado com o webhook e com a renovação do segredo. **Confirmada a 03/12: a «VERSAO REF BCS».** O responsável escolheu-a já sabendo que o webhook da chave actual é do VN INVOICE. **Chave decidida a 03/12: uma segunda chave nessa aplicação, só para o site**, criada pelo responsável no portal, com um webhook próprio. Falta confirmar, com a AppyPay e num pagamento de teste, que o aviso segue a chave usada na cobrança. Se não seguir, o site funciona na mesma por consulta (§7) |
| D10 | Condição do download | **Aprovada a 03/12 («Sim, trocar»).** Hoje o ADR-016 §2.8 pede saldo saldado **e** uma factura emitida no projecto. As facturas são emitidas no VN INVOICE, por isso essa condição nunca se cumpre no site. Proposta: a segunda condição passa a ser «pelo menos uma cobrança registada no projecto», que pode ser uma factura emitida ou um pedido de pagamento não cancelado. Mantém fechada a brecha do projecto sem cobrança. Muda um ADR aprovado, por isso entra no ADR novo, que substitui essa alínea |
| D11 | Validade do pedido | **Aprovada a 03/12 («O pedido mantém-se»).** A referência expira na data que o gateway der (D4); o pedido e a dívida não. O comercial gera outra referência no mesmo pedido. Só o cancelamento, com motivo, tira a dívida |

**D1, os dois caminhos para o Multicaixa Express**

| Ponto | Pelo EasyPay | Pelo iframe da EMIS directa |
|---|---|---|
| Estado hoje | Por activar; pede-se no portal do EasyPay | Activo: terminal aberto e token de frame |
| Integração | A mesma API da referência. O formulário do número é nosso | Iframe da EMIS, com 562 x 816 px no mínimo. A CSP passa a permitir o endereço da EMIS |
| Confirmar o estado | `GET /charges/{id}`, com as credenciais da Fase A | Só pela API REST da EMIS, com certificado de cliente e token a pedir |
| Devolução | Pela API | No portal, à mão, ou pela API REST com o supervisor |
| Operação diária | Nenhuma | Terminal aberto e fecho diário agendado |
| Telemóvel | Página nossa, feita para ecrã pequeno | A confirmar: o mínimo do iframe é mais largo do que um telemóvel |
| Comissões | Por saber | Por saber |

Recomendação técnica: com comissões próximas, o Multicaixa Express pelo EasyPay. Reaproveita o adaptador da Fase A,
confirma o estado sem pedir mais nada à EMIS e a página é nossa. O iframe da EMIS só compensa se a comissão for
claramente mais baixa, e só avança com o acesso à API REST. A Fase A não depende desta escolha. O responsável decidiu
a 03/12 esperar pelas comissões: a Fase B fica parada até lá e terá o seu próprio ADR.

---

## 12. O que falta do responsável e do banco

| # | O quê | Bloqueia |
|---|---|---|
| 1 | ~~Da EMIS, o guia de integração do iframe~~ Recebido a 03/12, com o manual do portal e a folha de exemplos. Falta, da EMIS e pelo banco: o acesso à API REST (certificado de cliente e credenciais) para consultar o estado, o ambiente de testes, as comissões, o formato certo do montante e qual dos dois endereços do pedido do token usar | O iframe da EMIS (Fase B) |
| 2 | ~~A documentação recebida por e-mail do banco~~ Recebidos a 03/12 os guias 07, 08 e 09. Os outros guias da série (01 a 06 e seguintes), se existirem, ajudam | Nada |
| 3 | Comissões por método e por transacção. Não estão nos guias nem no portal. Um caso real a 03/12: 25,00 Kz numa referência de 6.500,00 Kz. Falta a tabela do banco, para saber se é fixa ou em percentagem, e a do Multicaixa Express | A aprovação: é um custo novo |
| 4 | Se as credenciais do portal servem no ambiente de testes com o `resource` de testes, ou se há credenciais próprias | Começar a Fase A |
| 5 | ~~Defesa do webhook~~ Resolvido em parte: o portal deixa pôr um cabeçalho secreto. Continua sem assinatura documentada, por isso a consulta ao gateway mantém-se obrigatória | Nada |
| 6 | ~~O endereço do pedido do token~~ Confirmado no guia 07. ~~Os campos da referência na resposta~~ Lidos na documentação a 04/12 e usados no adaptador. **A confirmar no ambiente de testes, antes de produção:** (a) o que a consulta devolve numa referência ainda por pagar (o exemplo da documentação mostra «SUCCESS»; se for assim também antes do pagamento, o adaptador tem de mudar antes de se ligar); (b) o fuso das datas sem fuso (`dueDate`); (c) se o banco aceita a validade de 72 horas pedida, ou se dá sempre 24; (d) se a procura pelo identificador nosso filtra mesmo; (e) o código que o gateway devolve a um identificador repetido; (f) se `applicationFeeAmount` é a comissão cobrada, e em que unidade (etapa 9). **Visto a 14/12 no VN INVOICE, que cobra pela mesma aplicação desde 03/12:** (a) a referência por pagar dá `Pending` (aviso 101 ao criar, 100 `Success` ao pagar, 245 `Expired`); (c) a validade define-se no portal (24 horas), por isso o site deixa de a pedir; (d) o VN INVOICE confirma por `GET /charges/{id}`, e o site passa a ir primeiro por aí; (f) `applicationFeeAmount` vem em kwanzas, em texto decimal: 25,00 Kz em 6.500,00 Kz. Ficam (b), que só afecta a leitura (lida como UTC, nunca antes da verdadeira), e (e), que a consulta antes de fechar já cobre. O ensaio real do [roteiro](../release/pagamentos-ligar-roteiro.md) §5 confirma o resto | Ligar o adaptador ao gateway |
| 7 | Se as contas bancárias «Pendente» impedem os levantamentos. Uma delas tem o IBAN com 21 caracteres em vez de 25: a corrigir no portal ou com o banco | Receber o dinheiro |
| 8 | Com o contabilista: se o comprovativo e a factura emitida depois servem (D6) | D6 |
| 9 | Se a conta está limitada a 100.000 AOA enquanto mostra «Verificação em curso» | Pedidos de valor alto |
| 10 | No portal da EMIS, pelo responsável: mudar a palavra-passe, que veio em claro na ficha do comerciante, e renovar o token de frame, que apareceu numa captura de ecrã | Nada. É segurança da conta |
| 11 | ~~Se o site usa as credenciais do VN INVOICE ou umas próprias~~ Decidido a 03/12: a mesma aplicação. Respondido pelo VN INVOICE a 03/12 (§1): usam a «VERSAO REF BCS», cada chave só tem um webhook, o site pode ter um segredo seu e o prefixo deles é «VN». Aplicação confirmada a 03/12: «VERSAO REF BCS». Segunda chave decidida a 03/12. Falta o responsável criar, no portal: o segredo da API do site, a segunda chave da aplicação e o webhook dessa chave, com o cabeçalho secreto | Começar a Fase A |

**Ponto à parte:** o rodapé do site diz «Versão Digital, Lda.» com o NIF 5002174308, que é o da Versão de Negócios.
Se a Versão Digital é uma marca, o nome legal mostrado no site devia ser o da empresa. Não mexi; fica para decisão.

As credenciais são postas pelo responsável directamente no servidor, com um script novo no padrão dos outros
(`deploy/configure-payments.sh set`). Nunca passam pelo chat nem pelo repositório. São quatro valores: o
identificador do cliente (o mesmo da conta), o segredo da API do site, a segunda chave da aplicação e o valor do
cabeçalho do webhook. O mesmo script
gera o valor do cabeçalho e mostra-o uma vez, para o responsável o colar no portal.

**Feito a 04/12 (etapa 7):** o `set` pede só os três primeiros; o quarto é gerado pelo script na primeira vez
(`openssl rand -hex 32`) e mostrado uma vez com o nome do cabeçalho (`X-Webhook-Secret`) e o endereço
(`/api/payments/appypay/webhook`), depois de a app arrancar com ele. Um `set` posterior mantém-no; o
`rotate-webhook` troca-o. Na etapa 6 o script pedia-o ao responsável, o que não seguia este parágrafo; ficou
corrigido.

**Feito a 04/12 (etapa 8), as páginas:** `/pagar/<código>` e `GET /api/pagar/<código>/estado` (requisito 3 e §7),
o backoffice em `/admin/pagamentos` (requisitos 2, 5 e 6) e, na Área do Cliente, os pedidos da empresa em
«Facturas» e o que falta pagar no projecto e nos entregáveis (requisito 8). O link só aparece quando o pedido é
criado; na ficha do pedido a mensagem leva só a entidade e a referência. Ficam para depois: o comprovativo por
e-mail e o aviso ao Financeiro (requisito 4, D6), a comissão no livro-razão e o e2e de «pagar com o gateway falso e
ver Pago» (§8), que precisa de mandar pagar o gateway falso dentro da aplicação.

**Feito a 04/12 (etapa 9), a comissão, o comprovativo e o aviso:** a comissão que a consulta devolve fica no
pagamento e entra no livro-razão como `FEE_CHARGED`, fora do saldo do projecto (§5 do ADR-046, migração
[027](../migrations/027-pagamentos-comissao-comprovativo.md)); uma comissão negativa ou maior do que o pagamento não
entra e dá o alerta `FEE_OUT_OF_RANGE`, e o pagamento confirma-se na mesma. Ao confirmar, o Financeiro (ou, sem
nenhum, os titulares) recebe o aviso «Pago, por facturar» e o comprovativo entra na fila do e-mail, na mesma
transacção; a tarefa de 5 em 5 minutos envia-o pelo Resend, com cinco tentativas e alerta se desistir (requisito 4,
D6). O comprovativo diz que não é uma factura. O e2e de «Pago» usa uma rota de controlo do gateway falso que não
existe em produção. **A confirmar no ambiente de testes**, junto com a linha 6 do §12: se `applicationFeeAmount` da
consulta é mesmo a comissão cobrada à Versão Digital, e em que unidade.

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
- Documentação da EMIS, recebida do responsável a 03/12/2026 e mantida fora do repositório: «Manual de Integração,
  GPO API» v02.80 (lido todo), «GPO EndPoints Exemplos v2.01, FRAME» (lida toda), «Portal da Gateway de Pagamentos
  Online, Manual do Utilizador» v5.5 (lidos os conceitos, o perfil, a gestão de terminais e de estabelecimentos, as
  devoluções e o web frame) e a ficha do comerciante.
- Notas da integração do EasyPay no VN INVOICE, recebidas do responsável a 03/12/2026.
- Não lido: erros, documentos fiscais, transferências e o guia de migração. O exemplo de resposta da referência não
  abriu; os campos confirmam-se no ambiente de testes.
