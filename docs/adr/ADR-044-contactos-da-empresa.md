# ADR-044: Contactos da empresa (fonte única, onde entra cada caixa e protecção dos endereços)

**Data:** 2026-12-01 · **Estado:** **aprovado** pelo responsável a 01/12 («Aprovo, começa a Fase A»), sobre o plano
com 8 decisões apresentado nesse dia. Este ADR cobre a **Fase A**. As fases B (formulários por departamento e
pedido de suporte), C (Carreiras e CV) e D (Microsoft Graph, página Sobre, versão em inglês) têm ADR próprio e
aprovação própria.

**Complementa:** [ADR-020](ADR-020-envio-de-email-resend.md) (o envio continua a ser pelo Resend),
[ADR-029](ADR-029-site-publico-sp1.md) (dados estruturados), [ADR-032](ADR-032-pedido-de-orcamento.md) (aviso do
pedido de orçamento), [ADR-034](ADR-034-paineis-da-equipa.md) (cabeçalho dos painéis),
[ADR-042](ADR-042-portal-do-cliente.md) (Área do Cliente) e [ADR-040](ADR-040-papeis-unificados.md) (os 5 papéis).
Não substitui nenhum.

---

## 1. Contexto

O domínio `versaodigitallda.com` tem e-mail no Microsoft 365: 1 conta pessoal e 13 caixas partilhadas. O
responsável pediu que cada caixa apareça no sítio certo do site e da aplicação. O pedido foi escrito sem conhecer
o estado do código, por isso colidia em vários pontos com o que existe:

- só havia um endereço no código (`SITE.email`), e nenhuma regra impedia outros de aparecerem escritos à mão;
- `/contacto` é a página «Pedir orçamento»; não há formulário de contacto geral, nem Sobre, Carreiras ou inglês;
- o envio é pelo Resend (ADR-020); o Microsoft Graph seria um fornecedor novo;
- a lista de papéis do pedido (10) é anterior ao ADR-040 (5 papéis);
- a política de privacidade usa a morada e o e-mail de `site.ts`: mudá-los muda o texto aprovado.

## 2. Decisão

### D1. Fonte única em `src/domain/content/contacts.ts`

A tabela das 14 caixas (chave, parte antes do «@», nome a mostrar, função, alias em inglês) vive num só ficheiro
do domínio, sem Next nem React. `SITE.email` passa a vir de lá. Não se cria uma pasta `config/`: o conteúdo do site
já vive em `src/domain/content/`.

Um teste percorre o código (`src`, `deploy`, `prisma`, `scripts`) e falha se encontrar um endereço do domínio
escrito à mão, ou um `mailto:` montado fora da fonte única. As excepções estão escritas no teste: o geral@ por
`SITE.email` e, no backoffice, o e-mail de quem fez um pedido e o de um cliente.

Os aliases em inglês ficam registados e **sem uso**: não há versão EN.

### D2. Onde entra cada caixa

| Sítio | Caixas |
|---|---|
| Rodapé (todas as páginas) | geral@, telefone, WhatsApp, morada completa; uma linha discreta com suporte@, comercial@, financas@ e rh@ |
| `/contacto` | Bloco «Contacto geral» (geral@ e WhatsApp) e 8 cartões: Suporte, Comercial, Pedidos & Orçamentos, Finanças, Operações, Marketing & Imprensa, Recursos Humanos, Estúdio |
| Páginas de serviço | Fotografia → fotografia@; Videoclipes e Edição de vídeo → video@; Design → design@ |
| Página Inicial | «Reservar estúdio» → studio@ (secção do podcast); no cartão do Marketing, comercial@ para orçamentos e marketing@ para imprensa; a equipa, em «Sobre nós» |
| Área do Cliente | «Ajuda / Suporte» → suporte@ no menu e no fim de cada página; «Não consegue entrar?» → suporte@ na entrada; projectos → operacoes@; facturas → financas@; pedidos → request@ |
| Painéis da equipa | Remetente sugerido e contacto para o cliente, por papel (D7) |
| JSON-LD | `email` geral@ e três `contactPoint` (D6) |

Cada `mailto:` leva o assunto escrito, com os espaços como `%20`
(`mailto:suporte@…?subject=Pedido%20de%20suporte%20-%20Site`). Na Área do Cliente o e-mail de suporte leva também
o nome da empresa no corpo.

**Sem páginas novas** (decisão do responsável): Estúdio/Podcast e Marketing não têm página, por isso as ligações
ficam nos cartões da Página Inicial; a equipa fica num bloco de «Sobre nós», só com os dois nomes e cargos que o
responsável deu, sem fotografias nem biografias.

`/contacto` mantém o endereço, o título e a âncora `#pedido`. A secção nova tem a âncora `#departamentos`.

### D3. Morada

A morada completa («Luanda-Maianga, Bairro Cassenda, Rua N2, Casa N55, Luanda, Angola») aparece no rodapé e em
`/contacto`, por `fullAddress()`. `SITE.address.street` **não muda**: é o que a política de privacidade e o JSON-LD
já mostravam. Um teste compara o primeiro parágrafo da política com o texto aprovado. Esta fase não muda a
política nem a sua versão.

