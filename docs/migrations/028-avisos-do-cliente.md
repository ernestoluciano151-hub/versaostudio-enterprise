# Migração 028: avisos do cliente à equipa

`prisma/migrations/20261208090000_avisos_cliente_enums` e `prisma/migrations/20261208091000_avisos_cliente`
([ADR-042](../adr/ADR-042-portal-do-cliente.md) §4). Vem depois da [027](027-pagamentos-comissao-comprovativo.md).

## Porquê

A 07/12, no roteiro do convite em produção, um pedido feito na Área do Cliente não chegou ao comercial nem à
produção. Cada acção do cliente (novo pedido, mensagem num projecto, resposta a uma proposta) gravava só um evento
no outbox (`DomainEvent`), e ninguém o processava: era o `TODO(ADR-042 fusão)` de `src/infra/portal/team-events.ts`.

A aplicação passa a gravar também a notificação da equipa (`TeamNotification`), na mesma transacção da acção. A
notificação aparece no painel de cada pessoa, no separador «Trabalho», e acorda os painéis abertos pelo aviso
`panel_change` da migração 016, que já existia nesta tabela.

## O que faz

**Parte 1, três valores novos em `TeamNotificationKind`:** `CLIENT_REQUEST`, `CLIENT_MESSAGE` e `CLIENT_APPROVAL`.
Ficam numa migração só deles porque o Postgres não deixa usar um valor de enum na transacção em que é criado.

**Parte 2, a guarda `team_notification_guard`** (a mesma da migração `20261125210000`, com uma regra nova):

- um utilizador da empresa cliente (tem `ClientUser` na organização e nenhuma `Membership` nela, nem inactiva) pode
  criar uma notificação em seu nome, só dos três tipos do cliente;
- os três tipos do cliente só nascem assim: nem um membro da equipa nem o sistema os escrevem;
- o resto não muda: o destinatário tem de ser membro activo da equipa, a notificação nasce por ler, e só o
  destinatário a lê e a marca como lida (as políticas de RLS não mudam).

Só acrescenta valores e substitui a função. Não cria tabelas nem colunas e não muda nenhuma linha.

## Quem recebe

Decidido na aplicação (`teamNoticeRecipients`, `src/domain/portal/team-events.ts`), com os três destinatários da
ADR-042 §4:

- o gestor de conta da empresa; sem gestor, todas as pessoas activas com o papel Financeiro e comercial;
- a equipa activa do projecto, quando a acção é sobre um projecto;
- os titulares.

O download de uma entrega continua só no outbox, sem aviso. O aviso leva um excerto do texto do cliente (até 600
caracteres), porque a equipa ainda não tem um ecrã para os pedidos e as mensagens. Só o destinatário o lê.

## Antes de correr fora do ambiente local

Avisar o responsável para fazer a cópia de segurança, como em todas as migrações. Esta não é destrutiva. A parte 1
corre antes da parte 2 (o Prisma corre-as por ordem). A aplicação antiga continua a funcionar com a migração
aplicada; a nova precisa dela, ou o pedido do cliente falha na guarda.

## Depois de aplicar

`tests/db/portal-team-events.test.ts` prova, com a aplicação verdadeira e a RLS: quem recebe cada aviso, que quem
saiu da equipa não recebe, que só o destinatário o lê, e as recusas da guarda (outro tipo, outro autor, destinatário
de fora da equipa, tipos do cliente escritos pela equipa ou pelo sistema, antigo membro da equipa).

## Rollback

O rollback normal é voltar à imagem anterior: ela não escreve os tipos novos e funciona com a migração aplicada.
Os avisos já gravados ficam.

Para desfazer também a guarda, com o dono do esquema, correr de novo o `CREATE FUNCTION team_notification_guard` da
migração `20261125210000_notificacoes_equipa` como `CREATE OR REPLACE FUNCTION`. Os três valores do enum não se
retiram (o Postgres não o permite sem recriar o tipo); sem a regra nova, a base deixa de os aceitar do cliente.
