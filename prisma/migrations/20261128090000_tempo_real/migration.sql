-- Migração 016 (ADR-038, Fase 9 do ADR-034): actualização automática dos painéis. Cada escrita confirmada numa
-- tabela que os painéis mostram avisa a aplicação (NOTIFY "panel_change", com o id da organização e mais nada).
-- A aplicação ouve com uma ligação só para isso e responde ao browser «mudou / não mudou» sem consultar a base.
-- Só acrescenta: 1 função e 33 triggers. Não escreve em nenhum dado. Rollback: docs/migrations/016-tempo-real.md.

-- O NOTIFY só sai no COMMIT (num ROLLBACK não sai nada) e o Postgres junta os avisos iguais da mesma transacção:
-- mudar 200 linhas da mesma organização dá um aviso, não 200.
CREATE FUNCTION "panel_change_notify"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE org text;
BEGIN
  IF TG_OP = 'DELETE' THEN org := OLD."organizationId"; ELSE org := NEW."organizationId"; END IF;
  IF org IS NOT NULL THEN PERFORM pg_notify('panel_change', org); END IF;
  RETURN NULL;
END $$;

-- As tabelas que os painéis lêem (src/infra/panels/*), com organizationId. Ficam de fora, de propósito:
--   AuditLog: abrir o painel de outro membro escreve nela (supervisão, ADR-034); avisar daria uma actualização em
--             ciclo. O que se audita muda também uma das tabelas abaixo.
--   StorageUsage: muda com cada FileObject, que já avisa.
--   User: sem organizationId; o nome de quem muda de nome aparece na próxima actualização.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'Activity', 'Approval', 'Booking', 'Client', 'DeletionRequest', 'EditJob', 'EditVersion', 'EquipmentRequest',
    'Expense', 'FileObject', 'Invoice', 'Lead', 'Membership', 'Payable', 'Payment', 'ProductionNote', 'Project',
    'ProjectStageTransition', 'Proposal', 'Resource', 'ReviewComment', 'SalesTarget', 'Shoot', 'ShootCrew',
    'ShootEquipment', 'ShootFile', 'SocialMediaPost', 'StoragePolicy', 'Task', 'TeamActivity', 'TeamNotification',
    'TeamReport', 'TimeEntry'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION "panel_change_notify"()',
                   t || '_panel_change', t);
  END LOOP;
END $$;

-- A função não é da aplicação (os triggers chamam-na); deploy/postgres/app-privileges.sql repete.
REVOKE ALL ON FUNCTION "panel_change_notify"() FROM PUBLIC;
