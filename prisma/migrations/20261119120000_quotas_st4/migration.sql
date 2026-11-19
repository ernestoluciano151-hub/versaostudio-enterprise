-- Armazenamento R2, fase 4 (ST-4.1 a ST-4.4; ADR-016 §2.7; STORAGE-ARCHITECTURE.md §6;
-- docs/migrations/004-quotas-st4.md). Só acrescenta: nenhuma instrução apaga dados.
--
-- Limites por organização (StoragePolicy), consumo por organização, cliente e projecto
-- (StorageUsage) e o registo das reconciliações (StorageReconciliation). O consumo é mantido pela
-- base, num trigger de FileObject, na mesma transacção de cada alteração e com as linhas
-- bloqueadas por ordem fixa: nenhum caminho da aplicação o pode esquecer ou contornar, e dois
-- uploads simultâneos nunca passam juntos uma quota onde só cabe um.

-- ============================================================================================
-- 1. Gerado pelo Prisma (prisma migrate diff --from-config-datasource --to-schema)
-- ============================================================================================
CREATE TYPE "StorageScope" AS ENUM ('ORGANIZATION', 'CLIENT', 'PROJECT');

-- CreateTable
CREATE TABLE "StoragePolicy" (
    "organizationId" TEXT NOT NULL,
    "maxFileBytes" BIGINT NOT NULL DEFAULT 5000000000,
    "projectQuotaBytes" BIGINT DEFAULT 20000000000,
    "clientQuotaBytes" BIGINT,
    "organizationQuotaBytes" BIGINT,
    "alertBytes" BIGINT NOT NULL DEFAULT 8000000000,
    "allowedExtensions" TEXT[] DEFAULT ARRAY['mp4', 'mov', 'mxf', 'wav', 'mp3', 'm4a', 'aac', 'jpg', 'jpeg', 'png', 'webp', 'tiff', 'heic', 'pdf', 'zip']::TEXT[],
    "partSizeBytes" INTEGER NOT NULL DEFAULT 8388608,
    "multipartThresholdBytes" BIGINT NOT NULL DEFAULT 33554432,
    "updatedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StoragePolicy_pkey" PRIMARY KEY ("organizationId")
);

-- CreateTable
CREATE TABLE "StorageUsage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scope" "StorageScope" NOT NULL,
    "scopeId" TEXT NOT NULL,
    "usedBytes" BIGINT NOT NULL DEFAULT 0,
    "reservedBytes" BIGINT NOT NULL DEFAULT 0,
    "fileCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StorageUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StorageReconciliation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3) NOT NULL,
    "objectCount" INTEGER NOT NULL,
    "objectBytes" BIGINT NOT NULL,
    "orphanObjects" INTEGER NOT NULL,
    "missingObjects" INTEGER NOT NULL,
    "sizeMismatches" INTEGER NOT NULL,
    "counterDrift" INTEGER NOT NULL,
    "staleUploads" INTEGER NOT NULL,
    "details" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "StorageReconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StorageUsage_organizationId_scope_scopeId_key" ON "StorageUsage"("organizationId", "scope", "scopeId");

-- CreateIndex
CREATE INDEX "StorageReconciliation_organizationId_startedAt_idx" ON "StorageReconciliation"("organizationId", "startedAt");

-- AddForeignKey
ALTER TABLE "StoragePolicy" ADD CONSTRAINT "StoragePolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoragePolicy" ADD CONSTRAINT "StoragePolicy_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StorageUsage" ADD CONSTRAINT "StorageUsage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StorageReconciliation" ADD CONSTRAINT "StorageReconciliation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================================
-- 2. Regras que o Prisma não exprime
-- ============================================================================================

-- Limites (STORAGE-ARCHITECTURE.md §6.1). Os tipos só podem ser reduzidos: um tipo novo precisa da
-- sua assinatura no código (ADR-016 §2.6). Até 5 GB por ficheiro; parte de 8 a 64 MiB; o multipart
-- começa entre 8 MiB e 5 GiB (máximo de um PUT único no R2).
ALTER TABLE "StoragePolicy" ADD CONSTRAINT "StoragePolicy_max_file" CHECK ("maxFileBytes" BETWEEN 1 AND 5000000000);
ALTER TABLE "StoragePolicy" ADD CONSTRAINT "StoragePolicy_quotas"
  CHECK (("projectQuotaBytes" IS NULL OR "projectQuotaBytes" > 0)
     AND ("clientQuotaBytes" IS NULL OR "clientQuotaBytes" > 0)
     AND ("organizationQuotaBytes" IS NULL OR "organizationQuotaBytes" > 0));
