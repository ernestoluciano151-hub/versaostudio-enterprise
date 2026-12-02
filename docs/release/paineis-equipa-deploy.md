# Painéis da equipa: instruções de deploy na Hetzner

**Estado:** **executado a 27/11/2026** pelo responsável: `rebuild/hetzner` em `753cfa2` (PR #3 e PR #4), cópia manual
antes (saída 0), `verify.sh` **194 PASS, 0 FAIL**. Preparado a 26/11; os passos abaixo ficam como referência para o
rollback e para o próximo deploy.

**O que vai para produção:** a branch `feature/paineis-equipa`: 40 commits sobre `fb798f3`, que é a ponta de
`rebuild/hetzner`, a branch que o servidor instala (`DEPLOY_BRANCH`). Contém os painéis por papel, o Centro de
Comando, o Mapa de Fluxo, o fluxo automático, a actualização automática e os salários autorizados pelo titular
([ADR-034](../adr/ADR-034-paineis-da-equipa.md) a [ADR-039](../adr/ADR-039-salarios-e-supervisao-do-titular.md)).

---

## 0. Antes de começar

- [x] Fase 10 aprovada e as decisões em aberto tomadas (ADR-039: sem comissões; ninguém supervisiona o titular),
      27/11.
- [ ] CI verde na branch, depois do push (os mesmos testes correm outra vez dentro do `docker build`).
- [ ] Ninguém a trabalhar no backoffice durante o deploy: a aplicação antiga corre com a base já migrada durante
      alguns minutos (é compatível, ver §6, mas um formulário enviado a meio pode falhar e ter de ser repetido).

## 1. Publicar o código (no seu computador)

O push e o merge são seus (ou peça-mos):

```bash
git push -u origin feature/paineis-equipa
```

Depois, um PR de `feature/paineis-equipa` para `rebuild/hetzner`, com o CI verde, e merge. A base da branch é a ponta
de `rebuild/hetzner`, por isso o merge pode ser *fast-forward*. Sem `--force` em nenhum passo.

## 2. Cópia de segurança (no servidor, antes de tudo)

O `deploy.sh` faz uma cópia `pre-deploy` antes das migrações, mas, como pediu para as migrações fora do ambiente
local, faça também uma manual e confirme que acabou bem:

```bash
ssh deploy@<servidor>    # <servidor>: o endereço do seu servidor, sem os sinais < >
cd /opt/versaostudio/app && deploy/backup.sh manual; echo "saída: $?"
```

Saída esperada: `0` (cópia local verificada e enviada para o R2). Com `2` ou `3`, a cópia não chegou ao R2: parar e
ver `deploy/README.md` §5.

## 3. Variáveis de ambiente e segredos

**Nenhuma variável nova e nenhum segredo novo.** `shared/compose.env`, `shared/app.env` e
`/etc/versao-studio/secrets` ficam como estão. Os pontos a confirmar (sem mudar nada):

| O quê | Porquê | Como confirmar |
|---|---|---|
| A app liga-se directamente ao Postgres (`postgres:5432`), sem pooler | A actualização automática usa `LISTEN`, que não funciona por um pooler de transacções (ADR-038) | `database_url_app` aponta para o serviço `postgres` (é assim desde o ADR-011) |
| `PG_MAX_CONNECTIONS` (60 por omissão) | A escuta abre **mais uma** ligação por processo da app | Sem mudança necessária |
| `DEPLOY_BRANCH=rebuild/hetzner` em `shared/compose.env` | O deploy instala o que está nessa branch | `grep DEPLOY_BRANCH /opt/versaostudio/shared/compose.env` |

A dependência `pg` passou de desenvolvimento a aplicação, na mesma versão (8.23.1). A imagem já a inclui; não há nada a
instalar no servidor.

## 4. Deploy (migrações e reinício do serviço)

```bash
ssh -t deploy@<servidor> 'cd /opt/versaostudio/app && deploy/deploy.sh'
```

O `deploy.sh` faz tudo, por esta ordem, e pára antes de tocar na base se algo falhar:

1. busca o código de `rebuild/hetzner` e mostra as **7 migrações novas**;
2. verifica que nenhuma é destrutiva (verificado localmente com o mesmo `migration-guard.sh`: **nenhuma**; os
   `DROP CONSTRAINT` são da restrição das permissões, recriada logo a seguir com as permissões novas);
3. constrói as imagens, com lint, tipos e testes unitários lá dentro (sem testes aprovados, não há imagem);
4. cópia `pre-deploy`;
5. **migrações** (`docker compose run --rm migrate`, que corre `prisma migrate deploy` com o dono do esquema):

   | Migração | O quê | Nota |
   |---|---|---|
   | `20261125180000_paineis_equipa` (011) | tarefas, feed, reportes, aprovações, despesas, horas, 15 permissões | [011](../migrations/011-paineis-equipa.md) |
   | `20261125210000_notificacoes_equipa` (012) | notificações da equipa | [012](../migrations/012-notificacoes-equipa.md) |
   | `20261126090000_producao` (013) | sessões, edição, versões, comentários, equipamento | [013](../migrations/013-producao.md) |
   | `20261126150000_negocio` (014) | contas a pagar, metas, follow-ups, publicações; `closedAt` dos pedidos preenchido para os já fechados | [014](../migrations/014-negocio.md) |
   | `20261127090000_fluxo` (015) | histórico das fases, ligação negócio → projecto, passagem automática a Edição | [015](../migrations/015-fluxo.md) |
   | `20261128090000_tempo_real` (016) | avisos de mudança (`NOTIFY`) em 33 tabelas | [016](../migrations/016-tempo-real.md) |
   | `20261129090000_salarios` (017) | salários definidos e autorizados pelo titular; a meta deixa de pedir comissão; mais um aviso (34) | [017](../migrations/017-salarios.md) |

   Com 0 projectos e poucos pedidos em produção, as migrações levam segundos;
6. aplica de novo `deploy/postgres/app-privileges.sql` (tira à app o `DELETE`/`UPDATE` que as tabelas novas não
   devem ter);
7. **reinicia o serviço**: recria o contentor `app` com a imagem nova, espera pelo health check (120 s) e, se
   falhar, volta sozinho à versão anterior.

Não é preciso reiniciar mais nada à mão (Nginx, Redis, Postgres e ClamAV ficam). Só se for preciso reiniciar a app
fora de um deploy:

```bash
cd /opt/versaostudio/app
APP_TAG=$(cat ../shared/current_tag) docker compose --env-file ../shared/compose.env up -d --no-deps app
```

## 5. Verificação depois do deploy

```bash
cd /opt/versaostudio/app && deploy/checks/verify.sh
```

Esperado: **0 falhas**. O `verify.sh` desta versão já conta as tabelas novas: RLS 79/79, 84 políticas, privilégios
e guardas das migrações 011 a 017, os 34 avisos e nenhum aviso na `AuditLog`.

Depois, no browser:

1. Entrar como titular: `/admin` leva ao **Centro de Comando** (`/admin/painel/titular`). Por cima do painel:
   «Actualizado há …» e o botão «Actualizar».
2. Abrir `/admin/painel/titular?vista=salarios`: os salários do mês (sem salários definidos, todos «Sem salário
   definido»: é o estado esperado). O ADR-039 explica o fluxo.
3. Abrir `/admin/painel/fluxo`: o Mapa de Fluxo (vazio enquanto não houver projectos: é o estado esperado).
4. Num separador anónimo, `https://<domínio>/api/painel/sinal` dá `{"error":"unauthenticated"}` (401).
5. `https://<domínio>/dev/paineis` dá 404 (a página de demonstração não existe em produção).

E no servidor, depois de alguém abrir um painel (a escuta liga na primeira pergunta):

```bash
alias dc='APP_TAG=$(cat ../shared/current_tag) docker compose --env-file ../shared/compose.env'
dc exec postgres psql -U versaostudio_owner versaostudio -Atc \
  "select count(*) from pg_stat_activity where application_name = 'versaostudio-panel-signal'"   # 1
journalctl CONTAINER_TAG=versaostudio-app --since "30 min ago" | grep panel-signal              # nada
```

Uma linha `[panel-signal] escuta em baixo` quer dizer que a escuta caiu. Os painéis continuam, com actualização de
minuto a minuto, e a app tenta ligar de novo sozinha (ADR-038 §2.4).

**Nunca correr o seed de demonstração em produção.** O `npm run seed:demo` recusa fora de `localhost` e com
`NODE_ENV=production`, mas não o tente.

## 6. Voltar atrás

```bash
ssh -t deploy@<servidor> 'cd /opt/versaostudio/app && deploy/deploy.sh $(cat /opt/versaostudio/shared/previous_tag)'
cd /opt/versaostudio/app && deploy/checks/verify.sh
```

- **As migrações ficam aplicadas** (o `deploy.sh` só avança). A versão anterior funciona com elas: não escreve nas
  tabelas novas, não muda `Activity` nem a fase de `Project` (verificado no código de `fb798f3`), e o `closedAt` dos
  pedidos é escrito pela base. Os avisos `NOTIFY` sem ninguém a ouvir não fazem nada. Com a 017 aplicada, a versão
  anterior só perde uma coisa: o gestor financeiro não consegue registar um salário à mão em «Contas a pagar» (a
  base exige a autorização do titular, ADR-039); fornecedores e freelancers continuam.
- Depois de um rollback, o `verify.sh` da versão anterior espera os números antigos (66/66, 62): essas linhas falham
  sem que haja problema. As outras têm de passar.
- Desfazer as migrações (os `down` de `docs/migrations/017` a `011`, por esta ordem) apaga tabelas e dados. É destrutivo, não é
  automático e **só com a sua autorização expressa**, depois de uma cópia de segurança.

## 7. Depois do deploy

- Convidar a equipa em `/admin/equipa`, cada um com o seu papel: cada pessoa define a palavra-passe e o 2FA. As
  credenciais nunca passam por mim.
- O primeiro uso real (um negócio ganho, uma sessão com ficheiros, uma entrega) valida o que os testes não podem
  validar com dados reais: há 0 projectos em produção.
- Medir antes de pensar em SSE (ADR-038 §5): tempo de resposta de `/api/painel/sinal` e recarregamentos por hora, nos
  registos do Nginx.
