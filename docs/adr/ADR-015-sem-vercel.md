# ADR-015 — Sem Vercel: a Hetzner CPX32 é a única infraestrutura da aplicação

**Data:** 2026-11-16 · **Estado:** aceite (política oficial do responsável, secções 9, 10 e 12)
**Reforça:** [ADR-011](ADR-011-hetzner-reconstrucao.md). **Substitui:** a linha «Hosting» do
[ADR-001](ADR-001-stack.md); o [ADR-010](ADR-010-infraestrutura.md) já estava substituído por inteiro.

## Decisão

O VersaoStudio Enterprise **não depende da Vercel** para funcionar, ser construído, publicado ou
mantido. A arquitectura oficial é:

```
GitHub privado → SSH (Deploy Key só de leitura) → Hetzner CPX32 → Docker Engine → Docker Compose
→ Nginx + HTTPS (Let's Encrypt) → Next.js → PostgreSQL 16 + Redis 7 (rede interna)
Complementares: Cloudflare R2 (ficheiros e cópias cifradas) · GitHub (código) · Let's Encrypt
```

**Proibido:**
- alojamento ou deploys na Vercel;
- Vercel Functions, Edge Functions, Blob ou Cron;
- integrações obrigatórias com a Vercel;
- dependências que só funcionem nela;
- outros fornecedores de alojamento, sem autorização.

O runtime Edge do Next.js também não se usa: o `proxy.ts` corre em Node, dentro do contentor.

## Deploy (política §9.3)

| Passo exigido | Onde |
|---|---|
| 1. Código do GitHub por SSH | `deploy.sh`: `git fetch` com a Deploy Key só de leitura |
| 2. Branch de produção validada | `DEPLOY_BRANCH` obrigatório em `shared/compose.env` (`rebuild/hetzner`) |
| 3. Imagem Docker | `docker build` multi-stage, utilizador sem privilégios |
| 4. Testes obrigatórios | **Novo:** etapa `test` do Dockerfile (lint, tipos, testes unitários). A imagem da app depende dela, por isso sem testes aprovados não há imagem e o deploy pára antes de tocar na base. Os testes de base de dados e a construção da imagem correm também no CI do GitHub em cada push |
| 5. Migrações validadas | Detector de migrações destrutivas antes de qualquer alteração; cópia de segurança antes de migrar |
| 6. Contentores actualizados | `docker compose up` da nova imagem |
| 7–8. Health checks e confirmação | Health check do Docker, `/api/health` (base e Redis), `verify.sh` |
| 9. Rollback | Automático se o health check falhar; manual com `deploy.sh <versão>` |

## Auditoria (2026-11-16)

**No repositório:**
- não há `vercel.json` nem `.vercel/`;
- nenhuma dependência `@vercel/*` (o `next` traz compiladores internos com esse nome dentro do
  próprio pacote, que não dependem da plataforma);
- nenhum script, nenhuma variável `VERCEL_*` no código e nenhum passo de CI.
- O `.gitignore` mantém `.vercel/`, por protecção. A documentação foi corrigida (ver
  QUALITY-ASSURANCE).

**No servidor:** nenhuma configuração, variável ou serviço da Vercel.

**No GitHub — ainda activo, depende do responsável:**
- a **aplicação GitHub da Vercel continua ligada ao repositório**;
- o projecto `versaostudio-enterprise` da equipa Vercel «versao-digital-studio» cria um
  deploy «Preview» por cada push, o último a 2026-11-16, todos com falha;
- ou seja, o código privado continua a ser enviado para a Vercel;
- os ambientes «Preview» e «Production» do GitHub foram criados por essa integração.

Remover:
1. na Vercel, apagar o projecto (leva consigo as variáveis antigas, ver P-4);
2. no GitHub, retirar o repositório da aplicação Vercel (Settings → Integrations →
   GitHub Apps → Vercel → Configure);
3. depois, com autorização, apagar os ambientes «Preview» e «Production» do repositório.

## Consequências
- O CI deixa de ser o da fase anterior: só corria em `main`, com Node 22, e apontava para um
  teste que já não existe. Passa a correr em `rebuild/hetzner` com Node 24, testes da base de
  dados e construção da imagem.
- Os testes obrigatórios atrasam cada build em cerca de 1 min.
- **Risco remanescente:** o build descarrega as fontes do Google (`next/font/google`, Playfair Display e
  Raleway). Sem acesso a `fonts.gstatic.com`, o build falha. Visto a 2026-11-16 num build local
  (rede lenta do OrbStack no Mac). A falha é segura: acontece antes de a imagem existir e o deploy
  pára sem tocar na produção. Para eliminar a dependência, as fontes podem passar a ficheiros no
  repositório (`next/font/local`).
