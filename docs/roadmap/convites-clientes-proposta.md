# Proposta — Convidar clientes para a Área do Cliente (backoffice)

**Estado:** aprovada pelo responsável a 01/12 («Aprovo, avançar»); implementada em `feature/convites-clientes`, decisões em [ADR-041](../adr/ADR-041-convites-de-clientes.md) · **Data:** 01/12/2026 · **Branch:** `feature/convites-clientes`
(a partir de `rebuild/hetzner` em `04eebe0`) · **Segue:** [ADR-042](../adr/ADR-042-portal-do-cliente.md), Fase 3

Sem este ecrã, em produção ninguém consegue activar uma conta na Área do Cliente: o convite só se cria hoje pelo
script de desenvolvimento `scripts/dev/convite-cliente.ts`, que recusa produção. Nada de código antes da aprovação
desta proposta (CLAUDE.md, «Ordem de trabalho obrigatória»).

---

## 1. Requisitos

O que já existe e se reaproveita sem mudar:

- **Caso de uso** `createClientInvitation` (`src/application/client-auth/invitation.ts`): exige `client:update` com
  âmbito total, gera um código de 12 caracteres, guarda só o hash, válido 7 dias, regista
  `client.portal_invite_created` no `AuditLog`.
- **Tabela** `ClientInvitation` (migração `20261126180000_convite_cliente`): RLS por organização, um só desfecho
  (aceite **ou** revogado), sem `DELETE` para a aplicação (o histórico fica).
- **Activação** em `/cliente/entrar?separador=convite`: a pessoa escreve o código, confirma o nome e o NIF, escolhe a
  senha e aceita os Termos e a Política.
- **Padrão da equipa** (`/admin/equipa`): o link do convite aparece uma vez no ecrã, para o enviar pelo WhatsApp;
  lista de convites pendentes com «Revogar».

O que falta (o âmbito desta proposta):

1. **Lista de clientes** `/admin/clientes`: pesquisa por nome, NIF ou e-mail; por cliente, se tem acesso ao portal
   (quantas pessoas), convites pendentes e gestor de conta.
2. **Ficha do cliente** `/admin/clientes/[id]`, secção «Área do Cliente»:
   - **Convidar** uma pessoa (e-mail). O código e uma mensagem pronta aparecem **uma vez**, com «Copiar mensagem»
     para o WhatsApp (o canal dominante) e, conforme a decisão D3, também por e-mail.
   - **Convites**: pendentes, aceites, expirados e revogados, com quem criou e quando. «Revogar» nos pendentes;
     «Gerar novo código» revoga o anterior e cria outro.
   - **Pessoas com acesso**: nome, e-mail, último acesso.
3. **Criar cliente** (decisão D4): nome, tipo (empresa ou particular), NIF, e-mail, telefone/WhatsApp. Hoje um
   cliente só nasce de «Proposta ganha → Passar para Produção» no painel do Comercial.
4. Entrada «Clientes» no menu do backoffice, só para quem tem `client:read`.

Fora do âmbito: editar todos os campos do cliente (CRM), retirar o acesso a uma pessoa (D5), envio automático por
WhatsApp, apagar clientes.

## 2. Riscos

| Risco | Mitigação |
|---|---|
| Convite para o e-mail errado dá acesso aos dados de outra empresa | O código só serve com o e-mail certo **e** expira em 7 dias; revogar é imediato; o ecrã mostra o nome da empresa e o e-mail antes de criar. A pessoa vê o nome da empresa ao activar |
| Código interceptado (WhatsApp encaminhado) | Uso único, 7 dias, 10 tentativas por hora por IP (já existe), revogável; a senha e o 2FA continuam a ser da pessoa |
| Código em claro nos registos | O código só existe na resposta da acção e no ecrã; nunca no URL, no `AuditLog` nem nos logs (teste) |
| Um papel sem `client:update` total convida | `requirePermission` no caso de uso (já existe) + teste por papel; o ecrã esconde, a base não depende do ecrã |
| Ver clientes de outra organização (IDOR) | `organizationId` em todo o `where` + RLS; e2e com duas empresas |
| Fotógrafo/Editor (`client:read` «own») vê clientes que não são seus | A lista usa o âmbito: «own» só mostra os clientes dos projectos em que trabalha (ou a lista fica só para «all», D2) |
| Muitos convites pendentes para a mesma pessoa | «Gerar novo código» revoga o anterior; no máximo 1 pendente por cliente e e-mail (regra na aplicação; índice único parcial se D6) |

## 3. Arquitectura

- `src/app/admin/(painel)/clientes/` — `page.tsx` (lista), `[id]/page.tsx` (ficha), `actions.ts` (server actions
  com `Idempotency` por formulário, como nas outras páginas).
- `src/application/clients/` — casos de uso novos: `list-clients.ts`, `read-client.ts`, `create-client.ts` (D4),
  `revoke-client-invitation.ts`, `reissue-client-invitation.ts`. O `createClientInvitation` existente fica onde está.
- `src/infra/clients/store.ts` — Prisma com `withTenant`, filtro de organização em todas as consultas.
- `src/domain/clients/` — validação pura (nome, NIF, e-mail, telefone angolano), reaproveitando `isTaxId` e
  `normalizeEmail`.
- Sem SDKs novos; o e-mail (se D3) usa o `ResendClientEmailSender` que já existe.

## 4. Domínio

- **Estado de um convite:** `pendente` → `aceite` | `revogado` | `expirado` (calculado por `invitationStatus`, já
  existe). Revogar só um pendente.