ALTER TABLE "StoragePolicy" ADD CONSTRAINT "StoragePolicy_alert" CHECK ("alertBytes" > 0);
ALTER TABLE "StoragePolicy" ADD CONSTRAINT "StoragePolicy_part_size" CHECK ("partSizeBytes" BETWEEN 8388608 AND 67108864);
ALTER TABLE "StoragePolicy" ADD CONSTRAINT "StoragePolicy_multipart_threshold" CHECK ("multipartThresholdBytes" BETWEEN 8388608 AND 5368709120);
ALTER TABLE "StoragePolicy" ADD CONSTRAINT "StoragePolicy_extensions"
  CHECK ("allowedExtensions" IS NOT NULL AND cardinality("allowedExtensions") >= 1
     AND "allowedExtensions" <@ ARRAY['mp4', 'mov', 'mxf', 'wav', 'mp3', 'm4a', 'aac', 'jpg', 'jpeg', 'png', 'webp', 'tiff', 'heic', 'pdf', 'zip']::text[]);

-- Contadores: nunca negativos; o âmbito da organização é a própria organização.
ALTER TABLE "StorageUsage" ADD CONSTRAINT "StorageUsage_non_negative" CHECK ("usedBytes" >= 0 AND "reservedBytes" >= 0 AND "fileCount" >= 0);
ALTER TABLE "StorageUsage" ADD CONSTRAINT "StorageUsage_org_scope" CHECK ("scope" <> 'ORGANIZATION' OR "scopeId" = "organizationId");

-- Um ficheiro tem pelo menos um byte (a reserva e a quota contam o tamanho declarado).
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_size_positive" CHECK ("sizeBytes" > 0);

-- Reconciliação: contagens não negativas, só de acrescentar (mesmo trigger do livro-razão e da auditoria).
ALTER TABLE "StorageReconciliation" ADD CONSTRAINT "StorageReconciliation_counts"
  CHECK ("objectCount" >= 0 AND "objectBytes" >= 0 AND "orphanObjects" >= 0 AND "missingObjects" >= 0
     AND "sizeMismatches" >= 0 AND "counterDrift" >= 0 AND "staleUploads" >= 0 AND "finishedAt" >= "startedAt");
CREATE TRIGGER "StorageReconciliation_append_only_row" BEFORE UPDATE OR DELETE ON "StorageReconciliation" FOR EACH ROW EXECUTE FUNCTION "append_only_guard"();
CREATE TRIGGER "StorageReconciliation_append_only_truncate" BEFORE TRUNCATE ON "StorageReconciliation" FOR EACH STATEMENT EXECUTE FUNCTION "append_only_guard"();

-- ============================================================================================
-- 3. Política: uma por organização, criada com ela
-- ============================================================================================
CREATE FUNCTION "storage_policy_for_new_organization"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  INSERT INTO "StoragePolicy" ("organizationId", "updatedAt") VALUES (NEW."id", now());
  RETURN NULL;
END $$;
CREATE TRIGGER "Organization_storage_policy" AFTER INSERT ON "Organization"
  FOR EACH ROW EXECUTE FUNCTION "storage_policy_for_new_organization"();

INSERT INTO "StoragePolicy" ("organizationId", "updatedAt") SELECT "id", now() FROM "Organization";

