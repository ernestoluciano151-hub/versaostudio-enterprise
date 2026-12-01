# ADR-043: Fotografias e vídeos do site público num bucket R2 próprio, com reprodução automática sem som

**Data:** 2026-12-01 · **Estado:** **aprovado** pelo responsável a 01/12 («Aprovo D1 a D6»). O bucket, o subdomínio
e a confirmação dos termos da Cloudflare (D6) são passos do responsável e ainda não estão feitos.

**Numeração:** foi aprovado como ADR-041. A 01/12 passou a ADR-043, porque o ADR-041 ficou com os
[convites de clientes](ADR-041-convites-de-clientes.md), que entraram primeiro em `rebuild/hetzner`.

**Substitui:**

- O [ADR-016](ADR-016-armazenamento-r2.md) §2.1, só na frase «Não há bucket público». Esse parágrafo já previa
  que um bucket público entrasse «só com ADR próprio, quando houver necessidade». É este.
- O [ADR-029](ADR-029-site-publico-sp1.md) §2.5, na frase «não há imagens nesta entrega». A regra «sem
  optimização de imagens em tempo real na VPS» mantém-se.
- A [proposta do site público](../roadmap/site-publico-proposta.md) §4, na frase «O hero sem vídeo em autoplay
  (3G)». O responsável pediu o contrário a 01/12 (§1).
- O [ADR-031](ADR-031-cloudflare-web-analytics.md) §2.3, só na lista de origens da CSP do site público. A CSP do
  backoffice não muda.

**Não muda:** o bucket privado `versaostudio-app`, os links de 5 minutos, o download condicionado ao livro-razão,
o verificador de ficheiros e a matriz de permissões. **Sem migração** da base.

---

## 1. Contexto

O responsável perguntou a 01/12 como pôr vídeos e fotografias no site, e se podia ser pelo R2. Depois pediu:

> «Tem de ter autoplay, assim que a pessoa faz o scroll e passa pelo vídeo, tem de reproduzir, somente o mute e
> som é que devem exigir que o user toque.»

**O que existe hoje (verificado a 01/12):**

- O site não tem média: a pasta `public/` está vazia e o ADR-029 saiu sem imagens.
- O único bucket da aplicação é privado. Serve os ficheiros dos projectos com links de 5 minutos, que não
  podem ser guardados em cache nem usam domínio próprio ([STORAGE-ARCHITECTURE](../STORAGE-ARCHITECTURE.md) §3).
- A CSP do site só aceita imagens e vídeos da própria aplicação (`img-src 'self' data: blob:`,
  `media-src 'self'`).
- O Nginx limita o corpo dos pedidos a 5 MB, e a CPX32 serve a aplicação, a base, o Redis e o ClamAV.
- O DNS de `versaodigitallda.com` está na Cloudflare ([search-console.md](../operations/search-console.md)).
- Continuam em falta as fotografias reais (R-2) e as autorizações dos clientes (R-1, P-5).

**Factos confirmados na documentação oficial a 01/12:**

| Facto | Fonte | Consequência |
|---|---|---|
| Um bucket R2 pode ser exposto por um domínio próprio. O domínio tem de ser uma zona **na mesma conta** do bucket | Cloudflare, «Public buckets» | Confirmar que a zona e o R2 estão na mesma conta (D1) |
| O endereço `r2.dev` tem limite de pedidos e é só para desenvolvimento. Cache e WAF só existem com domínio próprio | Idem | O `r2.dev` fica desligado |
| Um bucket público não deixa listar o conteúdo | Idem | Ninguém descobre ficheiros sem o endereço exacto |
| Armazenamento a 0,015 USD por GB por mês; 10 GB gratuitos por mês na conta; leituras (classe B) a 0,36 USD por milhão, 10 milhões gratuitos; saída gratuita | Cloudflare, «R2 pricing» | Custo em §4 |
| Vídeo arranca sozinho se estiver sem som. No iPhone precisa de `playsinline`, só toca quando está visível, e pausa se o som for ligado sem um gesto da pessoa | MDN, «Autoplay guide»; WebKit, «New video policies for iOS» | É o comportamento pedido: som só com toque |
| O `<source>` de um `<video>` aceita o atributo `media` | MDN, «`<source>`» | Escolha entre a versão leve e a grande sem JavaScript |

**O que não ficou confirmado** está em §5, como risco.

## 2. Decisão

### D1. Um segundo bucket, só para a média do site

