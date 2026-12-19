#!/usr/bin/env bash
# Verificação da infraestrutura no servidor (Gate 4). Corre como «deploy»:
#
#   deploy/checks/verify.sh                 # só leitura
#   deploy/checks/verify.sh --com-reinicio  # + mata o processo da app para provar o restart automático
#
# Escreve apenas numa transacção revertida (prova de que o papel da app não cria tabelas).
set -uo pipefail
cd /opt/versaostudio/app
export APP_TAG="$(cat /opt/versaostudio/shared/current_tag)"
C() { docker compose --env-file /opt/versaostudio/shared/compose.env "$@"; }
pass=0; fail=0
ok() { if [ "$2" = "$3" ]; then printf 'PASS  %-58s %s\n' "$1" "$2"; pass=$((pass+1)); else printf 'FAIL  %-58s got=[%s] want=[%s]\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
PG() { docker exec versaostudio-postgres-1 psql -U versaostudio_owner -d versaostudio -Atc "$1" </dev/null; }
SECRETS_DIR=/etc/versao-studio/secrets
# root:70 440 (grupo do postgres na imagem): só por sudo. Fica numa variável, nunca é impresso.
APPPW="$(sudo cat "$SECRETS_DIR/pg_app_password")"
PGAPP() { docker exec -e PGPASSWORD="$APPPW" versaostudio-postgres-1 psql -h 127.0.0.1 -U versaostudio_app -d versaostudio -Atc "$1" </dev/null 2>&1; }
RD() { docker exec versaostudio-redis-1 redis-cli "$@" </dev/null; }

echo "== Docker Compose"
CFG="$(C config --format json 2>/dev/null)"
j() { printf '%s' "$CFG" | python3 -c "import json,sys; c=json.load(sys.stdin); print($1)"; }
ok "serviços com portas publicadas"         "$(j '",".join(sorted(n for n,s in c["services"].items() if s.get("ports")))')" "nginx"
ok "portas do nginx"                          "$(j '",".join(sorted(str(p["published"]) for p in c["services"]["nginx"]["ports"]))')" "443,80"
ok "rede internal com internal:true"          "$(j 'c["networks"]["internal"].get("internal")')" "True"
ok "postgres só na rede internal"             "$(j '",".join(sorted(c["services"]["postgres"]["networks"]))')" "internal"
ok "redis só na rede internal"                "$(j '",".join(sorted(c["services"]["redis"]["networks"]))')" "internal"
ok "nginx só na rede edge"                    "$(j '",".join(sorted(c["services"]["nginx"]["networks"]))')" "edge"
ok "restart policy (serviços permanentes)"    "$(j '",".join(sorted(set(s.get("restart","-") for n,s in c["services"].items() if n!="migrate")))')" "unless-stopped"
ok "healthcheck em postgres, redis, app"      "$(for s in postgres redis app; do docker inspect -f '{{if .Config.Healthcheck}}y{{else}}n{{end}}' versaostudio-$s-1; done | tr -d '\n')" "yyy"
for s in app postgres redis clamav file-scanner; do ok "contentor $s" "$(docker inspect -f '{{.State.Health.Status}}' versaostudio-$s-1)" "healthy"; done
ok "contentor nginx a correr"                 "$(docker inspect -f '{{.State.Status}}' versaostudio-nginx-1)" "running"
ok "volumes persistentes"                     "$(docker volume ls --format '{{.Name}}' | grep -E '^versaostudio_(pg_data|redis_data|certbot_conf|certbot_www|clamav_db|clamav_tmp)$' | wc -l | tr -d ' ')" "6"
ok "app: utilizador, só leitura, cap_drop"    "$(docker exec versaostudio-app-1 id -un)/$(docker inspect -f '{{.HostConfig.ReadonlyRootfs}}/{{.HostConfig.CapDrop}}' versaostudio-app-1)" "node/true/[ALL]"
ok "nginx não alcança postgres nem redis"     "$(for h in postgres redis; do docker exec versaostudio-nginx-1 getent hosts $h >/dev/null 2>&1 && echo s || echo n; done | tr -d '\n')" "nn"

echo "== PostgreSQL"
ok "versão"                                   "$(PG 'show server_version' | cut -d. -f1)" "16"
ok "extensões"                                "$(PG "select string_agg(extname, ',' order by extname) from pg_extension where extname<>'plpgsql'")" "btree_gist,pg_trgm,pgcrypto,unaccent,uuid-ossp"
ok "papel app: super/createdb/createrole"     "$(PG "select rolsuper||'/'||rolcreatedb||'/'||rolcreaterole from pg_roles where rolname='versaostudio_app'")" "false/false/false"
ok "papel app: login por TCP"                 "$(PGAPP 'select current_user')" "versaostudio_app"
ok "papel app: CREATE TABLE recusado"         "$(PGAPP 'begin; create table t(i int); rollback' | grep -c 'permission denied')" "1"
MIG_DIRS="$(find prisma/migrations -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
ok "migrações: todas aplicadas, nenhuma falhada"  "$(PG "select count(*) filter (where finished_at is not null and rolled_back_at is null) || '/' || count(*) filter (where finished_at is null or rolled_back_at is not null) from _prisma_migrations")" "$MIG_DIRS/0"
ok "reservas: constraint de exclusão"          "$(PG "select count(*) from pg_constraint where contype='x' and conname='BookingResource_no_overlap'")" "1"
for t in AuditLog AuthEvent ClientConversationEmail FileAccessLog LedgerEntry StorageReconciliation TeamActivity; do
  ok "papel app em $t: só SELECT e INSERT"     "$(PG "select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('versaostudio_app', '\"$t\"', p)")" "INSERT,SELECT"
done
# Armazenamento (ST-4): o consumo só muda pelo trigger; a política não se cria nem apaga pela app
ok "papel app em StorageUsage: só SELECT"      "$(PG "select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('versaostudio_app', '\"StorageUsage\"', p)")" "SELECT"
ok "papel app em StoragePolicy: SELECT, UPDATE" "$(PG "select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('versaostudio_app', '\"StoragePolicy\"', p)")" "SELECT,UPDATE"
ok "uma política de armazenamento por organização" "$(PG "select count(*) = (select count(*) from \"StoragePolicy\") from \"Organization\"")" "t"
# Fase 7 (biblioteca): a app nunca apaga linhas de ficheiros nem de categorias; cada organização tem
# as 11 categorias iniciais (D5); o trigger diferido mantém as versões no mesmo projecto.
ok "papel app em FileCategory: sem DELETE nem TRUNCATE" "$(PG "select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('versaostudio_app', '\"FileCategory\"', p)")" "INSERT,SELECT,UPDATE"
# Fase 8 (ADR-022): em FileObject o UPDATE passou a ser por coluna, sem as colunas da verificação.
ok "papel app em FileObject: sem DELETE nem TRUNCATE" "$(PG "select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('versaostudio_app', '\"FileObject\"', p)")" "INSERT,SELECT"
ok "11 categorias iniciais em cada organização" "$(PG "select count(*) from \"Organization\" o where (select count(*) from \"FileCategory\" c where c.\"organizationId\" = o.id and c.slug in ('4k','6k','8k','prores','raw','mp4','verticais','wav','podcasts','documentos','arquivo')) <> 11")" "0"
# ADR-033: o registo das autorizações de eliminação não se apaga; as eliminações com sessão passam pelos triggers.
ok "papel app em DeletionRequest: sem DELETE nem TRUNCATE" "$(PG "select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('versaostudio_app', '\"DeletionRequest\"', p)")" "INSERT,SELECT,UPDATE"
ok "eliminações: guardas activas (ADR-033)"    "$(PG "select string_agg(tgname, ',' order by tgname) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('DeletionRequest_guard','DeletionRequest_no_truncate','Lead_delete_guard','FileObject_delete_guard','Deliverable_delete_guard')")" "DeletionRequest_guard,DeletionRequest_no_truncate,Deliverable_delete_guard,FileObject_delete_guard,Lead_delete_guard"
# ADR-034: painéis da equipa. Nada se apaga pela app menos as próprias horas; as guardas decidem quem cria e quem decide.
for t in Task TeamReport Approval Expense TeamNotification; do
  ok "papel app em $t: sem DELETE nem TRUNCATE" "$(PG "select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('versaostudio_app', '\"$t\"', p)")" "INSERT,SELECT,UPDATE"
