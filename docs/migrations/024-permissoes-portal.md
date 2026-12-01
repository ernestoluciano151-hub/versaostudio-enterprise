# Migração 024: permissões do portal no catálogo das concessões pontuais

`prisma/migrations/20261129120000_permissoes_portal`
([ADR-042 Área do Cliente](../adr/ADR-042-portal-do-cliente.md), fusão com os painéis da equipa).

**Numeração.** Era a 018, o mesmo número dos [papéis unificados](018-papeis-unificados.md); passou a 024 a 01/12
([índice](README.md)). O SQL não muda.

## O que faz

- Redefine a regra `Membership_granted_permissions_known` com o catálogo completo do código: as 100 permissões dos
  painéis (migração 017, salários) e as 4 do portal (`proposal:respond`, `review:respond`, `service_request:create`,
  `project_message:send`).
- Só alarga a lista: nenhuma concessão existente fica inválida, e a migração não muda dados.

## Porquê

Os dois ramos acrescentaram permissões em paralelo. O teste `tests/db/panels.test.ts` exige que a lista da regra
seja exactamente `PERMISSIONS`; sem esta migração, falhava depois da fusão.

## Rollback

Não é preciso: a versão anterior da aplicação não usa as 4 permissões e uma lista mais larga não a afecta. Se for
mesmo preciso voltar à lista anterior, repor a regra da migração 017 (`20261129090000_salarios`) com o dono do
esquema, depois de confirmar que nenhuma `Membership` tem estas 4 concedidas.