- **Bucket `versaostudio-site`**, na mesma conta do R2, classe Standard.
- **Público só pelo subdomínio `media.versaodigitallda.com`**, atrás da cache da Cloudflare. O acesso `r2.dev`
  fica desligado.
- **Separado do bucket privado.** Nenhum ficheiro de cliente, entregável ou documento passa por ele. A
  aplicação não recebe nenhum token deste bucket nesta fase (D5), por isso um erro no código não consegue
  publicar um ficheiro privado.
- **O site continua sem passar pelo proxy da Cloudflare** (ADR-031). Só o subdomínio da média passa.

### D2. O que pode lá estar

- Fotografias e vídeos escolhidos para o site: o estúdio, a equipa e trabalhos feitos.
- **Trabalho de um cliente só com autorização escrita** (P-5, regra do CLAUDE.md). Cada peça tem no catálogo
  (D5) a origem (`studio` ou `client-work`) e, sendo de cliente, a referência da autorização. Um teste falha
  se faltar.
- **Sem dados pessoais no nome do ficheiro e sem metadados da câmara.** A preparação retira o EXIF, que pode
  trazer as coordenadas GPS do local.
- **Nomes que não se repetem:** `site/{id}/{variante}-{hash}.{ext}`. Trocar uma fotografia cria um nome novo,
  por isso a cache pode guardar cada ficheiro por um ano sem servir uma versão antiga.

### D3. Fotografias

- **Preparadas antes do envio,** nunca em tempo real na VPS (mantém o ADR-029 §2.5).
- **WebP em três larguras:** 480, 960 e 1600 píxeis. Alvo de 40 a 250 KB por ficheiro.
- **Na página:** `srcset` e `sizes`, para o telemóvel descarregar só a pequena; `width` e `height` para a
  página não saltar; carregamento adiado fora do primeiro ecrã.
- **Texto alternativo obrigatório** em todas, validado por teste.
- **Só WebP, por agora.** O [design system](../architecture/design-system.md) §6 pede AVIF com recurso a WebP.
  O AVIF fica para quando houver fotografias reais para comparar o peso; os componentes não mudam, só o
  catálogo ganha uma variante.

### D4. Vídeos

- **Formato:** MP4 com H.264 e AAC, preparado para começar a tocar antes de descarregar tudo.
- **Excerto que toca sozinho, até 30 segundos, em duas versões:**

  | Versão | Resolução | Débito alvo | Peso máximo |
  |---|---|---|---|
  | Telemóvel | 480p | cerca de 0,7 Mbps | 3 MB |
  | Ecrã grande | 1080p | cerca de 3 Mbps | 12 MB |

  A versão de telemóvel vem primeiro, com `media="(max-width: 767px)"`. Se um browser ignorar o atributo, fica
  com a leve.
- **Capa em WebP** para cada vídeo. É o que se vê enquanto o vídeo não carrega e quando não pode arrancar.
- **Vídeo completo (videoclipe, institucional):** fica também no R2, em 720p, e abre com um toque, com os
  controlos do browser e com som. Não toca sozinho.
- **Sem leitor de terceiros.** YouTube e Vimeo ficam de fora (§7).

### D5. Como os ficheiros chegam ao bucket (fase A)

- O responsável entrega os originais. Um script local (`scripts/site-media/`) gera as larguras, as duas versões
  do vídeo e a capa, e escreve os nomes finais.
- **O responsável envia a pasta preparada pelo painel da Cloudflare.** Nenhum token deste bucket fica no
  servidor, no repositório ou comigo.
- **Catálogo tipado em `src/domain/content/media.ts`:** identificador, tipo, texto alternativo, dimensões,
  duração, variantes, origem e autorização. As páginas só usam peças do catálogo. Publicar continua a ser um
  deploy, como o resto do conteúdo (ADR-029 §2.4).
- **Uma regra de cache no subdomínio** fixa a validade longa dos ficheiros. O passo é do responsável, na
  Cloudflare, com instruções escritas em [site-media.md](../operations/site-media.md).
- **Onde aparece:** no herói da página inicial (`heroMedia`) e nos cartões do portefólio (`media`), que já
  tinham o lugar reservado. Com o catálogo vazio, o site fica como estava.

### D6. Reprodução automática (pedido do responsável, 01/12)

- **Arranca sem som quando entra no ecrã** (metade do vídeo visível) e **pausa quando sai.**
- **Um vídeo de cada vez:** com dois visíveis, toca o que ocupa mais ecrã.
- **Só começa a descarregar quando está perto do ecrã.** Até lá mostra a capa.
- **Som só com toque:** um botão sobre o vídeo liga e desliga o som. Ligar o som num vídeo tira-o aos outros.
- **Tocar no vídeo pausa e retoma.** Conteúdo que se move sozinho mais de 5 segundos precisa de uma forma de o
  parar (WCAG 2.2.2), e a SP-7 exige 95 em acessibilidade.
