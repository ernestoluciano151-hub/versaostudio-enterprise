# Pagamentos por referência: ligar o EasyPay em produção e fazer o ensaio real

[ADR-046](../adr/ADR-046-pagamentos-por-referencia-easypay.md), pendência P-24 do
[`EXECUTION-LOG.md`](../EXECUTION-LOG.md). Escrito a 14/12/2026, depois de o responsável aprovar o plano e a
comissão («Sim, aprovo»).

O código, as migrações 025 a 027 e a tarefa de 5 em 5 minutos estão em produção desde 05/12, **desligados**. Este
roteiro liga-os. Os passos 1 a 4 são feitos pelo responsável, no portal e no servidor. **Os valores do portal nunca
passam pelo chat, pelo repositório nem por nenhum agente.**

Cada linha tem o que fazer e o que deve acontecer. Se alguma falhar, anotar o passo e o que apareceu, e parar.

**Os comandos deste roteiro correm já dentro do servidor**, numa sessão aberta como `deploy` (o `whoami` dá `deploy`)
e num terminal interactivo, porque o `configure-payments.sh` pede valores sem eco e mostra um valor uma única vez.
Copiar só o que está dentro dos blocos, sem o texto à volta.

> Nota: de fora do servidor, o mesmo comando vai dentro de `ssh -t deploy@ENDERECO '…'`, com `ENDERECO` trocado pelo
> endereço verdadeiro do servidor. Os sinais `<` e `>` nunca se escrevem: o bash lê-os como ficheiros e não corre nada
> (aconteceu a 16/12). Na dúvida, entrar primeiro no servidor e correr os comandos abaixo.

## 0. Antes de começar

- [ ] O PR n.º 46, das correcções do adaptador, está junto em `rebuild/hetzner` desde 16/12 (`85d4481`). Sem ele em
      produção, a consulta ao gateway só vai pela procura, que nunca foi provada, e a criação envia a validade num
      campo que o VN INVOICE não usa. **Confirmar a versão em produção antes de ligar:**

      ```bash
      cat /opt/versaostudio/shared/current_tag
      ```

      Tem de começar por `85d4481`, ou ser uma versão posterior de `rebuild/hetzner`. Se mostrar `27010b0` ou outra
      anterior, parar: o deploy do n.º 46 não está no ar.
- [ ] O n.º 46 **não traz migrações**. O deploy faz-se como os outros: cópia manual antes
      (`deploy/backup.sh manual; echo "saída: $?"`, saída `0`) e `deploy/checks/verify.sh` depois.
- [ ] Ninguém a ensaiar pagamentos no VN INVOICE ao mesmo tempo: a aplicação do EasyPay é a mesma.

## 1. No portal do EasyPay (responsável)

Na aplicação de referências **«VERSAO REF BCS»**, a mesma do VN INVOICE:

| Passo | Deve acontecer |
|---|---|
| Criar um **segredo da API só do site** (guia «07 - Gerir e criar Client Secret & Client ID»), com um nome que diga que é do site | O portal mostra o segredo uma vez. Guardá-lo só até ao passo 2 |
| Criar uma **segunda chave** na aplicação (guia «08 - Gerir API Key») | Fica ao lado da chave do VN INVOICE. A do VN INVOICE não muda |
| Ainda **não** criar o webhook | O valor do cabeçalho só existe depois do passo 2 |

O identificador de cliente (client id) é o mesmo da conta.

## 2. No servidor: ligar (responsável)

```bash
cd /opt/versaostudio/app && deploy/configure-payments.sh set
```

| Passo | Deve acontecer |
|---|---|
| O script pede o identificador de cliente, o segredo do site e a chave nova, sem os mostrar | Nada aparece no ecrã |
| Pede um token à AppyPay com o identificador e o segredo | «AppyPay: identificador e segredo aceites.» Com `AADSTS7000215`, o segredo está errado; com `AADSTS700016`, o identificador. Nada muda |
| Recria a app | «app saudável» e «Pagamentos ligados» |
| Mostra **uma única vez** o endereço, o nome do cabeçalho (`X-Webhook-Secret`) e o valor | Copiar os três para o passo 3. O valor não fica em nenhum registo |

Se a app não ficar saudável, o script repõe tudo como estava e diz porquê.

## 3. No portal do EasyPay: o webhook (responsável)

Guia «09 - Configurar webhook», na **chave nova** (cada chave tem um só webhook):

| Campo | Valor |
|---|---|
| URL | `https://versaodigitallda.com/api/payments/appypay/webhook` (o que o script mostrou) |
| Método | POST |
| Tipo | Transaccional |
| Cabeçalho | `X-Webhook-Secret`, com o valor que o script mostrou |

Se o valor se perder: `deploy/configure-payments.sh rotate-webhook` gera outro e mostra-o uma vez. Enquanto o portal
não tiver o valor certo, os avisos são recusados com 401 e a tarefa de 5 em 5 minutos confirma os pagamentos na mesma.

