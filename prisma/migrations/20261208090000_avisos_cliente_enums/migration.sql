-- Migração 028, parte 1 (ADR-042 §4, avisos à equipa das acções do cliente): três valores novos no tipo da
-- notificação da equipa. Ficam numa migração só deles porque o Postgres não deixa usar um valor de enum na mesma
-- transacção em que é criado, e a parte 2 usa-os na guarda.
-- Só acrescenta. Um valor de enum não se retira: o rollback está em docs/migrations/028-avisos-do-cliente.md.

-- Novo pedido de serviço feito na Área do Cliente.
ALTER TYPE "TeamNotificationKind" ADD VALUE 'CLIENT_REQUEST';
-- Mensagem do cliente na conversa de um projecto.
ALTER TYPE "TeamNotificationKind" ADD VALUE 'CLIENT_MESSAGE';
-- Proposta aprovada, ou alterações pedidas, pelo cliente.
ALTER TYPE "TeamNotificationKind" ADD VALUE 'CLIENT_APPROVAL';
