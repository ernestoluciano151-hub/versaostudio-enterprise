# ADR-020 — Envio de e-mail pelo Resend (recuperação de palavra-passe)

**Data:** 2026-11-19 · **Estado:** aceite e activo — pedido pelo responsável a 19/11 («vamos ativar o
resend»); conta, domínio `versaodigitallda.com` e chave colocados pelo responsável no mesmo dia, e-mail de teste recebido.
**Substitui:** a linha «Envio real de e-mails» da secção «Fica de fora» do ADR-014 (só para a
recuperação de palavra-passe). O resto do ADR-014 mantém-se.
**Complementa:** ADR-001 (Resend na stack), ADR-018 (segredos em ficheiros).

---

## 1. Contexto

- A 19/11 o OWNER de reserva ficou sem conseguir entrar (2FA bloqueado). A recuperação por e-mail
  respondeu «O envio de e-mails ainda não está configurado» (ADR-014: sem chave do Resend nem domínio).
- **O e-mail não resolve um 2FA perdido.** Redefinir a palavra-passe não desliga o 2FA. Para um
  2FA perdido, o caminho é «Repor 2FA» por um OWNER (Equipa), ou um código de recuperação.
- Custo: o plano gratuito do Resend (3 000 e-mails/mês, 100/dia, 1 domínio) chega para a equipa.
  Sem aumento de custos. O Resend já estava escolhido na stack (ADR-001); não é um fornecedor novo.

## 2. Decisão

1. **API HTTP do Resend, sem SDK** (`src/infra/email/resend.ts`): um `POST https://api.resend.com/emails`
   com a chave no cabeçalho, 10 s de limite e redireccionamentos recusados. Os erros têm só o estado
   HTTP (`resend_401`) ou o tipo da falha de rede; nunca a chave, o destinatário, o link ou a resposta.
2. **Configuração:** `RESEND_API_KEY` (segredo, só por ficheiro em produção:
   `/etc/versao-studio/secrets/resend_api_key`, `root:1000` 440, montado só na app e no `auth-tools`, que valida a mesma configuração e não tem saída para a Internet) e `EMAIL_FROM`
   (no `app.env`, não é segredo). As duas ou nenhuma, ou a app não arranca. O ficheiro vazio é
   «desligado», como o `r2_files_secret_access_key` sem armazenamento.
3. **Domínio de envio:** o responsável verificou o domínio principal `versaodigitallda.com` (a sugestão
   era um subdomínio, para separar a reputação do envio). O remetente é escolhido no `configure-email.sh set`. Remetente por omissão
   `Versão Digital <nao-responder@mail.versaodigitallda.com>`. Os registos DNS são os que o painel do
   Resend mostrar; quem os põe é o responsável.
4. **Chave com permissão só de envio** («Sending access») e só para esse domínio. Colocada pelo
   responsável com `deploy/configure-email.sh set`: lida sem eco e escrita no ficheiro por `sudo`;
   nunca na linha de comando, no ambiente dos contentores, nos registos ou no chat. Se a app não
   arrancar com a configuração nova, o script repõe a anterior.
5. **O que se envia agora:** só o link de recuperação de palavra-passe (60 min, uso único). Se o envio
   falhar, o formulário diz que não foi possível enviar, em vez de dizer que o e-mail vai chegar.
   Fica um `AuthEvent` com `email_failed:<estado>`. Isto só acontece para contas que existem: com o
   fornecedor em falha, a resposta deixa perceber que o e-mail tem conta. Aceite: pedidos limitados a
   3/h por IP e por e-mail, e a alternativa seria dizer «enviámos» sem ter enviado.

## 3. Fica de fora (por agora)

- Aviso ao titular depois de uma redefinição ou de um «Repor 2FA» (`authentication.md`): fica para
  depois de o envio estar provado em produção.
- Convites por e-mail (continuam a ser um link mostrado uma vez, para enviar por WhatsApp).
- Magic link do portal de clientes (ADR-014; etapa do portal).

## 4. Consequências

- Mais um segredo no servidor, com o mesmo tratamento dos outros (`verify.sh`: dono e modo, montado
  só na app, nunca no ambiente, chave e remetente juntos).
- Testes: o envio com um `fetch` falso (pedido, erros sem dados, tempo esgotado, HTML escapado), a
  configuração (as duas ou nenhuma, só por ficheiro, formato), e na base o link que chega por e-mail
  e define a senha uma vez, o e-mail desconhecido que não envia nada, e a falha do envio dita ao utilizador.