## 4. Verificar no servidor (responsável)

```bash
cd /opt/versaostudio/app && deploy/configure-payments.sh status && deploy/configure-payments.sh check && deploy/checks/verify.sh
```

| Passo | Deve acontecer |
|---|---|
| `status` | «pagamentos: ligados (AppyPay, produção)» |
| `check` | «AppyPay: identificador e segredo aceites.» |
| `verify.sh` | 0 FAIL, com a linha «pagamentos: valores e gateway juntos (**ligados**)» |

## 5. Ensaio real com um valor pequeno

Substitui o roteiro no ambiente de testes da AppyPay (ADR-046 §6, ponto 3), como o ensaio D-34 do VN INVOICE a
03/12/2026. Usa dinheiro verdadeiro: um pedido de **100,00 Kz**. A comissão observada no VN INVOICE foi de 25,00 Kz
em 6.500,00 Kz; a deste valor vê-se no passo 5.6.

Fazer com alguém com o papel Titular ou Financeiro e comercial, num cliente de teste com um nome que se reconheça,
por exemplo «Teste pagamento (não usar)», sem projecto.

| Passo | Deve acontecer |
|---|---|
| 5.1 `/admin/pagamentos` | Abre a lista, sem «Pagamentos desligados» |
| 5.2 «Novo pedido»: o cliente de teste, a descrição «Ensaio do pagamento por referência», 100 Kz | Aparecem a entidade, a referência, a validade e o link `/pagar/…` (o link aparece só desta vez) |
| 5.3 Ver a validade | A que o banco devolveu (24 horas no portal a 04/12). Anotar a data e a hora mostradas |
| 5.4 Abrir o link num telemóvel, sem sessão | Só o primeiro nome do cliente, a descrição, o montante e os dados para pagar |
| 5.5 Pagar a referência no Multicaixa Express, com a página aberta | Em segundos a página mostra «Pago» (pergunta o estado de 5 em 5 segundos). Anotar a hora do comprovativo e a hora em que a página mudou |
| 5.6 Voltar ao backoffice | O pedido está «Pago». O Financeiro (ou o titular) tem o aviso «Pago, por facturar». Se o cliente tem e-mail, chega o comprovativo nos 5 minutos seguintes |
| 5.7 No portal do EasyPay | A cobrança aparece com o identificador a começar por «VD». Anotar a comissão |
| 5.8 No VN INVOICE | Nada mudou: nenhum aviso nem pagamento novo. Se o VN INVOICE registou um aviso com «VD», é porque o webhook não segue a chave (ADR-046 D9); não faz mal, o VN INVOICE ignora-o, mas anotar |

Depois do ensaio, cancelar nada: o pedido de teste fica pago. A factura dos 100 Kz, se for preciso, emite-se no VN
INVOICE como as outras.

## 6. O que o ensaio confirma e onde se regista

Passar ao agente, sem valores do portal, para o `QUALITY-ASSURANCE.md` e a P-24:

- a hora do pagamento, a hora da confirmação e por que gatilho veio (página aberta, aviso ou tarefa);
- a validade mostrada no passo 5.3 e a do portal;
- a comissão do passo 5.7 e a que ficou no livro-razão (`FEE_CHARGED`);
- no servidor, só as linhas de registo do adaptador, que não têm segredos:

  ```bash
  cd /opt/versaostudio/app && APP_TAG=$(cat ../shared/current_tag) docker compose --env-file ../shared/compose.env logs app | grep '"event":"appypay"'
  ```

  Uma linha com `"outcome":"fallback"` quer dizer que a leitura
  pelo identificador da cobrança não serviu e se usou a procura: anotar o `code`.

- quanto tempo levou cada pedido à AppyPay (P-29): criar uma referência no backoffice e, logo a seguir, ver as
  últimas linhas de tempo, que também não têm segredos:

  ```bash
  cd /opt/versaostudio/app && APP_TAG=$(cat ../shared/current_tag) docker compose --env-file ../shared/compose.env logs app | grep '"event":"appypay_timing"' | tail -n 5
  ```

  `"op":"token"` é o pedido do token (com `"ahead":true`, pedido antes de fazer falta, sem ninguém à espera),
  `"op":"create"` a criação da referência e `"op":"get"` uma consulta; `"ms"` são os milissegundos.

## 7. Desligar

```bash
cd /opt/versaostudio/app && deploy/configure-payments.sh off
```

Esvazia os quatro valores, tira o `PAYMENTS_GATEWAY` e recria a app. Os pedidos, os pagamentos e os lançamentos ficam.
Uma referência já dada a um cliente continua a poder ser paga no banco até expirar; com os pagamentos desligados o site
não a confirma até se voltar a ligar. No portal, apagar ou desactivar o webhook da chave do site.