done
ok "papel app em TimeEntry: sem TRUNCATE"       "$(PG "select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('versaostudio_app', '\"TimeEntry\"', p)")" "DELETE,INSERT,SELECT,UPDATE"
ok "painéis: guardas activas (ADR-034)"        "$(PG "select string_agg(tgname, ',' order by tgname) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('Task_guard','TeamActivity_guard','TeamActivity_append_only_row','TeamActivity_append_only_truncate','TeamReport_guard','TeamReport_attachment_guard','Approval_guard','Expense_guard','TimeEntry_guard','TeamNotification_guard')")" "Approval_guard,Expense_guard,Task_guard,TeamActivity_append_only_row,TeamActivity_append_only_truncate,TeamActivity_guard,TeamNotification_guard,TeamReport_attachment_guard,TeamReport_guard,TimeEntry_guard"
# ADR-035 a ADR-038: produção, negócio, fluxo e actualização automática (migrações 013 a 016). Privilégios medidos
# depois do app-privileges.sql; as guardas decidem quem cria, quem decide e o que não muda.
PRIV() { PG "select string_agg(p, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('versaostudio_app', '\"$1\"', p)"; }
for t in Shoot EditJob ReviewComment EquipmentRequest Payable SalesTarget Activity; do
  ok "papel app em $t: sem DELETE nem TRUNCATE"  "$(PRIV "$t")" "INSERT,SELECT,UPDATE"
done
for t in EditVersion ProductionNote StaffSalary; do
  ok "papel app em $t: só SELECT e INSERT"       "$(PRIV "$t")" "INSERT,SELECT"
done
for t in ShootCrew ShootEquipment; do
  ok "papel app em $t: tira-se, não se muda"     "$(PRIV "$t")" "DELETE,INSERT,SELECT"
done
ok "papel app em ShootFile: sem TRUNCATE"        "$(PRIV ShootFile)" "DELETE,INSERT,SELECT,UPDATE"
ok "papel app em ProjectStageTransition: só lê"  "$(PRIV ProjectStageTransition)" "SELECT"
ok "produção, negócio e fluxo: guardas activas"  "$(PG "select count(*) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('Shoot_guard','ShootCrew_guard','ShootEquipment_guard','ShootFile_guard','EditJob_guard','EditJob_stage_flow','EditVersion_guard','ReviewComment_guard','EquipmentRequest_guard','ProductionNote_guard','ProductionNote_append_only_row','Payable_guard','SalesTarget_guard','Activity_guard','Lead_closed_guard','SocialMediaPost_guard','Project_guard','Project_stage_log','ProjectStageTransition_append_only_row','ProjectStageTransition_append_only_truncate')")" "20"
ok "salários: guardas activas (ADR-039)"         "$(PG "select string_agg(tgname, ',' order by tgname) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('StaffSalary_guard','StaffSalary_append_only_row','StaffSalary_append_only_truncate','Payable_salary_guard')")" "Payable_salary_guard,StaffSalary_append_only_row,StaffSalary_append_only_truncate,StaffSalary_guard"
ok "salários: um por membro e mês (ADR-039)"    "$(PG "select count(*) from pg_indexes where schemaname = 'public' and indexname = 'Payable_salary_once'")" "1"
# Migração 019: um convite de cliente em aberto por empresa e e-mail; depois de criado, só se aceita ou revoga.
ok "convites de clientes: guarda e um em aberto"  "$(PG "select (select count(*) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname = 'ClientInvitation_guard') + (select count(*) from pg_indexes where schemaname = 'public' and indexname = 'ClientInvitation_one_open')")" "2"
# Migração 025 (ADR-046): pedido de pagamento. O pedido não se apaga; as guardas decidem quem cria, o que não muda
# e que «pago» só existe com um pagamento confirmado; um pagamento em curso, um débito e um crédito por pedido.
ok "papel app em PaymentRequest: sem DELETE nem TRUNCATE" "$(PRIV PaymentRequest)" "INSERT,SELECT,UPDATE"
ok "pedidos de pagamento: guardas activas (ADR-046)" "$(PG "select string_agg(tgname, ',' order by tgname) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('PaymentRequest_guard','Payment_request_link','Payment_request_method')")" "PaymentRequest_guard,Payment_request_link,Payment_request_method"
ok "pedidos de pagamento: um em curso, um débito, um crédito (ADR-046)" "$(PG "select count(*) from pg_indexes where schemaname = 'public' and indexname in ('Payment_one_open_per_request','LedgerEntry_one_request_debit','LedgerEntry_one_request_credit')")" "3"
# Migração 026 (ADR-046): as consultas sem contexto de organização são só para a aplicação, e a guarda do estado
# do pagamento de um pedido está activa.
ok "pagamentos: consultas sem contexto fechadas ao público (ADR-046)" "$(PG "select count(*) from pg_proc p where p.proname in ('app_payment_watch','app_awaiting_payments','app_public_payment_request') and p.prosecdef and not has_function_privilege('public', p.oid, 'EXECUTE')")" "3"
# Migração 027 (ADR-046, etapa 9): a comissão fica fora do saldo do projecto, uma por pagamento; a fila dos
# comprovativos só se lê pela consulta da tarefa.
ok "pagamentos: comissão sem projecto e uma por pagamento (ADR-046)" "$(PG "select (select count(*) from pg_constraint where conname = 'LedgerEntry_fee_shape') + (select count(*) from pg_indexes where schemaname = 'public' and indexname = 'LedgerEntry_one_fee_per_payment')")" "2"
ok "pagamentos: fila dos comprovativos fechada ao público (ADR-046)" "$(PG "select count(*) from pg_proc p where p.proname = 'app_queued_emails' and p.prosecdef and not has_function_privilege('public', p.oid, 'EXECUTE')")" "1"
ok "pagamentos: guarda do estado do pagamento activa (ADR-046)" "$(PG "select count(*) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname = 'Payment_request_status'")" "1"
# Migração 029 (ADR-048, Etapa 1): mais dois avisos (mensagens e pedidos do cliente); só responde quem pode, em seu
# nome, e só muda o estado de um pedido quem o pode rever. As funções da regra são SECURITY DEFINER e fechadas ao público.
ok "atendimento: guardas activas (ADR-048)" "$(PG "select string_agg(tgname, ',' order by tgname) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('ClientProjectMessage_guard','ClientServiceRequest_review_guard')")" "ClientProjectMessage_guard,ClientServiceRequest_review_guard"
ok "atendimento: guarda dos e-mails de aviso activa (ADR-048)" "$(PG "select count(*) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname = 'ClientConversationEmail_guard'")" "1"
ok "atendimento: regra de quem responde fechada ao público (ADR-048)" "$(PG "select count(*) from pg_proc p where p.proname in ('conversation_account_manager','conversation_can_reply','service_request_can_review') and p.prosecdef and not has_function_privilege('public', p.oid, 'EXECUTE')")" "3"
# Migração 031 (ADR-048, Etapa 3): o sinal da Área do Cliente. Mensagens e pedidos avisam a empresa (só os
# identificadores); a função é fechada ao público (a lista das funções que a app executa, abaixo, confirma o resto).
ok "Área do Cliente: 2 avisos por empresa (ADR-048)" "$(PG "select string_agg(t.tgname, ',' order by t.tgname) from pg_trigger t join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and t.tgenabled = 'O' and p.proname = 'client_conversation_notify' and not has_function_privilege('public', p.oid, 'EXECUTE')")" "ClientProjectMessage_client_change,ClientServiceRequest_client_change"
ok "actualização automática: 36 avisos (ADR-038)" "$(PG "select count(*) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname like '%\_panel\_change'")" "36"
ok "AuditLog sem aviso (evita ciclos, ADR-038)"  "$(PG "select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'AuditLog' and t.tgname like '%panel_change'")" "0"
ok "papel app sem acesso a _prisma_migrations" "$(PG "select has_table_privilege('versaostudio_app', '_prisma_migrations', 'SELECT') or has_table_privilege('versaostudio_app', '_prisma_migrations', 'UPDATE')")" "f"
# Row-Level Security e regras da ADR-013
ok "papel app sem BYPASSRLS"                   "$(PG "select rolbypassrls from pg_roles where rolname='versaostudio_app'")" "f"
ok "só o dono do esquema contorna a RLS"       "$(PG "select string_agg(rolname, ',' order by rolname) from pg_roles where (rolsuper or rolbypassrls) and rolname like 'versaostudio%'")" "versaostudio_owner"
ok "a app liga-se com o papel sem privilégios" "$(sed -n 's|^postgresql://\([^:@]*\)[:@].*|\1|p' "$SECRETS_DIR/database_url_app")" "versaostudio_app"
ok "RLS activa e forçada (tabelas com org)"    "$(PG "select count(*) filter (where c.relrowsecurity and c.relforcerowsecurity) || '/' || count(*) from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and exists (select 1 from information_schema.columns col where col.table_schema='public' and col.table_name=c.relname and col.column_name='organizationId')")" "87/87"
ok "políticas de isolamento"                   "$(PG "select count(*) from pg_policies where schemaname='public' and roles='{versaostudio_app}'")" "92"
ok "app sem contexto não vê organizações"      "$(PGAPP 'select count(*) from "Organization"')" "0"
ok "app executa só as 16 funções previstas"     "$(PG "select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace='public'::regnamespace and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e') and has_function_privilege('versaostudio_app', p.oid, 'EXECUTE')")" "app_awaiting_payments,app_client_portal_links,app_conversation_email_orgs,app_current_org,app_find_client_invitation,app_find_invitation,app_payment_watch,app_project_balance,app_public_payment_request,app_queued_emails,app_request_rescan,app_set_tenant,app_storage_organizations,app_storage_usage_drift,app_user_client_links,app_user_memberships"
# Fase 6 (ST-6.1): o saldo vem só do livro-razão. A app não escreve as colunas antigas do projecto,
# e nenhum movimento ligado a uma factura de projecto ficou sem projecto.
ok "app sem escrita em Project.balanceMinor/financialStatus" "$(PG "select string_agg(c || ':' || has_column_privilege('versaostudio_app', '\"Project\"', c, 'UPDATE')::text || has_column_privilege('versaostudio_app', '\"Project\"', c, 'INSERT')::text, ',' order by c) from unnest(array['balanceMinor','financialStatus']) c")" "balanceMinor:falsefalse,financialStatus:falsefalse"
ok "app ainda escreve as outras colunas do projecto" "$(PG "select has_column_privilege('versaostudio_app', '\"Project\"', 'name', 'UPDATE') and has_column_privilege('versaostudio_app', '\"Project\"', 'name', 'INSERT')")" "t"
ok "movimentos com factura de projecto e sem projecto" "$(PG "select count(*) from \"LedgerEntry\" le left join \"Refund\" r on r.id = le.\"refundId\" left join \"Payment\" p on p.id = coalesce(le.\"paymentId\", r.\"paymentId\") join \"Invoice\" i on i.id = coalesce(le.\"invoiceId\", p.\"invoiceId\") where i.\"projectId\" is not null and le.\"projectId\" is distinct from i.\"projectId\"")" "0"
# Rollback (ajuste à fase 8): o deploy guarda os scripts da base da última migração aplicada, e um
# rollback usa-os em vez dos do código anterior (deploy/lib/db-scripts.sh).
LAST_MIGRATION="$(PG "select max(migration_name) from _prisma_migrations where finished_at is not null and rolled_back_at is null")"
DBS=/opt/versaostudio/shared/db-scripts
ok "rollback: scripts da base guardados da última migração" "$(cat "$DBS/migration" 2>/dev/null || echo ausente)" "$LAST_MIGRATION"
ok "rollback: cópia igual aos scripts desta versão"   "$(cmp -s "$DBS/app-privileges.sql" deploy/postgres/app-privileges.sql && cmp -s "$DBS/scanner-login.sh" deploy/postgres/scanner-login.sh && echo sim || echo nao)" "sim"
ok "regras diferidas (OWNER, financeiras, versões)" "$(PG "select count(*) from pg_trigger where not tgisinternal and tgdeferrable and tginitdeferred")" "9"
ok "fuso horário da sessão"                   "$(PG 'show timezone')" "UTC"
ok "shared_buffers / max_connections"         "$(PG 'show shared_buffers')/$(PG 'show max_connections')" "1GB/60"
ok "ligações rejeitadas sem senha (scram)"    "$(docker exec versaostudio-postgres-1 sh -c 'tail -1 /var/lib/postgresql/data/pg_hba.conf' | awk '{print $NF}')" "scram-sha-256"