-- ============================================================================================
-- 4. Consumo e quotas (ADR-016 §2.7, STORAGE-ARCHITECTURE.md §6.2)
-- ============================================================================================
-- O que um ficheiro ocupa: PENDING e UPLOADING reservam o tamanho declarado; COMPLETED usa-o;
-- ABORTED e FAILED não ocupam; eliminado do R2 (purgedAt) deixa de ocupar. A eliminação lógica
-- (deletedAt) continua a contar (ADR-016 §2.9).
--
-- storage_bump soma a variação a uma linha de StorageUsage (criada se faltar) com a linha
-- bloqueada pelo próprio UPDATE. Quando a ocupação do âmbito sobe, confirma a quota; acima dela,
-- a transacção inteira falha (CONSTRAINT storage_quota_exceeded; o DETAIL, em JSON, repete o
-- motivo em «reason», porque o adaptador do Prisma passa o DETAIL mas não o nome da constraint). Concluir um
-- upload troca reserva por uso sem subir o total, por isso nunca falha por uma quota que tenha
-- baixado entretanto.
CREATE FUNCTION "storage_bump"(p_org text, p_scope "StorageScope", p_scope_id text, d_used bigint, d_reserved bigint, d_count integer) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  r "StorageUsage"%ROWTYPE;
  quota bigint;
BEGIN
  IF p_scope_id IS NULL OR (d_used = 0 AND d_reserved = 0 AND d_count = 0) THEN
    RETURN;
  END IF;
  INSERT INTO "StorageUsage" ("id", "organizationId", "scope", "scopeId")
    VALUES (gen_random_uuid()::text, p_org, p_scope, p_scope_id)
    ON CONFLICT ("organizationId", "scope", "scopeId") DO NOTHING;
  UPDATE "StorageUsage"
     SET "usedBytes" = "usedBytes" + d_used, "reservedBytes" = "reservedBytes" + d_reserved,
         "fileCount" = "fileCount" + d_count, "updatedAt" = now()
   WHERE "organizationId" = p_org AND "scope" = p_scope AND "scopeId" = p_scope_id
  RETURNING * INTO r;
  IF d_used + d_reserved > 0 THEN
    SELECT CASE p_scope WHEN 'PROJECT' THEN "projectQuotaBytes" WHEN 'CLIENT' THEN "clientQuotaBytes" ELSE "organizationQuotaBytes" END
      INTO quota FROM "StoragePolicy" WHERE "organizationId" = p_org;
    IF quota IS NOT NULL AND r."usedBytes" + r."reservedBytes" > quota THEN
      RAISE EXCEPTION 'quota de armazenamento excedida (%): % bytes ocupados ou reservados, limite %', p_scope, r."usedBytes" + r."reservedBytes", quota
        USING ERRCODE = 'check_violation', CONSTRAINT = 'storage_quota_exceeded',
              DETAIL = json_build_object('reason', 'storage_quota_exceeded', 'scope', p_scope, 'scopeId', p_scope_id, 'quotaBytes', quota::text,
                'usedBytes', (r."usedBytes" - greatest(d_used, 0))::text, 'reservedBytes', (r."reservedBytes" - greatest(d_reserved, 0))::text,
                'requestedBytes', (d_used + d_reserved)::text)::text;
    END IF;
  END IF;
END $$;

-- Passa a ocupação de um âmbito antigo para um novo (os dois iguais, na maior parte das vezes).
-- Dois âmbitos diferentes são bloqueados por ordem do id, para que dois movimentos cruzados não
-- se bloqueiem um ao outro.
CREATE FUNCTION "storage_shift"(p_org text, p_scope "StorageScope", old_id text, new_id text,
    o_used bigint, o_reserved bigint, o_count integer, n_used bigint, n_reserved bigint, n_count integer) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  IF old_id IS NOT DISTINCT FROM new_id THEN
    PERFORM "storage_bump"(p_org, p_scope, new_id, n_used - o_used, n_reserved - o_reserved, n_count - o_count);
  ELSIF old_id IS NULL OR (new_id IS NOT NULL AND new_id < old_id) THEN
    PERFORM "storage_bump"(p_org, p_scope, new_id, n_used, n_reserved, n_count);
    PERFORM "storage_bump"(p_org, p_scope, old_id, -o_used, -o_reserved, -o_count);
  ELSE
    PERFORM "storage_bump"(p_org, p_scope, old_id, -o_used, -o_reserved, -o_count);
    PERFORM "storage_bump"(p_org, p_scope, new_id, n_used, n_reserved, n_count);
  END IF;
END $$;

