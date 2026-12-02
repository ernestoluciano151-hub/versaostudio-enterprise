# Contactos da empresa, Fase A: roteiro de teste manual

[ADR-044](../adr/ADR-044-contactos-da-empresa.md). Para fazer depois de publicar, num computador e num telemóvel.
Cada linha tem o que fazer e o que deve acontecer. Se uma falhar, anotar a página e o endereço que apareceu.

Abrir cada `mailto:` deve abrir o programa de e-mail com o **destinatário** e o **assunto** da tabela. Não é preciso
enviar.

## 1. Rodapé (em qualquer página)

| Passo | Deve acontecer |
|---|---|
| Ver a coluna «Contactos» | Telefone +244 939 183 513, «WhatsApp», `geral@versaodigitallda.com`, a morada «Luanda-Maianga, Bairro Cassenda, Rua N2, Casa N55, Luanda, Angola» e o horário |
| Clicar em `geral@…` | E-mail novo para geral@, sem assunto |
| Clicar em «WhatsApp» | Abre `wa.me/244939183513` com a mensagem escrita |
| Ver a linha por baixo | `suporte@…`, `comercial@…`, `financas@…`, `rh@…` |
| Clicar em cada um dos quatro | E-mail novo para essa caixa, com o assunto «Suporte - Site», «Comercial - Site», «Finanças - Site», «Recursos Humanos - Site» |

## 2. Página de contactos (`/contacto`, descer até «Fale com a equipa certa»)

| Passo | Deve acontecer |
|---|---|
| Bloco «Contacto geral»: clicar em `geral@…` | E-mail novo para geral@ |
| Clicar em «Falar no WhatsApp» | Abre o WhatsApp com a mensagem escrita |
| Contar os cartões | 8, por esta ordem: Suporte, Comercial, Pedidos & Orçamentos, Finanças, Operações, Marketing & Imprensa, Recursos Humanos, Estúdio |

| Cartão | Destinatário | Assunto |
|---|---|---|
| Suporte | suporte@ | Pedido de suporte - Site |
| Comercial | comercial@ | Contacto comercial - Site |
| Pedidos & Orçamentos | request@ | Pedido de orçamento - Site |
| Finanças | financas@ | Facturação e pagamentos - Site |
| Operações | operacoes@ | Projecto em curso - Site |
| Marketing & Imprensa | marketing@ | Imprensa e media - Site |
| Recursos Humanos | rh@ | Candidatura - Site |
| Estúdio | studio@ | Reserva do estúdio - Site |

## 3. Páginas de serviço (no bloco final de cada página)

| Página | Texto | Destinatário | Assunto |
|---|---|---|---|
| `/servicos/fotografia` | Falar com a equipa de fotografia | fotografia@ | Fotografia - Site |
| `/servicos/videoclipes` | Falar com a equipa de vídeo | video@ | Vídeo - Site |
| `/servicos/edicao-video` | Falar com a equipa de vídeo | video@ | Edição de vídeo - Site |
| `/servicos/design-branding` | Falar com a equipa de design | design@ | Design - Site |

## 4. Página Inicial

| Sítio | Texto | Destinatário | Assunto |
|---|---|---|---|
| «Sobre nós», cartão Ernesto Luciano (Director de Projecto) | ernestoluciano@… | ernestoluciano@ | Contacto - Site |
| «Sobre nós», cartão Conceição António (Responsável Comercial) | comercial@… | comercial@ | Contacto - Site |
| Cartão «Marketing Digital & Ads» | Orçamentos por e-mail | comercial@ | Marketing digital: pedido de orçamento - Site |
| Cartão «Marketing Digital & Ads» | Imprensa e media | marketing@ | Imprensa e media - Site |
| Secção do podcast | Reservar estúdio | studio@ | Reserva do estúdio - Site |

Confirmar que `ernestoluciano@` **não aparece em mais nenhuma página** do site.

## 5. Protecção dos endereços

| Passo | Deve acontecer |
|---|---|
| Em `/contacto`, «Ver código-fonte da página» e procurar `@versaodigitallda.com` | Só aparece `geral@` |
| O mesmo na Página Inicial | Só `geral@`, `suporte@`, `comercial@` e `financas@` (os três últimos dentro do bloco `application/ld+json`) |
| Desligar o JavaScript no browser e recarregar `/contacto` | Os cartões mostram «suporte (arroba) versaodigitallda.com», em texto, sem ligação. O `geral@` continua a ser ligação |

## 6. Dados estruturados

Abrir https://search.google.com/test/rich-results com o endereço da Página Inicial. Deve reconhecer a organização,
sem erros, com `email` geral@ e três `contactPoint`: «customer support» (suporte@), «sales» (comercial@) e
«billing support» (financas@), todos com `areaServed` AO e `availableLanguage` pt.

## 7. Área do Cliente

| Passo | Deve acontecer |
|---|---|
| Em `/cliente/entrar`, clicar em «Não consegue entrar?» | E-mail para suporte@, assunto «Problema de acesso - Área do Cliente» |
| Entrar com uma conta de cliente de teste. No menu, cartão «Atendimento», clicar em «Ajuda / Suporte» | E-mail para suporte@, assunto «Pedido de suporte - Área do Cliente», e no corpo «Empresa: » com o nome da empresa |
| No fim de qualquer página, «Precisa de ajuda? Ajuda / Suporte» | O mesmo e-mail. No telemóvel, tem de estar à vista sem abrir o menu |
| «Os meus projectos», no fim | operacoes@, assunto «Projecto em curso - Área do Cliente» |
| Abrir um projecto | operacoes@, com o código e o nome do projecto no assunto |
| «Facturas», no fim | financas@, assunto «Facturação - Área do Cliente» |
| «Pedidos», por baixo do formulário | request@, assunto «Novo pedido - Área do Cliente» |

## 8. Painéis da equipa (cabeçalho de cada painel)

| Quem entra | Remetente sugerido | Contacto para o cliente |
|---|---|---|
| Titular | ernestoluciano@ | geral@ |
| Administrador | operacoes@, suporte@ | operacoes@ |
| Financeiro e comercial | financas@, comercial@ | financas@ |
| Produção e vídeo | video@, studio@, operacoes@ | video@ |
| Fotografia e conteúdo | fotografia@, marketing@, geral@ | fotografia@ |

Com uma conta que não seja a do Titular, confirmar que `ernestoluciano@` não aparece em nenhum painel, incluindo
quando o Administrador abre o painel de outra pessoa.

## 9. Pedido de orçamento (o único formulário desta fase)

| Passo | Deve acontecer |
|---|---|
| Enviar um pedido de teste em `/contacto`, com um e-mail seu no campo «E-mail» e «TESTE» na mensagem | «Pedido enviado» |
| Ver a caixa request@ | Chega o aviso «Novo pedido de orçamento: …» |
| Ver a caixa comercial@ | Chega o mesmo aviso, em cópia |
| Na mensagem recebida, carregar em «Responder» | O destinatário é o e-mail que pôs no pedido, não o `nao-responder@` |
| Enviar outro pedido de teste **sem** e-mail | Chega às duas caixas; «Responder» vai para o remetente do aviso |
| No backoffice, «Pedidos» | Os dois pedidos de teste estão lá; apagar pelo processo normal |

Os formulários de contacto por departamento, de suporte e de candidatura são das fases B e C: ainda não existem.