echo "== Redis"
ok "PING"                                     "$(RD ping)" "PONG"
ok "maxmemory-policy"                         "$(RD config get maxmemory-policy | tail -1)" "noeviction"
ok "appendonly"                               "$(RD config get appendonly | tail -1)" "yes"
ok "maxmemory"                                "$(RD config get maxmemory | tail -1)" "268435456"

echo "== Nginx e certificado"
ok "nginx -t"                                 "$(docker exec versaostudio-nginx-1 nginx -t 2>&1 | grep -c 'test is successful')" "1"
END="$(docker exec versaostudio-nginx-1 sh -c 'cat /etc/letsencrypt/live/versaodigitallda.com/fullchain.pem' | openssl x509 -noout -enddate | cut -d= -f2)"
DAYS=$(( ( $(date -d "$END" +%s) - $(date +%s) ) / 86400 ))
ok "certificado válido > 30 dias"             "$([ $DAYS -gt 30 ] && echo sim || echo nao) ($DAYS dias)" "sim ($DAYS dias)"
ok "sem marca de certificado provisório"      "$(docker exec versaostudio-nginx-1 sh -c 'test -f /etc/letsencrypt/live/versaodigitallda.com/.provisorio && echo sim || echo nao')" "nao"

echo "== Sistema"
ok "UFW activo, regras 22/80/443"             "$(sudo ufw status | awk '/ALLOW/ {print $1}' | sort -u | tr '\n' ' ')" "22/tcp 443/tcp 80/tcp "
ok "fail2ban sshd"                            "$(sudo fail2ban-client status sshd >/dev/null 2>&1 && echo activo)" "activo"
ok "sshd: root/password"                      "$(sudo sshd -T | awk '/^(permitrootlogin|passwordauthentication) /{print $2}' | tr '\n' '/')" "no/no/"
ok "docker no arranque"                       "$(systemctl is-enabled docker)" "enabled"
ok "cron: backup, nginx, reconciliação, limpeza dos uploads, monitor, pagamentos, conversas" "$(crontab -l | grep -v '^#' | grep -cE 'backup.sh|nginx -s reload|storage-reconcile.sh|storage-cleanup.sh|monitor.sh|payments-reconcile.sh|conversation-notify.sh')" "7"
ok "DEPLOY_BRANCH no servidor"                "$(grep ^DEPLOY_BRANCH= /opt/versaostudio/shared/compose.env | cut -d= -f2)" "rebuild/hetzner"
ok "permissões de shared/"                    "$(stat -c '%a %U' /opt/versaostudio/shared)" "700 deploy"

echo "== Segredos (/etc/versao-studio/secrets, docs/security/secrets-and-owner-bootstrap.md §4.1)"
# Só nomes, donos, modos e contagens; nenhum valor é impresso.
ok "pasta dos segredos: root 711"             "$(stat -c '%U:%G %a' "$SECRETS_DIR")" "root:root 711"
ok "ficheiros e modos"                        "$(sudo find "$SECRETS_DIR" -maxdepth 1 -type f ! -name '.*' -printf '%f=%u:%g:%m\n' | sort | tr '\n' ' ')" \
  "appypay_client_id=root:deploy:440 appypay_client_secret=root:deploy:440 appypay_reference_key=root:deploy:440 appypay_webhook_secret=root:deploy:440 backup_age_recipient=root:root:444 better_auth_secret=root:deploy:440 database_url_app=root:deploy:440 database_url_scanner=root:deploy:440 migration_database_url=root:deploy:440 pg_app_password=root:70:440 pg_owner_password=root:70:440 pg_scanner_password=root:deploy:440 r2_backup.env=root:deploy:440 r2_files_secret_access_key=root:deploy:440 r2_scanner_secret_access_key=root:deploy:440 resend_api_key=root:deploy:440 turnstile_secret_key=root:deploy:440 "
