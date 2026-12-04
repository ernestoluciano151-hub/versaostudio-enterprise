# Proposta — Convidar o cliente por e-mail logo ao criá-lo

**Estado:** aprovada pelo responsável a 04/12 («Aprovo, avançar», D1 a D4 como recomendado); decisões em [ADR-047](../adr/ADR-047-convite-ao-criar-cliente.md) · **Data:** 04/12/2026 · **Branch:** `feature/convite-ao-criar-cliente` (a partir de
`rebuild/hetzner` em `d835b89`) · **Segue:** [ADR-041](../adr/ADR-041-convites-de-clientes.md) (convites) e
[ADR-042](../adr/ADR-042-portal-do-cliente.md) (Área do Cliente)

Pedido do responsável (04/12): «ao cadastrar um novo cliente dentro do backoffice, ter a opção de enviar já um
e-mail ao cliente para convidá-lo para a sua área, onde poderá fazer os seus pedidos; o link de convite deve
levar a definir a senha na primeira sessão». Nada de código antes da aprovação (CLAUDE.md, «Ordem de trabalho»).

---

## 1. Requisitos

**Hoje (em produção desde 01/12):**

1. «Novo cliente» cria o cliente e abre a ficha.
2. Na ficha, «Criar convite» (com o e-mail do cliente já preenchido) gera um código de 12 caracteres, válido 7
   dias, e envia um e-mail com o código e o link `/cliente/entrar?separador=convite`. O link **não** leva o
   código (ADR-041 §2.3).
3. A pessoa abre o link, **escreve o código**, confirma o nome (e o NIF, se faltar), escolhe a palavra-passe,
   aceita os Termos e entra.

São dois passos para a equipa e um código para escrever à mão para o cliente.

**O que se pede:**

- **No formulário «Novo cliente»:** uma opção «Enviar já o convite por e-mail», que cria o cliente e o convite e
  envia o e-mail de uma vez.
- **No e-mail:** um botão «Activar o meu acesso» que abre directamente o primeiro acesso, já com o código. A
  pessoa só confirma o nome, define a palavra-passe e aceita os Termos. O código continua no e-mail, por baixo,
  para quem abrir o link noutro aparelho.

**Fora do âmbito:** mudar o que a pessoa preenche na activação; o convite pelo WhatsApp (continua como está);
retirar o acesso a uma pessoa (D5 do ADR-041, fica para depois).

## 2. Riscos

| Risco | Mitigação |
|---|---|
| O código no link fica nos registos do Nginx, no histórico ou no `Referer` | O código vai no **fragmento** (`#codigo=…`), a parte do endereço que o browser **nunca envia** ao servidor: não chega ao Nginx, aos registos, à Cloudflare nem ao `Referer`. Só o JavaScript da página o lê; depois de o ler, apaga-o da barra de endereço (`history.replaceState`) |
| Os filtros de e-mail (Outlook, Gmail) abrem o link antes da pessoa e gastam o convite | Abrir o link não gasta nada: a página só preenche o campo. O convite só se gasta quando a pessoa carrega em «Activar e entrar». E o fragmento nem chega ao servidor |
| Quem recebe um e-mail reencaminhado activa a conta | Como hoje: uso único, 7 dias, revogável na ficha, 10 tentativas por hora por IP; a pessoa vê o nome da empresa antes de activar. O e-mail vai só para o endereço escrito pela equipa |
| E-mail errado no «Novo cliente» | O formulário diz para onde vai («O convite vai para geral@…»); a ficha mostra o convite em aberto com «Revogar» |
| O envio falha (Resend em baixo) | O cliente e o convite ficam criados; a ficha mostra o código e a mensagem uma vez, com «Copiar mensagem» para o WhatsApp, como hoje |
| Alternativa rejeitada: criar a conta já com um link de «redefinir senha» | Criaria uma conta antes de a pessoa aceitar os Termos (contra o ADR-042), e o link de redefinição dura só 60 minutos. Ver D2 |

## 3. Arquitectura

Sem tabelas, colunas ou migrações novas. Sem dependências novas.

- **`src/application/clients/manage-clients.ts`:** `createClient` passa a aceitar `invite: boolean`. Com ele, a
  seguir ao cliente criado, chama o `inviteClientContact` que já existe (mesma permissão `client:update` total,
  mesmo `AuditLog`). Quem tem só `client:create` sem `client:update` total não vê a opção (hoje são os mesmos
  três papéis).
