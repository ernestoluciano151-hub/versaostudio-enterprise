# Pagamentos por referência, Fase A: instruções de deploy na Hetzner

**Estado:** **executado a 05/12/2026** pelo responsável, com as saídas lidas em conjunto: cópia manual antes (saída 0),
os quatro ficheiros da AppyPay criados (os outros 11 mantidos), `deploy/deploy.sh 3783330` e o segundo deploy, app
`healthy`, `verify.sh` **214 PASS, 1 FAIL** (só a cache de build do Docker, P-25). Os passos abaixo ficam como
referência para o rollback e para ligar os pagamentos. Evidência em `docs/QUALITY-ASSURANCE.md`.

**O que vai para produção:** `rebuild/hetzner` em **`3783330`** (05/12). Desde a versão em produção (`933e539`)
entram:

| PR | O quê | No deploy |
|---|---|---|
| n.º 21 | só documentação | nada |
| n.º 22 | pagamentos por referência, Fase A (ADR-046) | migrações 025 a 027, quatro segredos vazios, tarefa no cron, Nginx |
| n.º 24 | excepção do `cross-spawn` GHSA-w3gc na auditoria do CI, até 08/12 | nada (só o CI) |
| n.º 25 | convite por e-mail ao criar o cliente ([ADR-047](../adr/ADR-047-convite-ao-criar-cliente.md)) | nada: sem migrações, segredos nem variáveis novas |

Se entrar outro PR no `rebuild/hetzner` antes do deploy, este documento deixa de descrever o que vai: ver primeiro o
que esse PR traz.

**Os pagamentos ficam desligados.** Este deploy instala o código, as migrações e a tarefa de 5 em 5 minutos, mas sem
`PAYMENTS_GATEWAY=appypay` no `app.env` e sem os quatro valores da AppyPay nada se liga. Com os pagamentos
desligados:

- o backoffice não deixa criar pedidos de pagamento;
- a tarefa sai logo, sem arrancar nenhum contentor;
- o download dos entregáveis protegidos segue a regra D10, explicada no §5.

Ligar os pagamentos é outro passo, que fica para depois dos pontos do §7.

---

## 0. Antes de começar

- [ ] **CI verde no `rebuild/hetzner` em `3783330`**, em GitHub → Actions. O de `50238c6` falhou na auditoria
      (corrigida no PR n.º 24) e em 4 testes de `tests/db/uploads.test.ts` com P2028, intermitentes (passaram nos
      PRs n.º 22, 24 e 25). A correcção é o PR n.º 18. Sem CI verde, não há deploy.
- [ ] Ninguém a trabalhar no backoffice durante o deploy, uns 10 a 15 minutos.
- [ ] `DEPLOY_BRANCH=rebuild/hetzner` em `shared/compose.env`:
      `grep DEPLOY_BRANCH /opt/versaostudio/shared/compose.env`.

## 1. Cópia de segurança (no servidor, antes de tudo)

Há **3 migrações novas** (025, 026 e 027). O `deploy.sh` faz uma cópia `pre-deploy` antes de as correr, mas faça
também uma manual e confirme que acabou bem:

```bash
ssh deploy@<servidor>    # <servidor>: o endereço do seu servidor, sem os sinais < >
cd /opt/versaostudio/app && deploy/backup.sh manual; echo "saída: $?"
```

Saída esperada: `0`, que quer dizer cópia local verificada e enviada para o R2. Com `2` ou `3`, a cópia não chegou
ao R2: parar aqui e ver `deploy/README.md` §5.

## 2. Os quatro ficheiros vazios da AppyPay (uma vez, antes do deploy)

O `docker-compose.yml` desta versão monta quatro segredos novos na app: `appypay_client_id`,
`appypay_client_secret`, `appypay_reference_key` e `appypay_webhook_secret`.

Os ficheiros têm de existir antes do deploy, mesmo vazios. Sem eles, o Compose não cria a app nova.

O `deploy.sh` que corre no servidor ainda é o da versão anterior, e esse não verifica estes ficheiros. Por isso, a
falta deles só se notaria **depois** das migrações. Crie-os antes, com o `setup-secrets.sh` desta versão:

```bash
cd /opt/versaostudio/app
git fetch origin rebuild/hetzner
git show 3783330:deploy/setup-secrets.sh > /tmp/setup-secrets-novo.sh
sudo bash /tmp/setup-secrets-novo.sh install
rm /tmp/setup-secrets-novo.sh
```