ok "sem cópias antigas em shared/"            "$(ls -d /opt/versaostudio/shared/secrets /opt/versaostudio/shared/migrate.env /opt/versaostudio/shared/app.env.pre-secrets /opt/versaostudio/shared/backup_age_recipient 2>/dev/null | wc -l | tr -d ' ')" "0"
ok "app.env sem segredos"                     "$(grep -cE '^(BETTER_AUTH_SECRETS?|AUTH_SECRET|DATABASE_URL|MIGRATION_DATABASE_URL|R2_FILES_SECRET_ACCESS_KEY|R2_SECRET_ACCESS_KEY|RESEND_API_KEY|TURNSTILE_SECRET_KEY|APPYPAY_[A-Z_]+|POSTGRES_PASSWORD)=' /opt/versaostudio/shared/app.env)" "0"
ok "BETTER_AUTH_SECRET com versão"            "$(sudo head -1 "$SECRETS_DIR/better_auth_secret" | grep -cE '^[0-9]+:[0-9a-f]{64}$')" "1"
mounts() { docker inspect -f '{{range .Mounts}}{{if eq .Type "bind"}}{{.Destination}} {{end}}{{end}}' "versaostudio-$1-1" | tr ' ' '\n' | sed -n 's|^/run/secrets/||p' | sort | tr '\n' ','; }
ok "app monta só os seus segredos"            "$(mounts app)" "appypay_client_id,appypay_client_secret,appypay_reference_key,appypay_webhook_secret,better_auth_secret,database_url_app,r2_files_secret_access_key,resend_api_key,turnstile_secret_key,"
# E-mail (ADR-020): a chave (ficheiro) e o remetente (app.env) vão juntos, ou a app não arranca.
EMAIL_KEY=$([ "$(sudo stat -c %s "$SECRETS_DIR/resend_api_key" 2>/dev/null || echo 0)" -gt 0 ] && echo 1 || echo 0)
EMAIL_FROM_SET=$(grep -cE '^EMAIL_FROM=.' /opt/versaostudio/shared/app.env || true)
# Turnstile (ADR-032 §2.3): o segredo (ficheiro) só serve com a chave do site no código; sem ela a app ignora-o.
TURNSTILE_SECRET=$([ "$(sudo stat -c %s "$SECRETS_DIR/turnstile_secret_key" 2>/dev/null || echo 0)" -gt 0 ] && echo 1 || echo 0)
TURNSTILE_SITE=$(grep -cE '^export const TURNSTILE_SITE_KEY: string \| null = "0x[A-Za-z0-9_-]{16,64}";' src/domain/content/turnstile.ts || true)
ok "turnstile: segredo só com a chave do site ($([ "$TURNSTILE_SECRET" = 1 ] && echo ligado || echo desligado))" "$([ "$TURNSTILE_SECRET" = 0 ] || [ "$TURNSTILE_SITE" = 1 ] && echo sim || echo nao)" "sim"
# Pagamentos (ADR-046 §3): os quatro valores da AppyPay (ficheiros) e PAYMENTS_GATEWAY=appypay (app.env) vão
# juntos, ou a app não arranca. Em produção nunca o gateway falso nem o ambiente de testes.
APPYPAY_SET=0
for f in appypay_client_id appypay_client_secret appypay_reference_key appypay_webhook_secret; do
  [ "$(sudo stat -c %s "$SECRETS_DIR/$f" 2>/dev/null || echo 0)" -gt 0 ] && APPYPAY_SET=$((APPYPAY_SET+1))
done
PAYMENTS_LINE="$(sed -n 's/^PAYMENTS_GATEWAY=//p' /opt/versaostudio/shared/app.env | head -1)"
ok "pagamentos: valores e gateway juntos ($([ "$APPYPAY_SET" = 4 ] && echo ligados || echo desligados))" "$APPYPAY_SET:$PAYMENTS_LINE" "$([ "$APPYPAY_SET" = 0 ] && echo '0:' || echo '4:appypay')"
# A tarefa de reconciliação recebe só a base e os três valores com que consulta a AppyPay: não atende avisos.
PAYTOOLS="$(C --profile tools config --format json 2>/dev/null | python3 -c 'import json,sys; s=json.load(sys.stdin)["services"]["payments-tools"]; print(",".join(sorted(x["source"] for x in s.get("secrets",[]))))')"
ok "payments-tools: só a base, os valores da consulta e a chave do e-mail" "$PAYTOOLS" "appypay_client_id,appypay_client_secret,appypay_reference_key,database_url_app,resend_api_key"
CONVTOOLS="$(C --profile tools config --format json 2>/dev/null | python3 -c 'import json,sys; s=json.load(sys.stdin)["services"]["conversation-tools"]; print(",".join(sorted(x["source"] for x in s.get("secrets",[]))))')"
ok "conversation-tools: só a base e a chave do e-mail (ADR-048)" "$CONVTOOLS" "database_url_app,resend_api_key"
CONVRUN="$(date -d "$(cat /opt/versaostudio/shared/last_conversation_notify 2>/dev/null || echo 1970-01-01T00:00:00Z)" +%s)"
ok "avisos das conversas correram há menos de 15 min (ADR-048)" "$([ $(( ($(date +%s) - CONVRUN) / 60 )) -lt 15 ] && echo sim || echo nao)" "sim"
# O aviso do gateway recusa quem não traz o cabeçalho secreto, com os pagamentos ligados ou desligados. O pedido
# vai sem cabeçalho nenhum: a verificação não conhece o valor nem precisa dele.
ok "aviso do gateway sem o cabeçalho secreto → 401" "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' "https://$(sed -n 's/^APP_DOMAIN=//p' /opt/versaostudio/shared/compose.env | head -1)/api/payments/appypay/webhook")" "401"
# Página de pagamento: um código que não existe dá 404, com os pagamentos ligados ou desligados (ADR-046 §9).
ok "/pagar com código desconhecido → 404"     "$(curl -s -o /dev/null -w '%{http_code}' "https://$(sed -n 's/^APP_DOMAIN=//p' /opt/versaostudio/shared/compose.env | head -1)/pagar/codigo-que-nao-existe-0000")" "404"
ok "estado de código desconhecido → 404"      "$(curl -s -o /dev/null -w '%{http_code}' "https://$(sed -n 's/^APP_DOMAIN=//p' /opt/versaostudio/shared/compose.env | head -1)/api/pagar/codigo-que-nao-existe-0000/estado")" "404"
# O controlo do gateway falso (só para os testes no browser) não existe em produção.
ok "controlo do gateway falso fechado → 404"  "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"reference":"900000000"}' "https://$(sed -n 's/^APP_DOMAIN=//p' /opt/versaostudio/shared/compose.env | head -1)/api/dev/gateway-falso/pagar")" "404"
if [ "$APPYPAY_SET:$PAYMENTS_LINE" = "4:appypay" ]; then
  PAYREC="$(date -d "$(cat /opt/versaostudio/shared/last_payments_reconcile 2>/dev/null || echo 1970-01-01T00:00:00Z)" +%s)"
  ok "pagamentos por confirmar verificados há menos de 15 min" "$([ $(( ($(date +%s) - PAYREC) / 60 )) -lt 15 ] && echo sim || echo nao)" "sim"
