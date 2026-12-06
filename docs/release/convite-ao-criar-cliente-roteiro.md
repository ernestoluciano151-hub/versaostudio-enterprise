# Convite por e-mail ao criar o cliente: roteiro de teste em produção

[ADR-047](../adr/ADR-047-convite-ao-criar-cliente.md). É para fazer depois de publicar, num computador e num
telemóvel. Confirma os critérios de aceite 1 a 3 da
[proposta](../roadmap/convite-ao-criar-cliente-proposta.md) §9, que os testes automáticos não cobrem: o e-mail real,
o botão aberto a partir de uma caixa de correio e os registos do servidor.

Cada linha tem o que fazer e o que deve acontecer. Se alguma falhar, anotar o passo, o aparelho e o que apareceu, e
parar. **Nunca escrever o código do convite em lado nenhum fora deste teste** (nem no WhatsApp da equipa, nem em
capturas de ecrã partilhadas).

## 0. Antes de começar

- **Quem faz:** alguém com o papel Titular, Administrador ou Financeiro e comercial. Só estes três vêem a caixa.
- **O e-mail de teste:** uma caixa de correio vossa que:
  - **não** seja de nenhuma conta da equipa nem de outro cliente (esses são recusados);
  - se consiga abrir no telemóvel.
- **Atenção, o cliente de teste fica:** o backoffice ainda não apaga clientes nem retira o acesso a uma pessoa (D5 do
  ADR-041, para depois). Dar-lhe um nome que se reconheça, por exemplo «Teste convite (não usar)».

## 1. Do lado de fora, antes de criar nada (prova que a versão nova está no ar)

| Passo | Deve acontecer |
|---|---|
| Num browser sem sessão, abrir `https://versaodigitallda.com/cliente/entrar?separador=convite#codigo=AAAA-BBBB-CCCC` | A página diz que o código é inválido, já foi usado ou expirou |
| Olhar para a barra de endereço | Termina em `?separador=convite`, **sem** `#codigo=…` |

Se a barra ainda mostrar `#codigo=`, a versão publicada não é a do ADR-047: parar e avisar quem fez o deploy.

## 2. Criar o cliente com o convite (backoffice, no computador)

| Passo | Deve acontecer |
|---|---|
| `/admin/clientes` → abrir «Novo cliente» | A caixa «Enviar já o convite por e-mail» aparece **já marcada** |
| Escrever o nome e o e-mail de teste | Por baixo da caixa: «O convite vai para *o e-mail escrito*, com um botão para activar o acesso e escolher a palavra-passe. Vale 7 dias.» |
| Desmarcar a caixa e voltar a marcar | A frase muda para «Sem convite agora…» e volta |
| Carregar em «Criar cliente» | Abre a ficha do cliente com o aviso «Cliente criado e convite enviado por e-mail…» |
| Olhar para a barra de endereço | Termina em `?feito=convidado`, **sem** o e-mail |
| Na ficha, secção dos convites | Um convite para o e-mail de teste, «À espera de activação», com «Revogar» |

**Se em vez da ficha aparecer o painel com o código e «O envio de e-mails ainda não está configurado» (ou «Não foi
possível enviar o e-mail agora»):** o cliente e o convite ficaram criados, mas o e-mail não saiu. Anotar qual das
duas frases apareceu. Revogar o convite na ficha e parar aqui: o envio de e-mails em produção tem de ser visto antes
(`deploy/configure-email.sh`).

## 3. O e-mail (no telemóvel)

| Passo | Deve acontecer |
|---|---|
| Abrir a caixa de correio de teste | Chega «Convite para a Área do Cliente — *nome do cliente*». Se não estiver na caixa de entrada, ver no spam e anotar |
| Ler o e-mail | Frase com o nome do cliente; botão dourado «Activar o meu acesso»; por baixo, o link sem o código, «Activar convite», e o código grande (XXXX-XXXX-XXXX); validade de 7 dias. Sem «Lda..» nem palavras técnicas |
| Carregar no botão | Abre `…/cliente/entrar?separador=convite` com «Código validado», o nome do cliente e o e-mail de teste, **sem escrever o código** |
| Olhar para a barra de endereço | **Sem** `#codigo=…` |
| Carregar na seta «Voltar» do browser | Não volta a aparecer nenhum endereço com `#codigo=` |

Se o botão abrir a página com o campo do código vazio, anotar a aplicação de correio usada (Gmail, Outlook, Mail do
iPhone…). Depois escrever o código à mão para continuar o teste.

## 4. Activar e entrar (no telemóvel)

| Passo | Deve acontecer |
|---|---|
| Escrever um nome, escolher uma palavra-passe, aceitar os Termos e carregar em «Activar e entrar» | Entra na Área do Cliente com o nome escrito |
| Copiar o link do botão do e-mail e abri-lo numa janela privada (sem sessão) | A página diz que o código é inválido, já foi usado ou expirou (o convite só funciona uma vez) |
| No computador, recarregar a ficha do cliente | O convite passa a «Activado» e a pessoa aparece com acesso |

## 5. O código não ficou nos registos do servidor (para quem tem acesso ao servidor)

Fazer **no mesmo dia** do teste, com o código do passo 3 escrito sem hífenes (12 caracteres) e com hífenes:

```bash
for c in nginx app; do echo "== $c"; docker logs --since 24h "versaostudio-$c-1" 2>&1 | grep -ciE 'CODIGO_SEM_HIFENES|CODIGO-COM-HIFENES'; done
```

Deve dar **0** nos dois. Se der mais de 0, não apagar nada, anotar as linhas e avisar.

## 6. No fim

- Anotar o resultado de cada secção (data, aparelho, aplicação de correio, browser) no `EXECUTION-LOG.md`, na
  linha do ADR-047, e a evidência no `QUALITY-ASSURANCE.md`.
- O cliente de teste e a conta da pessoa ficam. Quando houver «retirar o acesso» (D5 do ADR-041), retirá-lo.

## Observação: Outlook de empresa

Nalgumas empresas, o Outlook troca os links dos e-mails por um link da Microsoft («Safe Links») que leva o endereço
original lá dentro, com o fragmento. Nesse caso o código passa pelos servidores da Microsoft antes de chegar ao
browser da pessoa. Não passa pelos nossos, e o convite continua a valer uma só vez e 7 dias. Se o teste for feito
com um Outlook assim, anotar se o botão abriu a página com o código validado.