- **Quando não arranca sozinho, aparece a capa com um botão de reproduzir:**
  - o browser recusou a reprodução (por exemplo, iPhone em poupança de energia);
  - a pessoa pediu ao sistema para reduzir animações (`prefers-reduced-motion`);
  - o browser indica poupança de dados (`Save-Data`, hoje só no Chrome e derivados).

### D7. CSP e política de privacidade

- **CSP do site público:** `img-src` e `media-src` passam a incluir `https://media.versaodigitallda.com`. A
  origem é uma constante do domínio, comparada por teste com o template do Nginx, como as outras.
- **CSP do backoffice e da API:** sem alteração.
- **Política de privacidade, versão nova:** a Cloudflare já lá está por causa do Turnstile e da medição de
  visitas. Passa a dizer também que as fotografias e os vídeos são servidos pela Cloudflare, que recebe o
  endereço IP de quem os pede. Sem cookies. Texto aprovado pelo responsável a 01/12 («aprovo a politica»), e o
  `verify.sh` já lê a versão do código ([PR #8](https://github.com/ernestoluciano151-hub/versaostudio-enterprise/pull/8)).

### D8. O que fica para depois (fase B)

O envio pelo backoffice, num ecrã «Média do site», fica para uma proposta própria, junto da SP-5 (CMS) ou da
SP-6 (portefólio). Precisa de decisões que este ADR não toma:

- permissões novas na matriz do [rbac.md](../security/rbac.md);
- verificação pelo ClamAV antes de um ficheiro ficar público;
- onde corre a conversão de vídeo. Na CPX32 compete com a aplicação e precisa de medições
  ([capacity.md](../operations/capacity.md));
- um token de escrita deste bucket no servidor.

## 3. Testes e verificação

| Tipo | O que prova |
|---|---|
| Unitários | Catálogo: texto alternativo, dimensões, pesos máximos, variantes completas, autorização nas peças de cliente, nomes sem repetição. A origem da média é a mesma no código e no template do Nginx |
| Nginx real (Docker) | A CSP pública aceita a média do subdomínio; a do backoffice não |
| Browser (Playwright) | Numa página só de desenvolvimento (`/dev/media`), com ficheiros de teste: o vídeo arranca sem som ao entrar no ecrã e pausa ao sair; só um toca; o botão liga o som; tocar pausa; com `prefers-reduced-motion` aparece o botão de reproduzir e nada toca sozinho; a página não pede o vídeo antes de ele aparecer; o vídeo completo abre com controlos e som |
| Mutações | Entradas novas no catálogo para as regras acima |
| `verify.sh` em produção | As duas CSP. Com peças no catálogo: cada ficheiro responde a um pedido parcial (206) com o tipo certo e validade de pelo menos um dia, e a raiz do bucket não lista nada. O `r2.dev` desligado confirma-se à mão ([site-media.md](../operations/site-media.md)): o endereço dele não está no código |
| Manual, antes de fechar | iPhone e Android reais, em 3G simulado: arranque, som, poupança de energia e consumo de dados de uma visita |

## 4. Custos

- **Armazenamento:** 0,015 USD por GB por mês acima dos 10 GB gratuitos, que são da conta inteira (este bucket,
  o da aplicação e o das cópias).
- **Estimativa para um portefólio inicial:** 200 fotografias em 3 larguras (cerca de 90 MB), 20 excertos nas
  duas versões com capa (cerca de 300 MB) e 10 vídeos completos de 3 minutos (cerca de 450 MB). Menos de 1 GB,
  ou seja, **menos de 0,02 USD por mês** se a conta já estiver acima dos 10 GB.
- **Leituras:** a cache da Cloudflare responde à maior parte dos pedidos. Os 10 milhões de leituras gratuitas
  por mês chegam com muita folga.
- **Saída:** gratuita.
- **Sem fornecedor novo:** a Cloudflare já é o fornecedor do R2, do DNS, do Turnstile e da medição de visitas.
- Não sei quanto ocupam hoje os buckets da conta. O responsável vê-o no painel do R2.

## 5. Riscos

| Risco | Estado | Mitigação |
|---|---|---|
| **Termos da Cloudflare sobre vídeo pela CDN.** Os termos dizem que servir vídeo pela CDN exige um serviço pago e dão como exemplos «Developer Platform, Images, and Stream». Não nomeiam o R2 | **Por confirmar.** O R2 faz parte da plataforma de programadores da Cloudflare, mas o texto lido não o diz | Confirmar nos termos ou com o suporte antes de publicar vídeo. Se não servir, a alternativa é o Cloudflare Stream, pago, com ADR próprio |
| A zona do domínio e o R2 estarem em contas diferentes | **Por confirmar** pelo responsável | Sem a mesma conta não há subdomínio. Não se usa o `r2.dev` em produção |
| O vídeo que toca sozinho gasta os dados móveis de quem visita | Aceite pelo responsável ao pedir a reprodução automática | Versão de 480p no telemóvel, limite de 3 MB, descarrega só perto do ecrã, pausa fora dele, um de cada vez, respeita `Save-Data` |
| O R2 não adapta a qualidade à rede: em 3G fraco o vídeo pode parar | Conhecido | Excertos curtos e leves. Se as medições mostrarem paragens, avaliar o Stream ou HLS (§7) |
| Poupança de energia do iPhone bloquear o arranque | Comportamento conhecido, **não confirmado** na documentação lida | O botão de reproduzir aparece sempre que o browser recusa. Provar num iPhone real |
| Um ficheiro privado ir parar ao bucket público | Baixo na fase A | Só o responsável envia, pelo painel. A aplicação não tem token deste bucket |
| Outros sites usarem os nossos ficheiros | Baixo | A saída é gratuita. Se acontecer, uma regra na Cloudflare limita por origem do pedido |
| A capa do vídeo do topo atrasar a página (LCP) | A medir | Capa leve e com prioridade, só a do topo. Lighthouse em CI (SP-7) |

**Plano de recuo:** retirar as peças do catálogo e fazer deploy. As páginas voltam a não ter média. Os ficheiros
ficam no bucket; apagá-los e limpar a cache é um passo do responsável na Cloudflare.

## 6. Decisões do responsável

Aprovadas todas a 01/12 («Aprovo D1 a D6»), com a recomendação de cada linha.

| # | Decisão | Recomendação |
|---|---|---|
| D1 | Criar o bucket `versaostudio-site` e o subdomínio `media.versaodigitallda.com` | **Sim.** Antes, confirmar que a zona do domínio e o R2 estão na mesma conta da Cloudflare |
| D2 | Autorizar o custo (§4) | **Sim.** Menos de 0,02 USD por mês para o portefólio inicial |
| D3 | Reprodução automática sem som, com som só ao toque | **Decidida a 01/12** pelo responsável. Falta aceitar os três casos em que aparece o botão de reproduzir (D6) |
| D4 | Vídeo completo no R2, a abrir com um toque | **Sim.** Alternativa: só os excertos, com ligação para o YouTube do estúdio |
| D5 | Fase A: o responsável envia a pasta preparada pelo painel da Cloudflare | **Sim.** Sem token novo em lado nenhum |
| D6 | Confirmar com a Cloudflare que o R2 cobre vídeo servido pela CDN (§5) | **Antes de publicar o primeiro vídeo.** As fotografias não dependem disto |

**Também preciso do responsável:** os originais das fotografias e dos vídeos, e as autorizações dos clientes
(P-5) para os trabalhos que aparecerem.

## 7. Alternativas rejeitadas

- **YouTube ou Vimeo embutidos.** Adaptam a qualidade à rede, mas para tocarem sozinhos carregam o leitor e os
  cookies deles sem a pessoa pedir. Colide com a política de privacidade e obriga a abrir a CSP a terceiros.
- **Cloudflare Stream.** Adapta a qualidade e trata da conversão, mas é um serviço pago à parte. O preço não
  foi confirmado nesta data. Fica como saída se o R2 não chegar (§5).
- **HLS no R2.** Dá qualidade adaptável sem custo novo, mas precisa de uma biblioteca no browser fora do
  Safari, de `blob:` na CSP e de muitos ficheiros por vídeo. Complexidade a mais para excertos de 30 segundos.
- **Servir da VPS ou da pasta `public/`.** Cada vídeo engordava a imagem Docker e gastava a banda e o
  processador do servidor do backoffice.
- **Tornar público o bucket da aplicação, ou usar links assinados.** Mistura ficheiros de clientes com
  ficheiros públicos, e os links de 5 minutos não podem ficar em cache.
- **Optimização de imagens em tempo real pelo Next.** Gasta processador na CPX32 a cada pedido (ADR-029 §2.5).