fi
ok "e-mail: chave e remetente juntos ($([ "$EMAIL_KEY" = 1 ] && echo configurado || echo desligado))" "$([ "$EMAIL_KEY" = "$EMAIL_FROM_SET" ] && echo sim || echo nao)" "sim"
ok "postgres monta só os seus segredos"       "$(mounts postgres)" "pg_app_password,pg_owner_password,"
ok "redis, nginx e clamav sem segredos"       "$(mounts redis)$(mounts nginx)$(mounts clamav)" ""
ok "file-scanner monta só os seus segredos"   "$(mounts file-scanner)" "database_url_scanner,r2_scanner_secret_access_key,"
# A origem conta: o Compose não recria um contentor quando só muda a origem de um secret, e um
# contentor que ainda monte uma cópia antiga deixa de arrancar quando ela for apagada.
ok "segredos montados de $SECRETS_DIR"         "$(for c in app postgres file-scanner; do docker inspect -f '{{range .Mounts}}{{if eq .Type "bind"}}{{.Source}}|{{.Destination}}{{println}}{{end}}{{end}}' "versaostudio-$c-1"; done | grep '|/run/secrets/' | grep -vc "^$SECRETS_DIR/")" "0"
# Nenhum valor de segredo no ambiente dos contentores (docker inspect mostra-o a quem tem acesso ao
# Docker). Compara em memória: cada linha de cada ficheiro, e a parte depois de «<versão>:».
LEAKS=0
for c in app postgres redis nginx clamav file-scanner; do
  ENVS="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "versaostudio-$c-1")"
  for f in better_auth_secret database_url_app database_url_scanner migration_database_url pg_app_password pg_owner_password pg_scanner_password r2_files_secret_access_key r2_scanner_secret_access_key resend_api_key turnstile_secret_key appypay_client_id appypay_client_secret appypay_reference_key appypay_webhook_secret; do
    while IFS= read -r line; do
      for v in "$line" "${line#[0-9]*:}"; do
        [ ${#v} -ge 16 ] && case "$ENVS" in *"$v"*) LEAKS=$((LEAKS+1));; esac
      done
    done < <(sudo cat "$SECRETS_DIR/$f")
  done
done
ok "nenhum segredo no ambiente dos contentores" "$LEAKS" "0"
ok "app lê os segredos por ficheiro (_FILE)"  "$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' versaostudio-app-1 | grep -cE '^(BETTER_AUTH_SECRET|DATABASE_URL|R2_FILES_SECRET_ACCESS_KEY)_FILE=/run/secrets/')" "3"
ok "nginx: os 5 servers registam sem query"   "$(docker exec versaostudio-nginx-1 nginx -T 2>/dev/null | grep -cE '^\s*access_log\s+\S+\s+noquery;')" "5"

echo "== Capacidade (CPX32, docs/operations/capacity.md)"
MON=/opt/versaostudio/monitoring
DISK="$(df --output=pcent / | tail -1 | tr -dc 0-9)"
MEMAV="$(awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} END{print int(a*100/t)}' /proc/meminfo)"
ok "disco abaixo de 80 %"                     "$([ "$DISK" -lt 80 ] && echo sim || echo nao) (${DISK}%)" "sim (${DISK}%)"
ok "RAM disponível pelo menos 15 %"           "$([ "$MEMAV" -ge 15 ] && echo sim || echo nao) (${MEMAV}%)" "sim (${MEMAV}%)"
ok "monitorização correu há menos de 10 min"  "$([ -f $MON/last_run ] && [ $(( $(date +%s) - $(cat $MON/last_run) )) -lt 600 ] && echo sim || echo nao)" "sim"
ok "sem alertas CRITICO nas últimas 24 h"     "$(awk -v d="$(date -u -d '-24 hours' +%FT%TZ)" '$1>=d && /CRITICO/' $MON/alerts.log 2>/dev/null | wc -l | tr -d ' ')" "0"
ok "journald com tecto"                       "$(grep -h '^SystemMaxUse=' /etc/systemd/journald.conf.d/versaostudio.conf 2>/dev/null)" "SystemMaxUse=1G"
ok "logrotate dos logs próprios"              "$(test -f /etc/logrotate.d/versaostudio && echo instalado)" "instalado"
ok "logs dos contentores com rotação"         "$(python3 -c "import json;c=json.load(open('/etc/docker/daemon.json'));o=c.get('log-opts',{});print(c.get('log-driver'),o.get('max-size'),o.get('max-file'))")" "json-file 10m 5"
# A app escreve no journald (docker-compose.yml): os logs sobrevivem à recriação do contentor no deploy.
ok "logs da app no journald (sobrevivem ao deploy)"  "$(docker inspect -f '{{.HostConfig.LogConfig.Type}} {{index .HostConfig.LogConfig.Config "tag"}}' versaostudio-app-1)" "journald versaostudio-app"
ok "journal com linhas da app"                 "$(sudo -n journalctl CONTAINER_TAG=versaostudio-app -n 1 -q --no-pager </dev/null 2>/dev/null | grep -c . | awk '{print ($1>0?"sim":"nao")}')" "sim"
# Só a cache própria («Reclaimable» no docker system df): a partilhada com as imagens guardadas são as camadas
# dessas imagens, já contadas e limitadas a 5 por repositório. Contá-la aqui fazia falhar sem cache a mais (P-25).
ok "cache de build própria até 5 GB"          "$(. deploy/lib/build-cache.sh && docker system df --format '{{.Type}}|{{.Reclaimable}}' | build_cache_within_5gb)" "sim"

echo "== Cópia fora do servidor (Cloudflare R2)"
LAST="$(cat /opt/versaostudio/shared/last_offsite_backup 2>/dev/null || echo 1970-01-01T00:00:00Z)"
AGE_H=$(( ( $(date +%s) - $(date -d "$LAST" +%s) ) / 3600 ))
ok "última cópia no R2 há menos de 26 h"      "$([ "$AGE_H" -lt 26 ] && echo sim || echo nao) ($LAST)" "sim ($LAST)"
DAILY="$(find /opt/versaostudio/backups -name 'versaostudio-*-daily.dump' -printf '%T@\n' 2>/dev/null | sort -n | tail -1)"
ok "a cópia diária mais recente chegou ao R2"  "$([ -z "$DAILY" ] || [ "${DAILY%.*}" -le "$(date -d "$LAST" +%s)" ] && echo sim || echo nao)" "sim"
ok "rclone do apt ausente (incompatível)"     "$(command -v rclone >/dev/null && echo presente || echo ausente)" "ausente"

echo "== Armazenamento de ficheiros (R2_FILES_*, ADR-016)"
# Compara valores sem os imprimir: só «sim/nao» e contagens chegam ao relatório.
envv() { sed -n "s|^$1=||p" "$2" 2>/dev/null | head -1; }
APPENV=/opt/versaostudio/shared/app.env; BKENV="$SECRETS_DIR/r2_backup.env"
# Três em app.env e a chave secreta no ficheiro: contam 4 quando o ficheiro não está vazio.
NFILES=$(( $(grep -cE '^R2_FILES_(ENDPOINT|BUCKET|ACCESS_KEY_ID)=.' "$APPENV") + $([ -s "$SECRETS_DIR/r2_files_secret_access_key" ] && echo 1 || echo 0) ))
ok "app.env: 600 deploy"                      "$(stat -c '%a %U' "$APPENV")" "600 deploy"
ok "R2_FILES_*: todas ou nenhuma"             "$([ "$NFILES" = 0 ] || [ "$NFILES" = 4 ] && echo sim || echo "nao ($NFILES de 4)")" "sim"
if [ "$NFILES" = 4 ]; then
  ok "bucket dos ficheiros ≠ bucket das cópias" "$([ "$(envv R2_FILES_BUCKET "$APPENV")" != "$(envv R2_BUCKET "$BKENV")" ] && echo sim || echo nao)" "sim"
  ok "chave dos ficheiros ≠ chave das cópias"   "$([ "$(envv R2_FILES_ACCESS_KEY_ID "$APPENV")" != "$(envv R2_ACCESS_KEY_ID "$BKENV")" ] && echo sim || echo nao)" "sim"
  ok "endpoint dos ficheiros em https"          "$(envv R2_FILES_ENDPOINT "$APPENV" | grep -c '^https://')" "1"
  # Fase 4 (ST-4.4): reconciliação diária e ocupação da conta
  TOOLS="$(C --profile tools config --format json 2>/dev/null | python3 -c 'import json,sys; s=json.load(sys.stdin)["services"]["storage-tools"]; print(",".join(sorted(x["source"] for x in s.get("secrets",[]))))')"
  ok "storage-tools: só a base e o token dos ficheiros" "$TOOLS" "database_url_app,r2_files_secret_access_key"
  REC="$(date -d "$(cat /opt/versaostudio/shared/last_storage_reconcile 2>/dev/null || echo 1970-01-01T00:00:00Z)" +%s)"
  ok "reconciliação do armazenamento < 26 h"    "$([ $(( ($(date +%s) - REC) / 3600 )) -lt 26 ] && echo sim || echo nao)" "sim"
  ok "última reconciliação sem divergências"    "$(PG "select coalesce(sum(\"orphanObjects\" + \"missingObjects\" + \"sizeMismatches\" + \"staleUploads\" + \"counterDrift\"), 0) from (select distinct on (\"organizationId\") * from \"StorageReconciliation\" order by \"organizationId\", \"startedAt\" desc) r")" "0"
  # Fase 7 (D1): a limpeza horária conclui as eliminações definitivas; nada fica a vencer há horas.
  CLN="$(date -d "$(cat /opt/versaostudio/shared/last_storage_cleanup 2>/dev/null || echo 1970-01-01T00:00:00Z)" +%s)"
  ok "limpeza do armazenamento < 2 h"           "$([ $(( ($(date +%s) - CLN) / 3600 )) -lt 2 ] && echo sim || echo nao)" "sim"
  ok "eliminações definitivas em atraso (> 2 h)" "$(PG "select count(*) from \"FileObject\" where \"purgedAt\" is null and \"deletedAt\" is not null and (\"purgeRequestedAt\" < now() - interval '2 hours' or \"purgeAt\" < now() - interval '2 hours')")" "0"
  ok "contadores de consumo = soma dos ficheiros" "$(PG "select count(*) from \"StorageUsage\" u full join (select s.scope, s.id, sum(case when f.status = 'COMPLETED' then f.\"sizeBytes\" else 0 end) used, sum(case when f.status in ('PENDING','UPLOADING') then f.\"sizeBytes\" else 0 end) res from \"FileObject\" f cross join lateral (values ('PROJECT'::\"StorageScope\", f.\"projectId\"), ('CLIENT', f.\"clientId\"), ('ORGANIZATION', f.\"organizationId\")) s(scope, id) where f.\"purgedAt\" is null and f.status in ('PENDING','UPLOADING','COMPLETED') group by 1, 2) e on e.scope = u.scope and e.id = u.\"scopeId\" where coalesce(u.\"usedBytes\", 0) <> coalesce(e.used, 0) or coalesce(u.\"reservedBytes\", 0) <> coalesce(e.res, 0)")" "0"
  ok "tamanho do bucket das cópias medido"      "$(grep -cE '^[0-9]+$' /opt/versaostudio/shared/r2_backups_bytes 2>/dev/null || echo 0)" "1"
  # Fase 5: as rotas de upload estão na imagem (um 404 aqui foi o .gitignore a escondê-las) e recusam
  # pelo Nginx o que devem: outra origem antes de tudo, e a mesma origem sem sessão.
  SITE="https://$(envv APP_DOMAIN /opt/versaostudio/shared/compose.env)"
  ok "uploads: pedido de outra origem → 403"     "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H 'origin: https://exemplo.invalid' -H 'sec-fetch-site: cross-site' -d '{}' "$SITE/api/files/uploads")" "403"
  ok "uploads: mesma origem sem sessão → 401"    "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H "origin: $SITE" -H 'sec-fetch-site: same-origin' -d '{"projectId":"verificacao00","fileName":"a.png","sizeBytes":"1","mimeType":"image/png"}' "$SITE/api/files/uploads")" "401"
  # Fase 6 (ST-6.2): a rota de download existe e recusa quem não tem sessão; a CSP do Nginx deixa o
  # browser falar com o R2 dos ficheiros (envios por URL assinado) e com mais nenhuma origem externa.
  ok "biblioteca: sem sessão → página de entrada" "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$SITE/admin/ficheiros" | sed "s|$SITE||")" "307 /admin/entrar"
  ok "autorizações: sem sessão → página de entrada" "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$SITE/admin/autorizacoes" | sed "s|$SITE||")" "307 /admin/entrar"
  ok "download: sem sessão → 401"               "$(curl -s -o /dev/null -w '%{http_code}' -H 'sec-fetch-site: none' "$SITE/api/files/verificacao00/download")" "401"
  ok "download: navegação de outra origem → 403" "$(curl -s -o /dev/null -w '%{http_code}' -H 'sec-fetch-site: cross-site' "$SITE/api/files/verificacao00/download")" "403"
  R2O="$(envv R2_FILES_ENDPOINT "$APPENV" | sed -E 's|^(https://[^/]+).*|\1|')"
  # A CSP do backoffice (ADR-031 §2.3: a do site público tem também a Cloudflare, verificada na secção do site).
  CSP="$(curl -sI "$SITE/admin/entrar" | tr -d '\r' | sed -n 's/^content-security-policy: //Ip')"
  ok "CSP: connect-src = 'self' + R2 dos ficheiros" "$(printf '%s' "$CSP" | tr ';' '\n' | sed -n "s/^ *connect-src //p" | sed "s|$R2O|R2|")" "'self' R2"
  ok "CSP: frame-ancestors/object-src 'none'"   "$(printf '%s' "$CSP" | tr ';' '\n' | grep -cE "^ *(frame-ancestors|object-src) 'none' *$")" "2"
  ok "CSP também nas respostas de erro"         "$(curl -s -D - -o /dev/null "$SITE/api/files/verificacao00/download" | grep -ci '^content-security-policy:')" "1"