### D4. Protecção dos endereços nas páginas públicas

`ObfuscatedEmail` (`src/components/contact/`) é o único componente de cliente novo. O HTML que sai do servidor leva
«suporte (arroba) versaodigitallda.com», sem «@» e sem `mailto:`. Depois de o JavaScript arrancar, passa a ser a
ligação normal. Sem JavaScript fica o texto, que uma pessoa e um leitor de ecrã entendem.

- Para o código enviado ao browser não levar endereços prontos, `contacts.ts` guarda a parte antes do «@» e o
  domínio em separado e junta-os em `mailboxAddress`.
- O geral@ fica em texto simples (rodapé, `/contacto`, JSON-LD), como o pedido permite.
- Nas áreas com sessão (Área do Cliente e backoffice) a ligação é directa: estão fora do índice e atrás de login.
  A entrada do cliente é pública, por isso usa o componente.
- É ofuscação leve. Trava os colhedores que lêem o HTML; não trava um que corra JavaScript.

### D5. A caixa da direcção

`ernestoluciano@` só aparece em dois sítios: no bloco da equipa (ofuscada) e no painel do próprio Titular. O tipo
`PublicMailboxKey` exclui-a, por isso nenhuma lista pública a pode usar: o compilador recusa. `panelMailboxes`
tira-a quando o painel não é o de quem o está a ver; hoje ninguém supervisiona o Titular (ADR-039), a regra fica
como segunda barreira. Nunca é o contacto dado ao cliente.

### D6. Dados estruturados

`Organization`/`LocalBusiness` ganha `contactPoint` com `customer support` → suporte@, `sales` → comercial@ e
`billing support` → financas@, todos com `areaServed: "AO"` e `availableLanguage: "pt"`. Ficam em texto simples,
porque o JSON-LD não se pode ofuscar. O responsável aceitou: são caixas públicas.

### D7. Caixas por papel (os 5 papéis do ADR-040)

| Papel | Remetente sugerido | Contacto para o cliente |
|---|---|---|
| Titular | ernestoluciano@ | geral@ |
| Administrador | operacoes@, suporte@ | operacoes@ |
| Financeiro e comercial | financas@, comercial@ | financas@ |
| Produção e vídeo | video@, studio@, operacoes@ | video@ |
| Fotografia e conteúdo | fotografia@, marketing@, geral@ | fotografia@ |

Vive em `src/domain/panels/mailboxes.ts` e aparece no cabeçalho de cada painel. É **informação**: a aplicação não
envia e-mails a partir dos painéis, por isso não há permissão nova e o `rbac.md` não muda.

### D8. Aviso do pedido de orçamento

O aviso continua a ir para o endereço de `LEADS_NOTIFY_TO` (request@, posto no servidor com `configure-leads.sh`).
Passa a levar **cópia para comercial@** e, quando o pedido traz e-mail, o campo de resposta com o endereço de quem
pediu. O emissor do Resend ganha `cc` e `reply_to`; o destinatário nunca se repete na cópia. Não há variável nem
segredo novos. Quem recebe continua a ser «a nossa equipa», como diz a política.

## 3. Fica de fora (fases seguintes, cada uma com aprovação)

- **Fase B:** formulário de contacto com «Assunto/Departamento», pedido de suporte na Área do Cliente com o ID do
  cliente e o projecto, número `SUP-AAAAMMDD-XXXX` e resposta automática. Exige modelo de dados, migração,
  permissões no `rbac.md` e versão nova da política.
- **Fase C:** Carreiras e CV em PDF (envio directo para o R2 e verificação pelo ClamAV).
- **Fase D:** Microsoft Graph (fornecedor novo: `Mail.Send` de aplicação, restringida às caixas partilhadas, com o
  segredo em ficheiro como manda o ADR-018), página Sobre própria e versão em inglês.
- **Contacto por papel na Área do Cliente:** o gestor de conta aparece hoje sem papel. Mostrar ao cliente a caixa
  do papel do gestor exige mudar a leitura do portal; fica para a Fase B.

## 4. Consequências

- Um ficheiro para mudar um endereço; o teste da fonte única apanha quem o escrever à mão.
- As páginas públicas ganham um componente de cliente pequeno. Com o JavaScript desligado, os endereços lêem-se mas
  não são ligações.
- A CSP não muda: `mailto:` é uma navegação e o componente vem da própria origem.
- Sem migração, sem segredo, sem fornecedor e sem texto novo na política. O rollback é reverter o commit.
- Cada pedido de orçamento passa a chegar a duas caixas.

## 5. Testes

`tests/domain/contacts.test.ts` (tabela, mailto, onde entra cada caixa, direcção, papéis, morada, fonte única),
`tests/ui/contacts-ui.test.ts` (HTML do servidor sem endereços, rodapé, serviços, portal, painéis),
`tests/infra/resend.test.ts` e `tests/domain/leads.test.ts` (cópia e resposta), 12 mutações `contacts.*` e o e2e
(`site-publico`, `cliente-entrar`, `portal-cliente`, `panels`). Resultados em
[QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md).