O que deve aparecer:

- **`criado:`** só para os quatro `appypay_*`, todos `(root:1000 440)`, que é `root:deploy`;
- **`mantido:`** para todos os outros, incluindo o `better_auth_secret`.

O `install` nunca substitui um ficheiro que já existe e nunca imprime valores. Se algum ficheiro que não seja da
AppyPay aparecer como `criado:`, pare e diga-me antes do deploy.

**Nada a pôr nos ficheiros agora.** Vazios querem dizer pagamentos desligados. Os valores verdadeiros são postos
por si, mais tarde, com `deploy/configure-payments.sh set` (§7).

**Sem variáveis novas no `app.env`.** Não acrescente `PAYMENTS_GATEWAY` neste deploy. O `EMAIL_FROM` e o
`resend_api_key`, que o comprovativo usa, já existem.

## 3. Deploy (migrações e reinício do serviço)

```bash
ssh -t deploy@<servidor> 'cd /opt/versaostudio/app && deploy/deploy.sh 3783330'
```

Com o commit escrito, o deploy instala exactamente a versão descrita aqui, mesmo que entre outro PR no
`rebuild/hetzner` entretanto.

O `deploy.sh` faz tudo, por esta ordem, e pára antes de tocar na base se algo falhar:

1. Busca `rebuild/hetzner` (`3783330`) e mostra as **3 migrações novas**.
2. Verifica que nenhuma é destrutiva. Localmente, o detector deu 20 PASS e 0 FAIL: as três só acrescentam.
3. Constrói as imagens, com lint, tipos e testes unitários lá dentro. Sem testes aprovados não há imagem.
4. Faz a cópia `pre-deploy`.
5. Corre as **migrações**:

   | Migração | O quê | Documento |
   |---|---|---|
   | `20261203090000_pagamentos_enums` e `20261203091000_pedido_pagamento` (025) | pedidos de pagamento com RLS e guardas; um pagamento em curso por pedido; movimentos do livro-razão | [025](../migrations/025-pedido-pagamento.md) |
   | `20261204090000_pagamentos_consultas` (026) | as consultas sem contexto de organização (página `/pagar`, aviso, tarefa), fechadas ao público | [026](../migrations/026-pagamentos-consultas.md) |
   | `20261204150000_pagamentos_comissao_comprovativo` (027) | a comissão do gateway no livro-razão, fora do saldo do projecto; a fila do comprovativo por e-mail | [027](../migrations/027-pagamentos-comissao-comprovativo.md) |

   Com os poucos dados de produção, levam segundos.
6. Aplica de novo `deploy/postgres/app-privileges.sql`, que dá à app o `EXECUTE` nas funções novas.
7. **Reinicia a app:** recria o contentor com a imagem nova e espera pelo health check (120 s). Se falhar, volta
   sozinho à versão anterior.
8. Recria o Nginx. O template mudou: o código do link de pagamento (`/pagar/<código>`) deixa de ficar nos registos.
   A configuração nova é validada antes com `nginx -t`.
9. Corre `deploy/system/apply.sh`, que acrescenta ao cron a tarefa `payments-reconcile.sh` de 5 em 5 minutos. Com
   os pagamentos desligados, a tarefa sai logo.

**Aviso esperado no fim:** «este deploy trouxe um deploy.sh novo, mas correu o anterior». Aqui o `deploy.sh` só
mudou na lista dos segredos que verifica, que o passo 2 já tratou. Mesmo assim, faça como ele pede e corra outra vez
(é inofensivo, como no deploy de 25/11):

```bash
ssh -t deploy@<servidor> 'cd /opt/versaostudio/app && deploy/deploy.sh $(cat /opt/versaostudio/shared/current_tag)'
```

O segundo deploy usa a versão que o primeiro instalou, lida do servidor. Não escreva um número de commit à mão: um
commit mais antigo voltaria atrás e tiraria de produção o que entrou depois dele.

## 4. Verificação depois do deploy

```bash
cd /opt/versaostudio/app && deploy/checks/verify.sh
```

Esperado: **0 FAIL**. As linhas novas desta versão:

- a app executa só as **15** funções previstas (eram 11), e as três consultas dos pagamentos estão fechadas ao
  público;