elif [ "$NFILES" = 0 ]; then
  echo "INFO  R2_FILES_* ainda não configuradas (P-3): a app arranca sem armazenamento de ficheiros"
fi

echo "== Antivírus e verificação dos ficheiros (fase 8, ADR-022)"
# O clamd responde, detecta o EICAR (enviado só ao clamd) e tem assinaturas com menos de 3 dias.
CLAMD="$(C exec -T file-scanner node dist/ops/clamd-check.mjs </dev/null 2>&1)"; CLAMD_RC=$?
ok "clamd: PING, EICAR detectado, assinaturas < 3 dias" "$CLAMD_RC" "0"
printf '      %s\n' "$CLAMD"
# O clamd em funcionamento com a configuração do clone (falha de 20/11: o bind mount de ficheiro deixou o
# contentor com o clamd.conf de antes do ADR-023). Primeiro o que o contentor lê; depois o efeito: um
# arquivo com mais conteúdo que o MaxFileSize dá o alerta de tamanho (não analisado), nunca «OK».
CLAMCFG="$(. deploy/lib/clamav-config.sh && { clamav_config_stale "$PWD" versaostudio-clamav-1 || echo em-dia; })"
ok "ClamAV com a configuração do clone (clamd.conf, freshclam.conf)" "$CLAMCFG" "em-dia"
LIMITS="$(C exec -T file-scanner node dist/ops/clamd-check.mjs --limits </dev/null 2>&1)"; LIMITS_RC=$?
ok "clamd em uso: arquivo acima do limite → não analisado" "$LIMITS_RC" "0"
printf '      %s\n' "$LIMITS"
ok "papel do verificador: login, sem super/createdb/createrole/bypassrls" "$(PG "select rolcanlogin||'/'||rolsuper||'/'||rolcreatedb||'/'||rolcreaterole||'/'||rolbypassrls from pg_roles where rolname='versaostudio_scanner'")" "true/false/false/false/false"
ok "papel do verificador: nenhum privilégio em tabelas" "$(PG "select count(*) from pg_class c, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where c.relnamespace='public'::regnamespace and c.relkind in ('r','v','m') and has_table_privilege('versaostudio_scanner', c.oid, p)")" "0"
ok "papel do verificador: só as 3 funções"   "$(PG "select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace='public'::regnamespace and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e') and has_function_privilege('versaostudio_scanner', p.oid, 'EXECUTE')")" "scanner_claim,scanner_fail,scanner_record"
# Token do R2 do verificador (ajuste à fase 8): o dele, não o da aplicação, e só de leitura (lista o
# bucket; escrever e apagar uma chave de prova fora de org/ são recusados). Compara em memória.
ok "verificador: token do R2 próprio (≠ da aplicação)" "$(grep -qE '^R2_SCANNER_ACCESS_KEY_ID=[0-9a-f]{32}$' /opt/versaostudio/shared/compose.env && [ "$(sed -n 's/^R2_SCANNER_ACCESS_KEY_ID=//p' /opt/versaostudio/shared/compose.env)" != "$(sed -n 's/^R2_FILES_ACCESS_KEY_ID=//p' /opt/versaostudio/shared/app.env)" ] && ! sudo cmp -s "$SECRETS_DIR/r2_scanner_secret_access_key" "$SECRETS_DIR/r2_files_secret_access_key" && echo sim || echo nao)" "sim"
TOKEN="$(C exec -T file-scanner node dist/ops/r2-token-check.mjs </dev/null 2>&1)"; TOKEN_RC=$?
ok "verificador: token do R2 só de leitura"   "$TOKEN_RC" "0"
printf '      %s\n' "$TOKEN"
ok "o verificador liga-se com o papel dele"  "$(sed -n 's|^postgresql://\([^:@]*\)[:@].*|\1|p' "$SECRETS_DIR/database_url_scanner")" "versaostudio_scanner"
ok "app sem escrita nas colunas da verificação" "$(PG "select count(*) from unnest(array['scanStatus','scanAttempts','scanStartedAt','scannedAt','scanResult','sha256VerifiedAt']) c where has_column_privilege('versaostudio_app', '\"FileObject\"', c, 'UPDATE')")" "0"
# ADR-024: quem enviou decide-o a base no envio (a app não o escreve) e a guarda da origem e da
# libertação pelo OWNER está activa.
ok "app sem escrita em «enviado por cliente»"   "$(PG "select has_column_privilege('versaostudio_app', '\"FileObject\"', 'uploadedByClient', 'UPDATE')")" "f"
ok "guarda da origem e da libertação activa"    "$(PG "select count(*) from pg_trigger where tgrelid = '\"FileObject\"'::regclass and tgname = 'FileObject_origin_guard' and tgenabled = 'O'")" "1"
# ADR-025: a confirmação da partilha de um «não analisado» da equipa com o cliente.
ok "guarda da partilha com o cliente activa"     "$(PG "select count(*) from pg_trigger where tgrelid = '\"FileObject\"'::regclass and tgname = 'FileObject_share_guard' and tgenabled = 'O'")" "1"
ok "app escreve as outras colunas de FileObject" "$(PG "select has_column_privilege('versaostudio_app', '\"FileObject\"', 'fileName', 'UPDATE') and has_column_privilege('versaostudio_app', '\"FileObject\"', 'deletedAt', 'UPDATE')")" "t"
ok "ficheiros por verificar há mais de 1 h"   "$(PG "select count(*) from \"FileObject\" where status = 'COMPLETED' and \"scanStatus\" = 'PENDING' and \"deletedAt\" is null and \"completedAt\" < now() - interval '1 hour'")" "0"
ok "ficheiros em ERROR (repetir pela biblioteca)" "$(PG "select count(*) from \"FileObject\" where \"scanStatus\" = 'ERROR' and \"deletedAt\" is null")" "0"
# ST-8.2: nenhum URL assinado nos registos das últimas 24 h (app, verificador, Nginx, ClamAV) nem
# nos das tarefas do armazenamento (storage-tools) e dos alertas.
SIGNED="$( { sudo -n journalctl CONTAINER_TAG=versaostudio-app CONTAINER_TAG=versaostudio-file-scanner --since '-24 hours' -q --no-pager -o cat </dev/null 2>/dev/null
             for c in nginx clamav; do docker logs --since 24h "versaostudio-$c-1" 2>&1; done
             find /opt/versaostudio/monitoring -maxdepth 1 -name '*.log' -mtime -1 -exec cat {} + 2>/dev/null; } | grep -ciE 'X-Amz-(Signature|Credential|Security-Token)')"
