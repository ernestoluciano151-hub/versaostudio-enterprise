-- Migração 031 (ADR-048 §3.5 e §5, Etapa 3): o sinal da Área do Cliente. Cada escrita confirmada nas mensagens ou nos
-- pedidos de uma empresa avisa a aplicação (NOTIFY "client_conversation_change", com «organizationId:clientId» e
-- mais nada). A aplicação ouve na mesma ligação do sinal dos painéis (migração 016) e guarda um contador por empresa.
-- O sinal da organização ("panel_change") não serve à Área do Cliente: todas as empresas clientes estão na mesma
-- organização, e uma saberia que outra escreveu.
-- Só acrescenta: 1 função e 2 triggers. Não escreve em nenhum dado. Rollback: docs/migrations/031-sinal-do-cliente.md.

-- O NOTIFY só sai no COMMIT (num ROLLBACK não sai nada), e o Postgres junta os avisos iguais da mesma transacção.
-- Ler uma conversa (readAt) também avisa: é assim que o outro lado vê o «Visto» sem recarregar.
CREATE FUNCTION "client_conversation_notify"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM pg_notify('client_conversation_change', OLD."organizationId" || ':' || OLD."clientId");
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM pg_notify('client_conversation_change', NEW."organizationId" || ':' || NEW."clientId");
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "ClientProjectMessage_client_change" AFTER INSERT OR UPDATE OR DELETE ON "ClientProjectMessage"
  FOR EACH ROW EXECUTE FUNCTION "client_conversation_notify"();
CREATE TRIGGER "ClientServiceRequest_client_change" AFTER INSERT OR UPDATE OR DELETE ON "ClientServiceRequest"
  FOR EACH ROW EXECUTE FUNCTION "client_conversation_notify"();

-- A função não é da aplicação (os triggers chamam-na); deploy/postgres/app-privileges.sql repete.
REVOKE ALL ON FUNCTION "client_conversation_notify"() FROM PUBLIC;