- **`src/domain/clients/clients.ts`:** `activationLink(siteUrl, code?)` passa a pôr o código no fragmento quando
  é para o e-mail. A mensagem do WhatsApp continua sem o código no link (D3).
- **`src/infra/client-auth/email.ts`:** o botão usa o link com o fragmento; o código continua escrito no corpo.
- **`src/app/cliente/entrar/`:** o formulário do convite lê `#codigo=` ao abrir, apaga-o da barra, preenche o
  campo e valida-o logo (o mesmo `previewInviteAction` de hoje). Sem JavaScript, a pessoa escreve o código.
- **`src/app/admin/(painel)/clientes/`:** caixa «Enviar já o convite por e-mail» no «Novo cliente»; ao criar,
  a ficha abre com o aviso «Cliente criado e convite enviado para …» (ou o código para copiar, se o envio falhou).

## 4. Domínio

Nada muda nas regras: um convite em aberto por cliente e e-mail (imposto na base), 7 dias, uso único, código só
em hash. Muda só **onde** o código viaja: também no fragmento do link do e-mail.

## 5. Modelo de dados

Sem alterações.

## 6. Contratos

| Acção | Muda | Permissão | `AuditLog` |
|---|---|---|---|
| `createClientAction` | campo novo `invite` (`"on"` ou ausente), validado por Zod | `client:create`; com `invite`, também `client:update` total | `client.created` e, com convite, `client.portal_invite_created` (os dois de hoje) |
| E-mail do convite | botão com `…/cliente/entrar?separador=convite#codigo=XXXX-XXXX-XXXX` | — | — |
| Página de activação | lê o fragmento no browser | — | As tentativas continuam em `AuthEvent` |

## 7. Testes

- **Unitários:** o link do e-mail leva o código só no fragmento e o da mensagem do WhatsApp não o leva; o e-mail
  continua sem termos técnicos; criar com `invite` sem `client:update` total é recusado.
- **Base real:** criar com convite escreve o cliente, o convite (hash) e os dois `AuditLog`; o código em claro
  não fica em tabela nenhuma; com o envio a falhar, o cliente e o convite ficam e a resposta diz que falhou.
- **E2E (3 dispositivos):** a equipa cria um cliente com «Enviar já o convite»; a pessoa abre o link do e-mail
  capturado, o código aparece já validado, define a palavra-passe e entra; o endereço fica sem `#codigo`; o
  registo de acessos do Nginx do e2e não tem o código; o convite passa a «Activado».
- **Mutações:** 3 novas (o fragmento passa a query, a opção ignora a permissão, o fragmento não é apagado).
- **Regressão:** os e2e dos convites de hoje (código escrito à mão) continuam a passar.

## 8. Observabilidade

Os `AuditLog` e `AuthEvent` de hoje chegam. Na ficha, o convite mostra «enviado por e-mail» ou «envio falhou».

## 9. Critérios de aceite

1. Em produção, a equipa cria um cliente com a opção ligada e o e-mail chega com o botão.
2. O botão abre a activação com o código já validado; a pessoa define a palavra-passe e entra no portal.
3. O código não aparece em nenhum registo do servidor nem na barra de endereço depois de lido.
4. Sem a opção, tudo funciona como hoje.
5. Unitários, `test:db`, e2e, mutações, lint, `tsc`, build e CI 6/6.

## 10. Decisões para o responsável

| # | Pergunta | Recomendação |
|---|---|---|
| D1 | A opção «Enviar já o convite por e-mail» vem ligada por omissão? | **Sim**, para o e-mail do cliente; desliga-se num clique |
| D2 | Como é o «primeiro acesso» | **Link de activação com o código no fragmento** (acima). A alternativa, criar já a conta e mandar um link de «redefinir senha», cria contas sem os Termos aceites e o link dura só 60 min |
| D3 | A mensagem do WhatsApp passa também a levar o código no link? | **Não**: o WhatsApp mostra pré-visualizações e guarda cópias; fica como hoje (link + código à parte) |
| D4 | Novo ADR | **ADR-047**, que substitui só o ponto do ADR-041 §2.3 «o código nunca vai no endereço» por «nunca vai na parte do endereço que chega ao servidor» |
