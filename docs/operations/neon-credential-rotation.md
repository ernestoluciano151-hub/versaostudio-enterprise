# Credenciais antigas do Neon — situação e rotação (P-4)

**Estado em 2026-11-16:** sem exposição encontrada. Rotação recomendada por higiene, não urgente.
Nenhum valor secreto aparece neste documento.

## 1. O que foi verificado

| Onde | Como | Resultado |
|---|---|---|
| Histórico Git | Todas as versões de todos os ficheiros (235 blobs) em 9 refs (branches e pull requests do GitHub), 24 commits; também mensagens de commit e notas; também as formas codificadas em URL e base64. Controlo positivo: o mesmo método encontra um texto conhecido (107 linhas) | **0 ocorrências** |
| Ficheiros `.env*` alguma vez versionados | `git log --all --name-only` | Só `.env.example` e `.env.save` (este com exemplos `ep-nome-123` e `user:password`, verificado na Etapa 4) |
| Pasta do projecto (incluindo ficheiros ignorados) | Pesquisa dos valores | 0 ficheiros |
| Servidor (`/opt/versaostudio`, `~deploy`) | Pesquisa dos valores, enviados por SSH em memória e apagados no fim | 0 ficheiros |
| Imagens Docker no servidor (10: app e migrate, todas as versões guardadas) | Pesquisa em `/app` de cada imagem. Controlo positivo: `DATABASE_URL` encontrado em 2 ficheiros | 0 ficheiros |
| Segredos do GitHub Actions | `gh secret list` | Nenhum segredo definido |
| Repositório | API do GitHub | Privado |

`.dockerignore` exclui `.env` e `.env.*`: o `.env` antigo nunca entrou numa imagem.

**Onde as credenciais continuam a existir:**
1. No próprio Neon (o projecto da fase anterior não foi apagado).
2. Na cópia local movida na Etapa 4: `~/.config/versaostudio/legacy-neon/` no Mac do responsável (permissões 700/600).
3. **O projecto antigo na Vercel ainda existe** (confirmado a 2026-11-16 pelos deploys «Preview» que a aplicação GitHub da Vercel continua a criar em cada push; ver [ADR-015](../adr/ADR-015-sem-vercel.md)). As variáveis de ambiente dele não são visíveis a partir desta sessão.

## 2. Rotação (passos do responsável)

A aplicação actual não usa o Neon (ADR-011): rodar ou apagar não afecta a produção na Hetzner.

1. **Vercel:** apagar o projecto `versaostudio-enterprise` (equipa «versao-digital-studio») e retirar o repositório da aplicação GitHub da Vercel. Se preferir manter o projecto, apagar pelo menos as variáveis `DATABASE_URL`/`DIRECT_URL`
   (ou o projecto inteiro). Confirmar que não há deploys activos a ligar ao Neon.
2. **Neon — escolher uma:**
   - **Apagar o projecto** (recomendado: não há dados a manter; os dados da fase anterior eram
     de teste). Consola Neon → projecto → Settings → Delete project.
   - **Ou rodar a palavra-passe** do papel usado (Consola → Roles → Reset password) e não guardar
     a nova em lado nenhum, se o projecto ficar só como arquivo.
3. Depois de 1 e 2, apagar a cópia local:
   `rm -P ~/.config/versaostudio/legacy-neon/.env ~/.config/versaostudio/legacy-neon/.env.save`
   (só depois de confirmar que o Neon já não aceita essas credenciais).
4. Registar a data em `docs/EXECUTION-LOG.md` (P-4).

Como confirmar que a rotação funcionou, sem expor nada: tentar ligar com a credencial antiga a
partir do Mac (`psql "$(grep ^DATABASE_URL ~/.config/versaostudio/legacy-neon/.env | cut -d= -f2-)" -c 'select 1'`)
e esperar **falha de autenticação** (ou endpoint inexistente, se o projecto foi apagado).
