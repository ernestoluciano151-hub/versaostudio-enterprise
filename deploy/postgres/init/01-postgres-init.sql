-- Corre uma única vez, quando o volume de dados do Postgres é criado (docker-entrypoint-initdb.d).
-- Num volume já existente não volta a correr: alterações posteriores vão em migrações do Prisma.

-- Extensões usadas pelo esquema:
--   uuid-ossp  → uuid_generate_v4() em SQL manual (o Prisma gera os ids na aplicação)
--   pgcrypto   → gen_random_uuid(), digest() para hashes em SQL
--   btree_gist → constraint de exclusão das reservas (sala = e período && sem sobreposição)
--   pg_trgm    → pesquisa aproximada de clientes e leads
--   unaccent   → pesquisa sem acentos («Luanda» = «luánda»)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- Ninguém se liga a esta base por omissão; cada papel recebe CONNECT explicitamente.
REVOKE ALL ON DATABASE versaostudio FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
