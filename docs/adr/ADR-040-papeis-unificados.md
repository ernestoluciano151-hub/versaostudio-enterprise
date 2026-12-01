# ADR-040: Três papéis unificados, à medida da equipa actual

**Data:** 2026-11-30 · **Estado:** **aprovado** pelo responsável a 01/12 («aprovo o ADR-40, envio total»). As escolhas vêm
do pedido dele a 30/11 e das respostas dadas nesse dia: «Um papel, login próprio» e «Sim, poderes completos».

**Substitui:**

- O [ADR-009](ADR-009-role-expansion.md) no número de papéis: a equipa passa de 10 papéis a 5.
- O [ADR-034](ADR-034-paineis-da-equipa.md) D2, só na linha do comercial. Os valores do comercial deixam de ser
  «só os seus», porque o comercial passa a ser o gestor financeiro. O administrador continua sem valores.
- O [ADR-036](ADR-036-paineis-de-negocio.md) na meta mensal: passa a ser do papel «Financeiro e comercial».
- O §2 e o §4 do [rbac.md](../security/rbac.md).

---

## 1. Contexto

O responsável pediu:

> «Em função do pessoal que tenho, Produtor + Videógrafo + Editor estarão num único acesso, num único painel;
> Fotógrafo + Colaborador + Gestor de conteúdo terão um só painel e um só user; Gestor financeiro + Comercial
> também vão ser unificados.»

Respostas às duas perguntas feitas antes de desenhar:

1. «Um só user» quer dizer **um só papel**, com o login de cada pessoa. Não é uma conta partilhada. Cada pessoa
   continua com o seu e-mail e o seu código TOTP, e o `AuditLog` continua a dizer quem fez o quê.
2. Ao juntar o financeiro e o comercial, o papel resultante fica com **os poderes completos dos dois**. O
   responsável aceitou que deixa de haver separação entre vender e mexer no dinheiro.

## 2. Decisão

### D1. Cinco papéis de equipa

| Papel (valor na base) | Nome na aplicação | Junta | Painel |
|---|---|---|---|
| `OWNER` | Titular | (igual) | Centro de Comando |
| `ADMIN` | Administrador | (igual) | Painel do Administrador |
| `PRODUCER` | Produção e vídeo | Produtor, Videógrafo, Editor | `/admin/painel/produtor` |
| `CONTENT_MANAGER` | Fotografia e conteúdo | Fotógrafo, Colaborador, Gestor de conteúdo | `/admin/painel/conteudo` |
| `FINANCE_MANAGER` | Financeiro e comercial | Gestor financeiro, Comercial | `/admin/painel/financeiro` |

O `CLIENT` não muda.

### D2. Permissões: a união dos papéis que se juntam

Cada papel unificado tem tudo o que tinha qualquer dos papéis que junta. Quando dois tinham a mesma permissão
com âmbitos diferentes, fica o maior: ✅ ganha a 🔒.

- **Produção e vídeo:** igual ao antigo Produtor, que já tinha tudo o que o videógrafo e o editor tinham, e com
  âmbito total.
- **Fotografia e conteúdo:** o gestor de conteúdo mais o que o fotógrafo e o colaborador tinham sobre as
  sessões que lhes são atribuídas. Recebe 10 permissões novas, todas 🔒 (só o atribuído), excepto
  `resource:read`: `client:read`, `booking:read`, `production:read`, `production:update`, `resource:read`,
  `availability:manage`, `deliverable:read`, `deliverable:create`, `file:download` e `file:read`. Continua sem
  nenhuma permissão financeira.
- **Financeiro e comercial:** o gestor financeiro mais o comercial. Recebe 14 permissões novas:
  - leads: `lead:read`, `lead:create`, `lead:update`, `lead:assign`;
  - clientes, propostas e projectos: `client:create`, `proposal:create`, `proposal:send`, `project:create`;
  - reservas e recursos: `booking:update`, `resource:read`;
  - conteúdo: `content:read`, `post:read`;
  - painel: `task:read` 🔒, `time:read` 🔒.

  Os valores (`finance:amounts`) e as facturas (`invoice:read`) ficam com âmbito total, como já tinha o
  financeiro.

Tudo o que só o titular tem continua só do titular: aprovações, salários, metas, eliminações, `file:purge` e
`deletion:approve`.

### D3. Os valores antigos ficam no tipo da base, mas ninguém os pode ter

`PHOTOGRAPHER`, `VIDEOGRAPHER`, `EDITOR`, `SALES` e `STAFF` ficam no `enum "Role"` do Postgres. Tirá-los obrigava
a recriar o tipo. Há funções que o devolvem ou o declaram (`team_member_role`, `auth_memberships`, as de
convites), e isso teria de ser feito com a produção a funcionar. Em vez disso:

- a migração `20261130090000_papeis_unificados` passa cada membro para o papel novo:
  - `PHOTOGRAPHER` e `STAFF` passam a `CONTENT_MANAGER`;
  - `VIDEOGRAPHER` e `EDITOR` passam a `PRODUCER`;
  - `SALES` passa a `FINANCE_MANAGER`;
- cada mudança fica no `AuditLog` (`membership.role_unified`, actor `SYSTEM`, com o papel de antes e o de
  depois), o que permite repor tudo à mão, se for preciso;
