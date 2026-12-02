# Fotografias e vídeos do site: como publicar

**Decisão:** [ADR-043](../adr/ADR-043-media-publica-do-site.md) · **Catálogo:** `src/domain/content/media.ts` ·
**Preparação:** `scripts/site-media/prepare.ts` · **Verificação:** `deploy/checks/verify.sh`, secção «Média do site»

Os ficheiros vivem no bucket R2 `versaostudio-site`, servido por `https://media.versaodigitallda.com`. A
aplicação não tem nenhum token deste bucket: quem envia é o responsável, pelo painel da Cloudflare.

Os nomes dos menus da Cloudflare podem mudar. Se um passo não bater com o que vê, pare e pergunte.

## 1. Uma só vez, na Cloudflare (responsável)

1. **Confirmar a conta.** A zona `versaodigitallda.com` e o R2 têm de estar na mesma conta. Sem isso o
   subdomínio não funciona.
2. **Criar o bucket.** R2 → criar bucket com o nome `versaostudio-site`, classe Standard.
3. **Ligar o subdomínio.** No bucket, em «Settings», na parte do acesso público, ligar o domínio próprio
   `media.versaodigitallda.com`. A Cloudflare cria o registo de DNS.
4. **Deixar o `r2.dev` desligado.** Na mesma página, o endereço público de desenvolvimento fica desactivado.
5. **Regra de cache.** Na zona, em «Caching» → «Cache Rules», criar uma regra para o anfitrião
   `media.versaodigitallda.com`: guardar em cache, validade na Cloudflare de 1 mês e validade no browser de
   1 ano. Os nomes dos ficheiros levam o hash do conteúdo, por isso um ficheiro nunca muda com o mesmo nome.
6. **Confirmar os termos (D6).** Antes do primeiro vídeo, confirmar com a Cloudflare que o R2 cobre vídeo
   servido pela CDN. As fotografias não dependem disto.

Nenhum token é criado. Se a Cloudflare propuser criar um, não é preciso.

## 2. Para cada fotografia ou vídeo

| Passo | Quem | O quê |
|---|---|---|
| 1 | Responsável | Entrega o original. Se for trabalho de um cliente, entrega também a autorização escrita (P-5) |
| 2 | Programador | Corre o script de preparação (abaixo) e confirma a orientação e o enquadramento dos ficheiros gerados |
| 3 | Responsável | Arrasta a pasta `site` gerada para dentro do bucket `versaostudio-site`, mantendo as subpastas |
| 4 | Programador | Confirma que cada ficheiro responde (comando abaixo) e cola a entrada no catálogo |
| 5 | Programador | Liga a peça à página: `heroMedia` em `home.ts`, ou `media` no trabalho em `home-showcase.ts` |
| 6 | Programador | Testes, PR e, com a ordem do responsável, merge |
| 7 | Responsável | Backup, se houver migração no mesmo deploy, e `deploy/deploy.sh`. Depois, `verify.sh` |

**Preparar:**

```bash
node scripts/site-media/prepare.ts --id estudio-luanda --alt "O estúdio da Versão Digital em Luanda" --origin studio --out ~/Desktop/media-site original.jpg
```

- `--origin client-work` exige `--authorization` com a referência interna da autorização. Nunca o nome de
  uma pessoa.
- Num vídeo, `--start 12` escolhe onde começa o excerto de 30 segundos e `--full` gera também o vídeo
  completo em 720p.
- O script precisa do `ffmpeg` e do `ffprobe`. Não envia nada nem pede credenciais.
- Tira os metadados da câmara (EXIF, GPS) de todos os ficheiros.

**Confirmar um ficheiro depois do envio** (deve responder `206` com o tipo certo):

```bash
curl -s -o /dev/null -r 0-0 -w '%{http_code} %{content_type}\n' https://media.versaodigitallda.com/site/estudio-luanda/w480-0123456789ab.webp
```

O ficheiro tem de estar no bucket **antes** do deploy. O `verify.sh` pede cada ficheiro do catálogo e falha se
algum não responder, se o tipo estiver errado ou se a validade for inferior a um dia.

## 3. Trocar ou retirar

- **Trocar:** preparar o ficheiro novo. O nome muda sozinho, porque leva o hash. Enviar, actualizar a entrada
  no catálogo e fazer deploy. O ficheiro antigo pode ser apagado do bucket depois do deploy.
- **Retirar:** tirar a peça do catálogo e das páginas, fazer deploy, e só depois apagar os ficheiros do
  bucket. Apagar primeiro deixa a página com um espaço vazio.
- **Um cliente retira a autorização:** retirar a peça no mesmo dia, apagar os ficheiros do bucket e limpar a
  cache do subdomínio na Cloudflare («Caching» → «Configuration» → limpar por endereço).

## 4. O que verificar à mão antes de fechar a primeira publicação

Num iPhone e num Android reais, com rede móvel:

- o vídeo arranca sem som ao entrar no ecrã e pausa ao sair;
- o botão liga e desliga o som;
- com o iPhone em poupança de energia aparece a capa com o botão de reproduzir;
- uma fotografia tirada com o telemóvel na vertical aparece direita. O script tira os metadados, e a
  orientação de algumas câmaras vem neles: se aparecer deitada, rodar o original antes de preparar.

## 5. Ver no computador, sem o R2

Com a aplicação em desenvolvimento, `http://localhost:3000/dev/media` mostra uma fotografia e dois vídeos de
teste. Em produção essa página é 404.