-- Depois de cada INSERT, UPDATE ou DELETE de FileObject. Ordem fixa dos bloqueios: projectos,
-- clientes, organização. No INSERT confirma também o tamanho máximo por ficheiro; sem política a
-- organização não recebe ficheiros (falha fechada).
CREATE FUNCTION "file_object_storage_usage"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
DECLARE
  o_used bigint := 0; o_reserved bigint := 0; o_count integer := 0;
  n_used bigint := 0; n_reserved bigint := 0; n_count integer := 0;
  o_project text; o_client text; n_project text; n_client text;
  org text;
  max_file bigint;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    org := OLD."organizationId"; o_project := OLD."projectId"; o_client := OLD."clientId";
    IF OLD."purgedAt" IS NULL THEN
      IF OLD."status" IN ('PENDING', 'UPLOADING') THEN o_reserved := OLD."sizeBytes"; o_count := 1;
      ELSIF OLD."status" = 'COMPLETED' THEN o_used := OLD."sizeBytes"; o_count := 1;
      END IF;
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    org := NEW."organizationId"; n_project := NEW."projectId"; n_client := NEW."clientId";
    IF NEW."purgedAt" IS NULL THEN
      IF NEW."status" IN ('PENDING', 'UPLOADING') THEN n_reserved := NEW."sizeBytes"; n_count := 1;
      ELSIF NEW."status" = 'COMPLETED' THEN n_used := NEW."sizeBytes"; n_count := 1;
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "maxFileBytes" INTO max_file FROM "StoragePolicy" WHERE "organizationId" = org;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'organização % sem política de armazenamento', org
        USING ERRCODE = 'check_violation', CONSTRAINT = 'storage_policy_missing';
    END IF;
    IF NEW."sizeBytes" > max_file THEN
      RAISE EXCEPTION 'ficheiro de % bytes acima do máximo de % por ficheiro', NEW."sizeBytes", max_file
        USING ERRCODE = 'check_violation', CONSTRAINT = 'storage_file_too_large',
              DETAIL = json_build_object('reason', 'storage_file_too_large', 'maxFileBytes', max_file::text, 'requestedBytes', NEW."sizeBytes"::text)::text;
    END IF;
  END IF;
  PERFORM "storage_shift"(org, 'PROJECT', o_project, n_project, o_used, o_reserved, o_count, n_used, n_reserved, n_count);
  PERFORM "storage_shift"(org, 'CLIENT', o_client, n_client, o_used, o_reserved, o_count, n_used, n_reserved, n_count);
  PERFORM "storage_shift"(org, 'ORGANIZATION', org, org, o_used, o_reserved, o_count, n_used, n_reserved, n_count);
  RETURN NULL;
END $$;
CREATE TRIGGER "FileObject_storage_usage" AFTER INSERT OR UPDATE OR DELETE ON "FileObject"
  FOR EACH ROW EXECUTE FUNCTION "file_object_storage_usage"();
-- TRUNCATE saltaria o trigger e deixaria os contadores errados.
CREATE FUNCTION "file_object_no_truncate"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'FileObject: TRUNCATE deixaria o consumo de armazenamento errado' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER "FileObject_no_truncate" BEFORE TRUNCATE ON "FileObject" FOR EACH STATEMENT EXECUTE FUNCTION "file_object_no_truncate"();

-- Consumo já existente (0 ficheiros em produção a 2026-11-19; correcto com qualquer número).
INSERT INTO "StorageUsage" ("id", "organizationId", "scope", "scopeId", "usedBytes", "reservedBytes", "fileCount")
SELECT gen_random_uuid()::text, f."organizationId", s.scope, s.scope_id,
       sum(CASE WHEN f."status" = 'COMPLETED' THEN f."sizeBytes" ELSE 0 END),
       sum(CASE WHEN f."status" IN ('PENDING', 'UPLOADING') THEN f."sizeBytes" ELSE 0 END),
       count(*)
  FROM "FileObject" f
  CROSS JOIN LATERAL (VALUES ('PROJECT'::"StorageScope", f."projectId"), ('CLIENT'::"StorageScope", f."clientId"),
                             ('ORGANIZATION'::"StorageScope", f."organizationId")) AS s(scope, scope_id)
 WHERE f."purgedAt" IS NULL AND f."status" IN ('PENDING', 'UPLOADING', 'COMPLETED')
 GROUP BY f."organizationId", s.scope, s.scope_id;