ok "URLs assinados nos registos (24 h)"       "$SIGNED" "0"

echo "== Protecção da VPS (ST-8.4): nenhum ficheiro pesado no servidor"
# Os ficheiros vão do browser para o R2 e do R2 para o clamd em fluxo. Os contentores da app e do
# verificador são só de leitura (camada gravável vazia); os temporários do clamd apagam-se a cada
# análise (só têm alguma coisa durante uma); as assinaturas ocupam ~0,2 GB.
# A camada tem sempre os pontos de montagem dos segredos, que o Docker cria (ficheiros vazios em
# /run/secrets, ~12 kB): conta-se o resto do «docker diff», que tem de ser nada.
WRITABLE_IGNORE='^(C /run|A /run/secrets|A /run/secrets/[a-z0-9_]+)$'
writable() {
  local d
  d="$(docker diff "versaostudio-$1-1" 2>/dev/null)" || { echo "sem contentor"; return; }
  [ -n "$d" ] || { echo 0; return; }
  printf '%s\n' "$d" | grep -c -v -E "$WRITABLE_IGNORE" || true
}
ok "app e verificador: só de leitura"            "$(docker inspect -f '{{.HostConfig.ReadonlyRootfs}}' versaostudio-app-1 versaostudio-file-scanner-1 | tr '\n' ' ')" "true true "
ok "app e verificador: camada gravável vazia" "$(writable app)/$(writable file-scanner)" "0/0"
vol() { sudo du -sb "/var/lib/docker/volumes/versaostudio_$1/_data" 2>/dev/null | cut -f1; }
CLAMDB="$(vol clamav_db)"; CLAMTMP="$(vol clamav_tmp)"
ok "assinaturas do ClamAV abaixo de 1 GB"     "$([ "${CLAMDB:-0}" -lt 1000000000 ] && echo sim || echo nao) ($(( ${CLAMDB:-0} / 1000000 )) MB)" "sim ($(( ${CLAMDB:-0} / 1000000 )) MB)"
SCANNING="$(PG "select count(*) from \"FileObject\" where \"scanStatus\" = 'PENDING' and \"scanStartedAt\" > now() - interval '2 hours'")"
ok "temporários do clamd vazios (ou uma análise a decorrer)" "$([ "${CLAMTMP:-0}" -lt 4096 ] || [ "$SCANNING" != 0 ] && echo sim || echo nao)" "sim"
ok "/tmp da app sem ficheiros grandes (> 10 MB)" "$(docker exec versaostudio-app-1 find /tmp -type f -size +10M 2>/dev/null | wc -l | tr -d ' ')" "0"

echo "== Site público (SP-1, ADR-029)"
# Os endereços do site antigo, em todas as variantes (http/https, com e sem www), num só 301 para a página
# nova. A lista é a de src/domain/content/legacy-redirects.ts (tests/domain/site-content.test.ts compara).
D="$(envv APP_DOMAIN /opt/versaostudio/shared/compose.env)"
for pair in /index.html=/ /fotografia.html=/servicos/fotografia /videoclips.html=/servicos/videoclipes /design.html=/servicos/design-branding /edicao-video.html=/servicos/edicao-video; do
  FROM="${pair%%=*}"; TO="${pair#*=}"; GOT=""
  for base in "http://$D" "http://www.$D" "https://www.$D" "https://$D"; do
    GOT="$GOT$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$base$FROM")|"
  done
  ok "site antigo: $FROM → $TO (4 variantes, 1 salto)" "$GOT" "$(for i in 1 2 3 4; do printf '301 https://%s%s|' "$D" "$TO"; done)"
