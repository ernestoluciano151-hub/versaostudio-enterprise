# Migração 015 — Convites de acesso à Área do Cliente

**Data:** 2026-11-26 · **Migração:** `prisma/migrations/20261126180000_convite_cliente`
**Decisão:** [ADR-036](../adr/ADR-036-portal-do-cliente.md) D2 e notas da Fase 3

Só acrescenta: uma tabela nova, duas funções de consulta e os privilégios delas. Não altera tabelas nem dados
existentes. Corre pelo `deploy.sh`, como as anteriores, seguida de `deploy/postgres/app-privileges.sql`.

**Numeração provisória.** O ramo `feature/paineis-equipa` usa as migrações 011 a 013. O carimbo
(`20261126180000`) é posterior às delas e à 014. Se a ordem mudar na fusão, renumera-se o documento, não o SQL.
As tabelas de dados do portal previstas no ADR-036 («migração 015») passam a ser a 016.

## O que muda

| Onde | O quê |
|---|---|
| `ClientInvitation` | Convite de um contacto de uma `Client`: e-mail, hash do código, validade, aceite (quem, quando, versões dos termos e da política), revogação, quem o criou |
| FK `(organizationId, clientId)` → `Client` | O convite pertence à empresa e à organização dela; apagar a `Client` apaga os convites |
| CHECK `single_outcome` | Aceite **ou** revogado, nunca os dois |
| CHECK `expiry_after_creation` | A validade acaba depois da criação |
| CHECK `code_hash_format` | SHA-256 em hexadecimal: o código em claro nunca chega à base |
| CHECK `email_canonical` | E-mail em minúsculas, sem espaços, até 254 caracteres |
| CHECK `acceptance_recorded` | Um convite aceite tem sempre quem o aceitou e as duas versões |
| RLS (`ENABLE` + `FORCE`) | Política `ClientInvitation_tenant_isolation` por `organizationId`, como as outras tabelas de negócio (ADR-013) |
| `app_find_client_invitation(hash)` | `SECURITY DEFINER`, `search_path` fixo: lê o convite pelo hash antes de haver contexto (quem activa ainda não tem sessão) e devolve só o que a activação precisa: nome da empresa, se já tem NIF, se está activa, e-mail, datas |
| `app_client_portal_links(userId)` | `SECURITY DEFINER`, `search_path` fixo: as empresas não apagadas a que a pessoa tem acesso no portal (`ClientUser`), a principal primeiro e depois a mais antiga |
| Privilégios da app | `EXECUTE` nas duas funções; sem `DELETE` nem `TRUNCATE` na tabela (um convite revoga-se, não se apaga) |

## O código de convite

12 símbolos de um alfabeto de 31 (sem `0`, `O`, `1`, `I`, `L`), ≈ 59 bits, escrito `XXXX-XXXX-XXXX`. Na base fica
o SHA-256 da forma canónica (maiúsculas, sem hífenes nem espaços). Vale 7 dias e só uma vez. A validação e a
activação partilham um limite de 10 tentativas por hora e por IP. Um código desconhecido, expirado, usado,
revogado ou de uma empresa apagada recebe sempre a mesma resposta.

## Dados existentes

Nenhum: a tabela nasce vazia. As contas de clientes que já tenham `ClientUser` continuam a funcionar.

## Rollback

- **A base** não recua (ADR-011). A versão anterior da aplicação continua a funcionar: não conhece a tabela nem as
  funções.
- **A aplicação** volta à imagem anterior sem passos extra. Os convites pendentes ficam na tabela até à nova
  versão voltar.

## Testes

- `tests/db/schema.test.ts`: o esquema Prisma e as migrações coincidem; RLS forçado em 60 tabelas; as funções
  `SECURITY DEFINER` previstas.
- `tests/db/client-auth.test.ts`: convite gerado pelo caso de uso e activado; só o hash na base; o mesmo código
  não serve duas vezes; NIF só preenche um vazio e fica auditado sem o valor; outra organização não vê os convites
  (RLS); a aplicação não apaga convites (`42501`); convite para uma empresa de outra organização → não encontrado.
- `tests/application/client-auth.test.ts`: as regras do convite sem base (expirado, usado, revogado, termos,
  senha, e-mail em uso, pedidos em paralelo, limite, permissão para gerar).
- `deploy/checks/verify.sh`: 11 funções previstas e 60/60 tabelas com RLS forçado.