-- ============================================================================================
-- 5. Reconciliação (ST-4.4): contadores ↔ ficheiros, e as organizações a percorrer
-- ============================================================================================
-- Diferenças entre StorageUsage e a soma dos ficheiros, na organização do contexto (SECURITY
-- INVOKER: a RLS filtra). Vazio = consistente.
CREATE FUNCTION "app_storage_usage_drift"()
  RETURNS TABLE ("scope" "StorageScope", "scopeId" text, "usedBytes" bigint, "reservedBytes" bigint, "fileCount" integer,
                 "expectedUsedBytes" bigint, "expectedReservedBytes" bigint, "expectedFileCount" integer)
  LANGUAGE sql STABLE SET search_path = public, pg_temp
  AS $$
  WITH expected AS (
    SELECT s.scope, s.scope_id,
           sum(CASE WHEN f."status" = 'COMPLETED' THEN f."sizeBytes" ELSE 0 END)::bigint AS used,
           sum(CASE WHEN f."status" IN ('PENDING', 'UPLOADING') THEN f."sizeBytes" ELSE 0 END)::bigint AS reserved,
           count(*)::integer AS files
      FROM "FileObject" f
      CROSS JOIN LATERAL (VALUES ('PROJECT'::"StorageScope", f."projectId"), ('CLIENT'::"StorageScope", f."clientId"),
                                 ('ORGANIZATION'::"StorageScope", f."organizationId")) AS s(scope, scope_id)
     WHERE f."organizationId" = app_current_org() AND f."purgedAt" IS NULL AND f."status" IN ('PENDING', 'UPLOADING', 'COMPLETED')
     GROUP BY s.scope, s.scope_id
  )
  SELECT coalesce(u."scope", e.scope), coalesce(u."scopeId", e.scope_id),
         coalesce(u."usedBytes", 0), coalesce(u."reservedBytes", 0), coalesce(u."fileCount", 0),
         coalesce(e.used, 0), coalesce(e.reserved, 0), coalesce(e.files, 0)
    FROM (SELECT * FROM "StorageUsage" WHERE "organizationId" = app_current_org()) u
    FULL JOIN expected e ON e.scope = u."scope" AND e.scope_id = u."scopeId"
   WHERE coalesce(u."usedBytes", 0) <> coalesce(e.used, 0)
      OR coalesce(u."reservedBytes", 0) <> coalesce(e.reserved, 0)
      OR coalesce(u."fileCount", 0) <> coalesce(e.files, 0)
$$;

-- A tarefa de reconciliação corre sem utilizador e percorre todas as organizações: só os ids.
CREATE FUNCTION "app_storage_organizations"() RETURNS SETOF text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "id" FROM "Organization" ORDER BY "id" $$;

REVOKE ALL ON FUNCTION "storage_policy_for_new_organization"(), "storage_bump"(text, "StorageScope", text, bigint, bigint, integer),
  "storage_shift"(text, "StorageScope", text, text, bigint, bigint, integer, bigint, bigint, integer),
  "file_object_storage_usage"(), "file_object_no_truncate"(), "app_storage_usage_drift"(), "app_storage_organizations"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app_storage_usage_drift"(), "app_storage_organizations"() TO versaostudio_app;

-- ============================================================================================
-- 6. Row-Level Security e privilégios (ADR-013). A aplicação lê o consumo e não o escreve; lê e
--    altera a política, sem a criar nem apagar; acrescenta reconciliações, sem as alterar.
-- ============================================================================================
ALTER TABLE "StoragePolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StoragePolicy" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StoragePolicy_tenant_read" ON "StoragePolicy" FOR SELECT TO versaostudio_app USING ("organizationId" = app_current_org());
CREATE POLICY "StoragePolicy_tenant_update" ON "StoragePolicy" FOR UPDATE TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

ALTER TABLE "StorageUsage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StorageUsage" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StorageUsage_tenant_read" ON "StorageUsage" FOR SELECT TO versaostudio_app USING ("organizationId" = app_current_org());

ALTER TABLE "StorageReconciliation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StorageReconciliation" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StorageReconciliation_tenant_isolation" ON "StorageReconciliation" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "StorageUsage" FROM versaostudio_app;
REVOKE INSERT, DELETE, TRUNCATE ON "StoragePolicy" FROM versaostudio_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "StorageReconciliation" FROM versaostudio_app;