- os convites ainda por aceitar mudam da mesma forma;
- dois `CHECK` novos impedem estes valores:
  - `Membership_role_active`, em todos os membros;
  - `Invitation_role_active`, nos convites ainda abertos. Os aceites e os revogados guardam o papel com que
    foram feitos.
- no código, `RETIRED_ROLES` lista estes cinco valores. Uma membership com um deles não dá acesso. Isto não
  deve acontecer depois da migração, mas, se acontecer, a falha fecha o acesso em vez de o abrir.

### D4. Painéis

- **Produção e vídeo:** o painel do produtor, sem mudanças. Já tinha a produção, as sessões, a edição, o
  equipamento e o trabalho.
- **Fotografia e conteúdo:** os separadores do gestor de conteúdo, mais «Sessões», com as sessões de fotografia
  e vídeo atribuídas à pessoa, e «Equipamento», com as requisições. Desaparece a faixa «Acesso restrito» do
  colaborador.
- **Financeiro e comercial:** os separadores do financeiro, mais «Pipeline» e «Follow-ups». Os indicadores
  comerciais aparecem nesses dois separadores.
- Os endereços antigos redireccionam para o painel novo: `fotografo` e `colaborador` vão para `conteudo`;
  `videografo` e `editor` vão para `produtor`; `comercial` vai para `financeiro`. O redireccionamento decide-se antes
  de procurar o membro do endereço (`?membro=` segue tal como veio), para o destino não revelar quem existe.

### D5. Mapa de Fluxo e listas de pessoas

- **Mapa de Fluxo:** a etapa Comercial aponta para o painel financeiro. A Captação aponta para os painéis da
  produção e da fotografia. A Pós-produção aponta para o painel da produção.
- **Equipa de uma sessão:** vem de Produção e vídeo e de Fotografia e conteúdo. A lista de editores vem de
  Produção e vídeo.
- **Base de dados:** dois triggers mudam.
  - `project_guard`: passar um negócio à produção exige `project:create` a `OWNER`, `ADMIN` ou
    `FINANCE_MANAGER`. Antes era `SALES`.
  - `sales_target_guard`: a meta mensal é de um membro `FINANCE_MANAGER` activo.

## 3. Consequências

- **Separação de funções no dinheiro:** quem vende pode agora confirmar pagamentos à mão, reembolsar, anular
  facturas, libertar entregáveis sem pagamento e gerir contas a pagar. Estas acções continuam a exigir
  justificação e a ficar no `AuditLog` (CRITICAL nas que já eram), e o titular vê-as no Centro de Comando.
  Aceite pelo responsável a 30/11.
- **Fotografia e conteúdo** publica no site, lança campanhas e aprova publicações, como o gestor de conteúdo já
  fazia. Nas sessões vê só as que lhe estão atribuídas.
- **Envio de ficheiros:** o gestor de conteúdo já tinha `file:upload` com âmbito total. Pela regra da união, quem
  era fotógrafo ou colaborador passa a poder enviar ficheiros para qualquer projecto (antes, só para os
  atribuídos), e a lista de projectos do envio mostra todos, com o nome do cliente. Ver e descarregar continuam
  só nos atribuídos. **Decidido pelo responsável a 01/12: envio total** (fica como está; a alternativa era 🔒 para
  todo o papel, o que tiraria ao gestor de conteúdo o envio para projectos que não lhe estão atribuídos).
- Os relatórios de ocupação deixam de distinguir fotógrafo de videógrafo pelo papel. A distinção fica no tipo de
  sessão (`PHOTO` ou `VIDEO`).
- Quando a equipa crescer, voltar a separar papéis pede um ADR novo e uma migração no sentido contrário. Os
  valores continuam no tipo da base.

## 4. Rollback

1. Reverter o código: a matriz e os painéis voltam aos 10 papéis.
2. Tirar os dois `CHECK`.
3. Repor o papel de cada membro a partir do `AuditLog`:

   ```sql
   UPDATE "Membership" m SET "role" = (a."before"->>'role')::"Role"
   FROM "AuditLog" a
   WHERE a."action" = 'membership.role_unified' AND a."entityType" = 'Membership' AND a."entityId" = m."id";
   ```

4. Repor `project_guard` e `sales_target_guard` com o texto das migrações `20261127090000_fluxo` e
   `20261126150000_negocio`.

## 5. Testes

- `tests/domain/permissions.test.ts`: as colunas do §4 do rbac.md seguem os 6 papéis activos. Os papéis
  retirados não têm nenhuma permissão. Cada papel unificado contém tudo o que tinham os papéis que juntou.
- Testes de domínio dos painéis: o acesso, os separadores, os endereços antigos e o Mapa de Fluxo.
- Testes da base:
  - a migração muda os membros e escreve o `AuditLog`;
  - os `CHECK` recusam papéis retirados;
  - os triggers aceitam o `FINANCE_MANAGER`;
  - as permissões 🔒 da Fotografia e conteúdo continuam a filtrar pelo atribuído.
- `e2e/panels.spec.ts`: um utilizador de cada um dos 5 papéis abre só o seu painel e só vê valores com
  permissão.