done
PAGES="/ /servicos/fotografia /servicos/videoclipes /servicos/design-branding /servicos/edicao-video /contacto /politica-privacidade"
ok "páginas públicas: 200"                     "$(for p in $PAGES; do curl -s -o /dev/null -w '%{http_code} ' "https://$D$p"; done)" "200 200 200 200 200 200 200 "
ok "páginas públicas: sem noindex"             "$(for p in $PAGES; do curl -s "https://$D$p" | grep -ci 'name="robots"[^>]*noindex'; done | awk '{s+=$1} END {print s+0}')" "0"
ok "páginas públicas: canónico sem www"        "$(for p in $PAGES; do curl -s "https://$D$p" | grep -o '<link rel="canonical" href="[^"]*"' | sed 's/.*href="//;s/"$//'; done | paste -sd' ' -)" "https://$D https://$D/servicos/fotografia https://$D/servicos/videoclipes https://$D/servicos/design-branding https://$D/servicos/edicao-video https://$D/contacto https://$D/politica-privacidade"
ok "páginas públicas: robots index, follow"    "$(for p in $PAGES; do curl -s "https://$D$p" | grep -c '<meta name="robots" content="index, follow"/>'; done | awk '{s+=$1} END {print s+0}')" "7"
ok "sem X-Robots-Tag nas páginas públicas"     "$(for p in $PAGES; do curl -sI "https://$D$p" | grep -ci '^x-robots-tag'; done | awk '{s+=$1} END {print s+0}')" "0"
ok "backoffice: noindex"                    "$(curl -s "https://$D/admin/entrar" | grep -ci 'name="robots" content="noindex')" "1"
ok "robots.txt: bloqueia /admin e /api"        "$(curl -s "https://$D/robots.txt" | grep -cE '^Disallow: /(admin|api)$')" "2"
ok "robots.txt: aponta para o sitemap"         "$(curl -s "https://$D/robots.txt" | grep -c "^Sitemap: https://$D/sitemap.xml$")" "1"
ok "sitemap.xml: as 7 páginas"                 "$(curl -s "https://$D/sitemap.xml" | grep -o '<loc>[^<]*</loc>' | wc -l | tr -d ' ')" "7"
# Pedidos de orçamento (SP-3, ADR-032): a organização do site existe na base; o formulário, o urgente ao lado e o
# aviso por e-mail só com o envio configurado. Os leads não se leem aqui (dados pessoais).
SITE_ORG="$(envv SITE_ORGANIZATION_ID /opt/versaostudio/shared/app.env)"
ok "pedidos: organização do site configurada e existente" "$(PG "select count(*) from \"Organization\" where id = '$(printf '%s' "$SITE_ORG" | tr -cd 'a-z0-9-')'")" "1"
LEADS_TO_SET=$(grep -cE '^LEADS_NOTIFY_TO=.' /opt/versaostudio/shared/app.env || true)
ok "pedidos: aviso por e-mail só com o envio ligado ($([ "$LEADS_TO_SET" = 1 ] && echo ligado || echo desligado))" "$([ "$LEADS_TO_SET" = 0 ] || [ "$EMAIL_KEY" = 1 ] && echo sim || echo nao)" "sim"
# O formulário desenha-se no browser (lê o serviço do URL); aqui vê-se o urgente e a ligação à política.
ok "contacto: orçamento urgente e política"     "$(curl -s "https://$D/contacto" | grep -oE 'https://wa\.me/[0-9]+\?text=Ol%C3%A1%20Vers%C3%A3o%20Digital!%20Preciso%20de%20um%20or%C3%A7amento%20urgente\.|href="/politica-privacidade"' | sort -u | wc -l | tr -d ' ')" "2"
# A página publicada tem de ser a da versão do código instalado (PRIVACY_VERSION «AAAA-MM-DD.n»; a página escreve
# «revisão n»). Lida do código, para não ficar presa a uma revisão antiga quando a política muda.
PRIVACY_V="$(sed -nE 's/^export const PRIVACY_VERSION = "([0-9]{4}-[0-9]{2}-[0-9]{2}(\.[0-9]+)?)";.*/\1/p' src/domain/content/quote.ts)"
case "$PRIVACY_V" in *.*) PRIVACY_REV="${PRIVACY_V##*.}" ;; *) PRIVACY_REV="" ;; esac
PRIVACY_HTML="$(curl -s "https://$D/politica-privacidade")"
if [ -z "$PRIVACY_V" ]; then PRIVACY_OK=nao
elif [ -n "$PRIVACY_REV" ]; then PRIVACY_OK="$(printf '%s' "$PRIVACY_HTML" | grep -qE "revisão ${PRIVACY_REV}([^0-9]|\$)" && echo sim || echo nao)"
else PRIVACY_OK="$(printf '%s' "$PRIVACY_HTML" | grep -q 'Versão de ' && ! printf '%s' "$PRIVACY_HTML" | grep -q 'revisão [0-9]' && echo sim || echo nao)"
fi
ok "política de privacidade: versão do código (${PRIVACY_V:-por ler})" "$PRIVACY_OK" "sim"
# Termos da Área do Cliente (ADR-042): a página só existe em produção com o texto aprovado (TERMS_APPROVED no código).
TERMS_FLAG="$(sed -nE 's/^export const TERMS_APPROVED = (true|false);$/\1/p' src/domain/content/terms.ts)"
if [ "$TERMS_FLAG" = "true" ]; then TERMS_HTTP=200; TERMS_LINK=1; else TERMS_HTTP=404; TERMS_LINK=0; fi
ok "termos: publicados só com o texto aprovado (${TERMS_FLAG:-por ler})" "$(curl -s -o /dev/null -w '%{http_code}' "https://$D/termos")" "$TERMS_HTTP"
ok "termos: sem o aviso de rascunho"            "$(curl -s "https://$D/termos" | grep -c 'Rascunho para aprovação')" "0"
ok "rodapé: liga aos termos só se aprovados"    "$(curl -s "https://$D/" | grep -o 'href="/termos"' | sort -u | wc -l | tr -d ' ')" "$TERMS_LINK"
ok "botões «Pedir orçamento» levam ao formulário" "$(curl -s "https://$D/servicos/fotografia" | grep -c 'href="/contacto?servico=fotografia&amp;pacote=')" "1"
OGI="$(curl -s "https://$D/" | grep -o '<meta property="og:image" content="[^"]*"' | head -1 | sed 's/.*content="//;s/"$//')"
ok "imagem de partilha: 200 image/png"         "$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "${OGI:-https://$D/sem-og-image}")" "200 image/png"
# IndexNow (ADR-030): a chave no app.env e o ficheiro dela no site, como o Bing o lê; outra chave dá 404.
IDX="$(envv INDEXNOW_KEY /opt/versaostudio/shared/app.env)"
ok "IndexNow: chave no app.env (32 hex)"       "$(printf '%s' "$IDX" | grep -cE '^[0-9a-f]{32}$')" "1"
ok "IndexNow: ficheiro da chave (só a chave)"  "$(curl -s -w ' %{http_code} %{content_type}' "https://$D/${IDX:-sem-chave}.txt")" "${IDX:-sem-chave} 200 text/plain; charset=utf-8"
ok "IndexNow: outra chave dá 404"              "$(curl -s -o /dev/null -w '%{http_code}' "https://$D/00000000000000000000000000000000.txt")" "404"
# Medição de visitas (ADR-031): a CSP do site autoriza o script da Cloudflare pelo endereço exacto e o destino
# da medição; a do backoffice não. Com token no código (src/domain/content/analytics.ts), o script está na
# página inicial; sem token, não está.
cspdir() { curl -sI "https://$D$1" | tr -d '\r' | sed -n 's/^content-security-policy: //Ip' | tr ';' '\n' | sed -n "s/^ *$2 //p"; }
ok "CSP do site: scripts da Cloudflare"        "$(cspdir / script-src)" "'self' 'unsafe-inline' https://static.cloudflareinsights.com/beacon.min.js https://challenges.cloudflare.com"
ok "CSP do site: iframe do Turnstile"          "$(cspdir /contacto frame-src)" "https://challenges.cloudflare.com"
ok "CSP do site: medição para a Cloudflare"    "$(cspdir / connect-src | grep -c ' https://cloudflareinsights.com$')" "1"
ok "CSP do backoffice: sem a Cloudflare"       "$(cspdir /admin/entrar script-src)|$(cspdir /admin/entrar connect-src | grep -c cloudflareinsights)|$(cspdir /admin/entrar frame-src)" "'self' 'unsafe-inline'|0|"
CFT="$(sed -nE 's/^export const CLOUDFLARE_WEB_ANALYTICS_TOKEN: string \| null = "([0-9a-f]{32})";( \/\/ gitleaks:allow)?$/\1/p' src/domain/content/analytics.ts)"
ok "Web Analytics: script na página só com token" "$(curl -s "https://$D/" | grep -o 'data-cf-beacon="{&quot;token&quot;:&quot;[0-9a-f]\{32\}&quot;}"' | wc -l | tr -d ' ')" "$([ -n "$CFT" ] && echo 1 || echo 0)"
# Média do site (ADR-043): a CSP do site aceita fotografias e vídeos do subdomínio do R2, e a do backoffice
# não. A origem e os ficheiros lêem-se do catálogo (src/domain/content/media.ts). Com o catálogo vazio não há
# nada a pedir; com peças, cada ficheiro responde a um pedido parcial com o tipo certo e validade longa.
MEDIA_ORIGIN="$(sed -nE 's/^export const SITE_MEDIA_ORIGIN = "(https:\/\/[a-z0-9.-]+)";$/\1/p' src/domain/content/media.ts)"
ok "CSP do site: imagens da média"             "$(cspdir / img-src)" "'self' data: blob: ${MEDIA_ORIGIN:-origem-por-ler}"
ok "CSP do site: vídeos da média"              "$(cspdir / media-src)" "'self' ${MEDIA_ORIGIN:-origem-por-ler}"
ok "CSP do backoffice: sem a média"            "$(cspdir /admin/entrar img-src)|$(cspdir /admin/entrar media-src)" "'self' data: blob:|'self'"
MEDIA_FILES="$(grep -oE '"site/[a-z0-9-]+/[a-z0-9]+-[0-9a-f]{8,16}\.(webp|mp4)"' src/domain/content/media.ts | tr -d '"' | sort -u)"
if [ -z "$MEDIA_FILES" ]; then
  ok "média do site: catálogo vazio, nada a pedir" "0" "0"
else
  MEDIA_BAD=0; MEDIA_SHORT=0
  for f in $MEDIA_FILES; do
    case "$f" in *.webp) MEDIA_TYPE=image/webp ;; *) MEDIA_TYPE=video/mp4 ;; esac
    MEDIA_HEAD="$(curl -s -o /dev/null -D - -r 0-0 "$MEDIA_ORIGIN/$f" | tr -d '\r')"
    MEDIA_GOT="$(printf '%s\n' "$MEDIA_HEAD" | sed -n '1s/^HTTP\/[0-9.]* \([0-9]*\).*/\1/p') $(printf '%s\n' "$MEDIA_HEAD" | sed -n 's/^content-type: //Ip' | head -1)"
    [ "$MEDIA_GOT" = "206 $MEDIA_TYPE" ] || { MEDIA_BAD=$((MEDIA_BAD+1)); echo "      $f: $MEDIA_GOT"; }
    MEDIA_AGE="$(printf '%s\n' "$MEDIA_HEAD" | sed -nE 's/^cache-control: .*max-age=([0-9]+).*/\1/Ip' | head -1)"
    [ "${MEDIA_AGE:-0}" -ge 86400 ] || { MEDIA_SHORT=$((MEDIA_SHORT+1)); echo "      $f: validade ${MEDIA_AGE:-em falta}"; }
  done
  ok "média do site: $(printf '%s\n' "$MEDIA_FILES" | wc -l | tr -d ' ') ficheiros com 206 e o tipo certo" "$MEDIA_BAD" "0"
  ok "média do site: validade de pelo menos um dia"  "$MEDIA_SHORT" "0"
  ok "média do site: a raiz do bucket não lista nada" "$([ "$(curl -s -o /dev/null -w '%{http_code}' "$MEDIA_ORIGIN/")" = 200 ] && echo lista || echo fechada)" "fechada"
fi

if [ "${1:-}" = "--com-reinicio" ]; then
echo "== Política de reinício (processo da app morto pelo anfitrião)"
BEFORE=$(docker inspect -f '{{.RestartCount}}' versaostudio-app-1)
sudo kill -9 "$(docker inspect -f '{{.State.Pid}}' versaostudio-app-1)"
for i in $(seq 1 40); do [ "$(docker inspect -f '{{.State.Health.Status}}' versaostudio-app-1 2>/dev/null)" = healthy ] && [ "$(docker inspect -f '{{.RestartCount}}' versaostudio-app-1)" -gt "$BEFORE" ] && break; sleep 3; done
ok "contentor reiniciado sozinho"             "$(( $(docker inspect -f '{{.RestartCount}}' versaostudio-app-1) - BEFORE ))" "1"
ok "app saudável depois do reinício"          "$(docker inspect -f '{{.State.Health.Status}}' versaostudio-app-1)" "healthy"
fi

echo "== Resultado: $pass PASS, $fail FAIL"