- **Gerar novo código** = revogar o pendente + criar outro, na mesma transacção.
- **Mensagem para o WhatsApp** (texto fixo em pt-AO, sem termos técnicos): «Olá! A Versão Digital convidou-o para a
  Área do Cliente da {empresa}. Abra {site}/cliente/entrar?separador=convite e escreva o código {código}. É válido
  até {data}.»

## 5. Modelo de dados

**Provavelmente sem migração.** As tabelas `Client`, `ClientUser`, `ClientInvitation` e `ClientAccountManager` já
existem com RLS. A confirmar na implementação:

- se a aplicação tem `UPDATE` só no `revokedAt` do `ClientInvitation` (se não houver guarda, acrescenta-se uma
  migração que impede mudar outras colunas, com o teste a falhar primeiro);
- D6: índice único parcial «um convite pendente por cliente e e-mail» — seria uma migração nova, só aditiva.

## 6. Contratos (server actions, entradas validadas por Zod)

| Acção | Entrada | Permissão | Saída | `AuditLog` |
|---|---|---|---|---|
| `inviteClientAction` | `clientId`, `email` | `client:update` total | código formatado, data de expiração, mensagem | `client.portal_invite_created` (existe) |
| `revokeClientInvitationAction` | `invitationId` | `client:update` total | ok / `not_found` / `not_pending` | `client.portal_invite_revoked` |
| `reissueClientInvitationAction` | `invitationId` | `client:update` total | como convidar | `revoked` + `created` |
| `createClientAction` (D4) | nome, tipo, NIF?, e-mail, telefone? | `client:create` | `clientId` | `client.created` |

Leitura: `listClients(actor, { q, page })` e `readClient(actor, clientId)` com `client:read` (âmbito D2).

## 7. Testes

- **Unitários:** validação (e-mail, NIF, telefone), texto da mensagem, permissões por papel para cada acção.
- **Base real (`test:db`):** criar, revogar, gerar de novo (o anterior fica revogado), revogar um aceite é recusado,
  isolamento entre duas organizações, `AuditLog` escrito, o código em claro não aparece em nenhuma tabela.
- **E2E (3 dispositivos):** titular convida → copia a mensagem → cliente activa com o código → entra no portal; o
  convite aparece «Aceite» na ficha; comercial convida; fotógrafo não vê o botão nem consegue pela acção (403);
  revogar e o código deixa de servir; 375 px sem deslocação horizontal.
- **Mutações:** 4 a 6 novas (permissão, filtro de organização, revogação do anterior, expiração).
- **Bug encontrado pelo caminho:** teste que falha antes da correcção (regra 19).

## 8. Observabilidade

- `AuditLog` em cada escrita (acima). `AuthEvent` já cobre as tentativas de activação.
- Na ficha, «criado por X em DD/MM» em cada convite.
- Sem métricas novas no `monitor.sh`.

## 9. Critérios de aceite

1. Em produção, o titular cria um convite para um cliente e a pessoa activa a conta e entra no portal, sem script.
2. O código aparece uma vez; recarregar a página não o mostra de novo; não está no URL nem nos registos.
3. Só os papéis com `client:update` total convidam, revogam e geram de novo; os outros recebem 403 pela acção.
4. Nenhum cliente de outra organização aparece ou se abre (e2e e `test:db`).
5. Unitários, `test:db`, e2e, mutações, lint, `tsc` e build a passar; CI 6/6.
6. 375 px e 1440 px sem deslocação horizontal; texto sem termos técnicos.

## 10. Decisões para o responsável

| # | Pergunta | Recomendação |
|---|---|---|
| D1 | Onde fica o ecrã | `/admin/clientes`, com entrada no menu |
| D2 | Quem convida | Quem tem `client:update` total, sem permissão nova: Titular, Administrador, Gestor financeiro e Comercial |
| D3 | Como chega o código | Ecrã com «Copiar mensagem» para o WhatsApp **e** e-mail automático com o código |
| D4 | Criar clientes neste ecrã | Sim (nome, tipo, NIF, e-mail, telefone) |
| D5 | Retirar o acesso a uma pessoa | Fica para depois (precisa de regra na base para não apagar o histórico) |
| D6 | Um só convite pendente por cliente e e-mail | Sim, imposto na base (migração aditiva) |

**Respostas do responsável (01/12):** D2 «Os 4 de hoje», D3 «WhatsApp e e-mail», D4 «Sim», D5 «Fica para depois».

## Diferenças na implementação (01/12)

- **Sem botão «Gerar novo código» à parte.** «Criar convite» para o mesmo e-mail revoga o anterior e cria outro na
  mesma transacção (o mesmo efeito, uma acção a menos no ecrã). Não há `reissueClientInvitationAction`.
- **Um só ficheiro de casos de uso**, `src/application/clients/manage-clients.ts`, em vez de cinco: são curtos e
  partilham o limite e as respostas.
- **Quem não pode ver clientes recebe 403** na lista e na ficha (`forbidden()`, como nos painéis), além de não ver a
  entrada no menu.
- **E-mail já com conta:** o convite é recusado com uma explicação, em vez de falhar só na activação.
- **Papéis unificados (ADR-040, PR n.º 6, entrou a 01/12):** sem permissão nova, como aprovado; com a matriz nova,
  convidam e criam o titular, o administrador e o «Financeiro e comercial» (que absorveu o comercial); «Produção e
  vídeo» só vê; «Fotografia e conteúdo» recebe 403. Os testes e o e2e usam estes papéis. As decisões ficam no
  [ADR-041](../adr/ADR-041-convites-de-clientes.md).