- a CHECK da comissão e o índice de uma comissão por pagamento existem;
- os quatro ficheiros `appypay_*` existem, com `root:deploy 440`;
- a app monta-os; o `payments-tools` monta só a base, os três valores da consulta e a chave do e-mail;
- «pagamentos: valores e gateway juntos (**desligados**)»;
- o cron tem **6** tarefas (com `payments-reconcile.sh`);
- o aviso do gateway sem o cabeçalho dá 401;
- `/pagar/…` e `/api/pagar/…/estado` com um código desconhecido dão 404;
- o controlo do gateway falso (`/api/dev/gateway-falso/pagar`) dá 404 em produção.

Depois, no browser, como titular:

1. `/admin/pagamentos` abre com «Pagamentos desligados», e `/admin/pagamentos/novo` também. Não há como criar pedidos.
2. Na Área do Cliente, «Facturas» e «Entregáveis» abrem como antes.

## 5. O que muda para os clientes, já com os pagamentos desligados

**Regra D10 no download:** um entregável **protegido** e **não libertado** só se descarrega quando o saldo do
projecto é ≤ 0 **e** há pelo menos uma cobrança registada (factura emitida ou pedido de pagamento não cancelado).

Fora disso:

- o cartão do entregável mostra «A aguardar pagamento» e o botão leva a «Facturas»;
- o download dá 402, com a mensagem «Este ficheiro fica disponível quando o pagamento do projecto estiver
  confirmado».

A equipa não é bloqueada, e um entregável libertado à mão abre sempre.

**Isto não é uma restrição nova.** A regra em `933e539` já fechava um entregável protegido e não libertado até o
projecto estar pago **e** ter uma **factura emitida**. A nova aceita também um pedido de pagamento não cancelado.
Com os pagamentos desligados não há pedidos, por isso quem já descarregava continua a descarregar e quem não podia
continua sem poder. Muda só o cartão: deixa de dizer «Disponível» quando o download está fechado.

Para contar os entregáveis protegidos e não libertados (só o número, sem dados de clientes):

```bash
cd /opt/versaostudio/app
APP_TAG=$(cat ../shared/current_tag) docker compose --env-file ../shared/compose.env exec postgres \
  psql -U versaostudio_owner versaostudio -Atc \
  'select count(*) from "Deliverable" where "isProtected" and "releasedAt" is null'
```

A 05/12, antes do deploy, eram **2**.

## 6. Voltar atrás

```bash
ssh -t deploy@<servidor> 'cd /opt/versaostudio/app && deploy/deploy.sh $(cat /opt/versaostudio/shared/previous_tag)'
cd /opt/versaostudio/app && deploy/checks/verify.sh
```

- **As migrações ficam aplicadas**, porque o `deploy.sh` só avança. A versão anterior (`933e539`) funciona com elas:
  não lê nem escreve as tabelas e funções novas. Nenhuma das três está na lista de regras protegidas do rollback,
  por isso o `deploy.sh` não pede confirmação.
- Os quatro ficheiros `appypay_*` vazios podem ficar: a versão anterior não os monta.
- A tarefa do cron fica, mas sai logo com os pagamentos desligados.
- O `verify.sh` da versão anterior espera os números antigos (funções, cron). Essas linhas falham sem que haja
  problema; as outras têm de passar.
- Desfazer as migrações apaga estrutura e dados. Os passos estão no §Rollback de cada documento, na ordem
  027 → 026 → 025. É destrutivo, não é automático e **só com a sua autorização expressa**, depois de uma cópia de
  segurança.

## 7. Depois do deploy: para ligar os pagamentos (mais tarde, não neste deploy)

Ficam de fora deste deploy (ADR-046 §6, P-24):

1. A tabela de comissões da referência e a autorização desse custo.
2. As credenciais do ambiente de testes da AppyPay e o roteiro nesse ambiente, incluindo o significado de
   `applicationFeeAmount`.
3. Combinar com o VN INVOICE o prefixo «VD» dos identificadores, porque a aplicação do EasyPay é partilhada.
4. No portal do EasyPay: o segredo da API só do site, a segunda chave e o endereço do aviso.

Quando tudo isto estiver feito, o responsável corre no servidor, numa sessão interactiva:

```bash
ssh -t deploy@<servidor> 'cd /opt/versaostudio/app && deploy/configure-payments.sh set'
```

O script pede os três valores sem eco e confirma-os na AppyPay antes de gravar. Mostra **uma única vez** o valor do
cabeçalho do aviso, para escrever no portal. Depois recria a app e escreve `PAYMENTS_GATEWAY=appypay`.

Os valores nunca passam por mim. Para desligar: `deploy/configure-payments.sh off`.
