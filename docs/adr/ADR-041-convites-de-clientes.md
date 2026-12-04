# ADR-041: Clientes no backoffice e convites para a Área do Cliente

**Data:** 2026-12-01 · **Estado:** **aceite**; implementação aprovada pelo responsável a 01/12 («Aprovo»); em produção a 01/12 (`d544294`, `verify.sh` 195/0). Proposta e respostas em
[convites-clientes-proposta.md](../roadmap/convites-clientes-proposta.md). Escolhas do responsável a 01/12: «Os 4
de hoje», «WhatsApp e e-mail», «Sim» (criar clientes), «Fica para depois» (retirar o acesso) e «Aprovo, avançar».

**Completa** o [ADR-042 (portal do cliente)](ADR-042-portal-do-cliente.md): a activação por código já existia, mas
só a base dos testes criava convites. Não muda a matriz do [rbac.md](../security/rbac.md); usa os papéis unificados do
[ADR-040](ADR-040-papeis-unificados.md), que entrou no `rebuild/hetzner` no mesmo dia.

---

## 1. Contexto

A Área do Cliente (ADR-042) abre-se com um código de convite: a pessoa escreve-o em
`/cliente/entrar?separador=convite`, escolhe a palavra-passe e aceita os Termos. Faltava à equipa um ecrã para
ver os clientes, criá-los e gerar esses códigos. Até aqui, um cliente só nascia de «Proposta ganha → Passar para
Produção» no painel do Comercial.

## 2. Decisões

### 2.1 Onde (D1)

- `/admin/clientes`: lista com pesquisa por nome, nome legal, e-mail ou NIF (até 100, os mais recentes primeiro).
  Cada cliente mostra quantas pessoas têm acesso e quantos convites estão em aberto.
- `/admin/clientes/[id]`: dados do cliente, «Pessoas com acesso» (nome, e-mail, último acesso) e «Convites» (estado,
  quem criou, quando).
- Entrada «Clientes» no menu, logo a seguir a «Pedidos», para quem tem `client:read` de âmbito total.

### 2.2 Quem pode (D2, D4): sem permissão nova

| Acção | Permissão | Papéis hoje |
|---|---|---|
| Ver a lista e a ficha | `client:read` = all | OWNER, ADMIN, FINANCE_MANAGER, PRODUCER |
| Convidar e revogar | `client:update` = all | OWNER, ADMIN, FINANCE_MANAGER |
| Criar cliente | `client:create` | OWNER, ADMIN, FINANCE_MANAGER |

- «Financeiro e comercial» (FINANCE_MANAGER) absorveu o antigo comercial: cria, convida e revoga. «Produção e vídeo»
  (PRODUCER) vê, mas não convida.
- «Fotografia e conteúdo» (CONTENT_MANAGER) tem `client:read` só «own»: não vê a entrada e recebe 403 na lista e na
  ficha (`forbidden()`, como nos painéis).
- A proposta foi aprovada com os papéis anteriores («Os 4 de hoje»); a regra de fundo — sem permissão nova, segue a
  matriz — mantém-se, e os papéis acima são o que a matriz do ADR-040 dá.
- `createClientInvitation` mantém o `requirePermission(actor, "client:update")`. Os casos de uso recusam antes de
  tocar na base.

### 2.3 O convite (D3): WhatsApp e e-mail

- O código (12 caracteres, mostrado como `XXXX-XXXX-XXXX`) e uma mensagem pronta aparecem **uma vez** no ecrã, com
  «Copiar mensagem» para o WhatsApp. A mensagem diz em nome de que empresa, o link sem o código e a validade.
- Ao mesmo tempo sai um e-mail com o mesmo texto (Resend, ADR-020). Se o e-mail falhar ou não estiver configurado,
  o convite fica criado e o ecrã diz para enviar pelo WhatsApp.
- O código nunca vai no endereço, no `AuditLog` nem nos registos: na base só fica o hash (já era assim). **Alterado pelo [ADR-047](ADR-047-convite-ao-criar-cliente.md) (04/12):** o link do e-mail leva o código no fragmento (`#codigo=`), que não chega ao servidor.
- Um convite novo para o mesmo cliente e e-mail revoga o anterior na mesma transacção. Não há botão «Gerar novo
  código» à parte: «Criar convite» para o mesmo e-mail faz o mesmo.
- Um e-mail que já tem conta (da equipa ou de outra empresa) é recusado com uma explicação.
- Limite: 30 alterações por minuto por membro da equipa (criar, convidar, revogar).

### 2.4 Na base (D6): migração 019

[Migração 019](../migrations/019-convites-clientes.md), só aditiva:

- Índice único parcial `ClientInvitation_one_open`: um só convite em aberto (nem aceite nem revogado) por
  organização, cliente e e-mail. Dois convites em paralelo: um ganha, o outro recebe «Acabou de ser criado outro
  convite…».
- Trigger `ClientInvitation_guard`: só `acceptedAt` e `revokedAt` mudam, uma vez cada; aceite e revogado são finais.

### 2.5 Fica para depois (D5)

Retirar o acesso a uma pessoa que já activou, editar todos os campos do cliente, apagar clientes e o envio
automático pelo WhatsApp.

## 3. Consequências

- Registos no `AuditLog`: `client.created` (origem, tipo, se tem NIF; sem nome, e-mail nem NIF),
  `client.portal_invite_created` e `client.portal_invite_revoked` (motivo `replaced` ou `revoked`).
- O `verify.sh` confirma o trigger e o índice na produção depois de aplicar a migração.
- Ficheiros partilhados com alterações aditivas: o ícone `building` em `Icon.tsx`, a entrada em `nav.ts`, e o
  `createClientInvitation`, as portas, o directório e o modelo de e-mail da entrada do cliente.

## 4. Testes

- Unitários: `tests/domain/clients.test.ts`, `tests/application/clients.test.ts`,
  `tests/application/client-auth.test.ts`.
- Base real: `tests/db/client-invitations.test.ts` (regras da migração, rollback, casos de uso com o Prisma).
- Browser: `e2e/clientes.spec.ts` nos três tamanhos.
- Mutações `clients.*` em `tests/mutations/catalog.ts`.
