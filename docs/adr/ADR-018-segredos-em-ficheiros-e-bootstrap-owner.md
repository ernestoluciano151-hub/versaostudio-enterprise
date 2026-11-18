# ADR-018 — Segredos em ficheiros e bootstrap do primeiro OWNER

**Data:** 2026-11-18 · **Estado:** aceite (arquitectura aprovada pelo responsável a 2026-11-18,
«Aprovo os dois», com a geração de um `BETTER_AUTH_SECRET` novo em produção)
**Substitui:** ADR-014 §2.8, ponto «Primeiro OWNER» (o `scripts/bootstrap-owner.mjs` com link de
60 min, `--allow-additional` e `--reissue`); ADR-013 §3, coluna «onde fica» da credencial do
`versaostudio_owner` (`migrate.env` e `shared/secrets/`).
**Complementa:** ADR-011 (Hetzner, Compose), ADR-014 (Better Auth).
**Detalhe, auditoria e testes:** [`docs/security/secrets-and-owner-bootstrap.md`](../security/secrets-and-owner-bootstrap.md)

---

## 1. Contexto

A adenda de segurança P-10 + P-7 (18/11) pediu:

- segredos geridos fora do repositório, em ficheiros protegidos, entregues por Docker secrets;
- arranque recusado em produção sem eles ou com valores de exemplo;
- rotação documentada e testada com sessões e 2FA;
- um bootstrap do primeiro OWNER só por SSH, interactivo, sem a palavra-passe em argumentos, e atómico.

A auditoria (secrets-and-owner-bootstrap.md §2–3) encontrou:

- o `BETTER_AUTH_SECRET` em `app.env`, visível no `docker inspect`, com uma segunda cópia;
- a ligação do dono da base em `migrate.env`;
- a validação só por comprimento;
- uma rotação que invalidava todos os 2FA;
- um bootstrap que imprimia um link com token no terminal e aceitava `--allow-additional`;
- o papel da app com `EXECUTE` em `app_create_organization`.

## 2. Decisão

### 2.1 Segredos

1. **Um ficheiro por segredo** em `/etc/versao-studio/secrets` (root, 711), criado pelo
   `deploy/setup-secrets.sh`. O script nunca substitui um ficheiro existente e nunca imprime valores.
2. **Dono root, só leitura:** `root:<grupo do processo que o lê>` 440 (1000 = `node`/`deploy`;
   70 = `postgres`). A chave pública das cópias fica `root` 444.
3. **Compose `secrets:` por serviço:** `app` monta três, `postgres` dois, `migrate` um, `auth-tools`
   três; `redis` e `nginx` nenhum. Os processos lêem `<NOME>_FILE`.
4. **`src/infra/config/secrets.ts` em produção recusa arrancar:**
   - com um segredo directo no ambiente;
   - com `<NOME>` e `<NOME>_FILE` ao mesmo tempo;
   - com um ficheiro ilegível;
   - com `BETTER_AUTH_SECRETS` ou `AUTH_SECRET` presentes (o Better Auth lê-los-ia por fora);
   - com um `BETTER_AUTH_SECRET` curto, de exemplo ou de baixa entropia, em qualquer versão.
5. **`app.env` só com configuração.** O `deploy.sh` recusa avançar se lá encontrar um segredo, ou se
   faltar um ficheiro.
6. **Fugas fechadas:**
   - registos do Nginx sem query string;
   - gitleaks 8.30.1 no CI, em todo o histórico;
   - `.dockerignore` com `*.pem`, `*.key`, `.claude`, `dist`;
   - `verify.sh` confirma modos, montagens por contentor e nenhum valor no ambiente dos contentores.

### 2.2 `BETTER_AUTH_SECRET` com versões

- **O formato:** o ficheiro tem uma linha `<versão>:<64 hex>` por versão, a actual primeiro, que o Better Auth 1.7 aceita em `secrets: [...]`.
- **A rotação** (`deploy/rotate-auth-secret.sh add → reencrypt → retire`):
  - termina as sessões e mantém os 2FA;
  - a recifra (`src/infra/auth/reencrypt-two-factor.ts`) passa os TOTP e os códigos de recuperação para a versão actual antes de a anterior sair.
- **Não precisa de cópia fora do servidor:** perdê-lo custa um novo login e uma nova configuração do 2FA, não dados.

### 2.3 Primeiro OWNER

1. **O comando:** `deploy/bootstrap-owner.sh`, só com terminal (`ssh -t`), num contentor descartável
   da imagem `migrate` com o URL do dono da base. O código vem empacotado em `dist/ops` pela etapa
   build, por isso só existe com os testes aprovados.
2. **Interactivo:** a palavra-passe é lida duas vezes, sem eco, e validada pela política da aplicação
   (`checkPassword`). Não há opção para a passar por argumento, ambiente ou ficheiro.
3. **Hash pelo mecanismo da autenticação:** o `hashPassword` (argon2id) é a mesma função configurada
   no Better Auth (`emailAndPassword.password.hash`). As linhas `User` e `Account` usam o formato
   do Better Auth (`providerId = credential`), como na aceitação de convites (ADR-014 §2.8). Nenhum
   hash é escrito à mão.
   - **Desvio da proposta:** a proposta era criar o utilizador pelo adaptador interno do Better Auth.
     Ficaram inserções SQL porque o adaptador não partilha a transacção com a criação da organização
     e do OWNER, e a adenda exige atomicidade.
   - **A prova:** o teste entra pelo Better Auth real com a palavra-passe definida.
4. **Uma transacção com `pg_advisory_xact_lock`:**
   - recusa se já houver organização, e explica porquê;
   - cria o utilizador, a conta, a organização e o OWNER;
   - escreve no `AuditLog` CRITICAL `bootstrap.owner` com o utilizador do sistema e o anfitrião.
5. **`--reset-password`:** só para um OWNER activo; termina as sessões; auditado.
6. **Opções retiradas:** `--allow-additional` e o link com token deixam de existir.
7. **O papel da app perde `EXECUTE` em `app_create_organization`:** organizações e OWNERs só nascem
   pelo dono da base.
8. **Administrador da plataforma:** não é um papel da aplicação. É quem tem SSH ao servidor como
   `deploy`, e cada bootstrap ou reposição fica auditado com o utilizador do sistema.
9. **2FA no primeiro login:** continua obrigatório (`resolveActor` → `mfa_setup`).

## 3. Consequências

- **Positivas:**
  - nenhum segredo no `docker inspect`, no `app.env`, em argumentos ou em registos;
  - a rotação deixa de destruir os 2FA;
  - o bootstrap é atómico, repetível sem risco e auditado;
  - a app não consegue criar organizações nem OWNERs, mesmo comprometida.
- **Negativas:**
  - mudar um segredo passa a exigir `sudo` e recriar o contentor (o ficheiro montado não muda num contentor já criado);
  - na primeira migração, um rollback automático para uma versão anterior a esta não arranca sem repor o `app.env.pre-secrets` (só até ao `cleanup`).
- **Testes:**
  - `tests/domain/secrets.test.ts`;
  - `tests/db/auth-secret-rotation.test.ts` (Better Auth real);
  - `tests/db/bootstrap.test.ts` (base vazia própria: falha a meio, concorrência, segunda execução, escalada de privilégio, sem terminal, palavra-passe por argumento);
  - `verify.sh` em produção.
