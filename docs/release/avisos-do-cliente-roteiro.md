# Avisos do cliente à equipa: roteiro de teste em produção

P-26 do [EXECUTION-LOG](../EXECUTION-LOG.md), [migração 028](../migrations/028-avisos-do-cliente.md). Em produção
desde 08/12. Desde 11/12 (`feba643`), o aviso abre o pedido na caixa de atendimento
([ADR-048](../adr/ADR-048-conversa-cliente-equipa.md), Etapa 1). Desde 12/12 (`b36f622`, Etapa 2), o pedido entra
também como primeira mensagem na conversa de atendimento da empresa (revisto a 14/12). É para fazer com um telemóvel (o cliente) e um
computador (a equipa). Confirma o que os testes automáticos não cobrem: em produção, o pedido de um cliente chega
às pessoas certas da equipa, e só a essas.

Cada linha tem o que fazer e o que deve acontecer. Se alguma falhar, anotar o passo, o aparelho, a pessoa e o que
apareceu, e parar.

## 0. Antes de começar

- **O cliente:** o de teste do roteiro do convite (07/12), «Teste convite (não usar)», com a pessoa que activou o
  acesso no telemóvel. Pode ser outro cliente de teste com uma pessoa com acesso, mas não um cliente verdadeiro:
  todos os titulares recebem o aviso.
- **Sem gestor de conta:** o cliente de teste não tem gestor, por isso o aviso vai para **todas as pessoas activas
  com o papel Financeiro e comercial** e para **todos os titulares**. Na ficha do cliente (`/admin/clientes` → o
  cliente) tem de aparecer «Gestor de conta: Ainda sem gestor». Se aparecer um nome, o aviso vai para essa pessoa
  em vez do Financeiro e comercial: anotar o nome e seguir com ela.
- **Quem testa do lado da equipa:**
  - um titular;
  - uma pessoa do Financeiro e comercial (se não houver nenhuma activa, anotar: o aviso vai só para os titulares);
  - se houver, uma pessoa de outro papel (Administrador, Produtor ou Conteúdo), para confirmar que **não** recebe.
- **O texto do pedido:** só texto de teste, sem dados pessoais. O aviso leva um excerto do texto do cliente.

## 1. O pedido (no telemóvel, como cliente)

| Passo | Deve acontecer |
|---|---|
| Entrar na Área do Cliente e abrir «Pedidos» | Página «Pedidos», com «Novo pedido de serviço» e «Pedidos enviados» |
| Escolher um tipo de serviço, deixar «Projecto (opcional)» vazio, escrever em «O que precisa» `Teste P-26, não tratar` e escolher um prazo desejado | O formulário aceita |
| Carregar em «Enviar pedido» | «Pedido enviado. O seu gestor de conta vai analisá-lo e responder-lhe na conversa de atendimento, em Mensagens.» |
| Olhar para «Pedidos enviados» | O pedido aparece, com o serviço escolhido |
| Abrir «Mensagens» e a conversa de atendimento | O texto do pedido aparece como mensagem do cliente |

Anotar a hora do envio.

## 2. O aviso no titular (no computador)

| Passo | Deve acontecer |
|---|---|
| Entrar como titular e abrir `/admin/painel/titular?vista=trabalho` («O meu trabalho») | Cartão «Notificações» com «1 por ler.» (ou mais, se já houver outras) |
| Ler o aviso | Marca «Nova»; título «Novo pedido: *serviço* · Teste convite (não usar)»; por baixo, «Serviço novo, sem projecto.», «Para *dd/mm/aaaa*.» e ««Teste P-26, não tratar»»; depois, o nome da pessoa do cliente e há quanto tempo |
| Carregar em «Abrir e responder» | Abre `/admin/atendimento/pedidos/…` com o serviço no título; «Pedido por» com o nome da pessoa e a hora do passo 1; «Serviço novo, sem projecto»; «Gestor de conta: Sem gestor (Financeiro e comercial)»; a descrição completa |
| Em «Estado» | O titular pode mudar o estado (há o formulário). **Não mudar** neste teste |
| Por baixo de «Estado», carregar em «Abrir a conversa de atendimento» | Abre `/admin/atendimento/empresa/…`: em «Pedidos sem projecto desta empresa» está o pedido, com o estado «Recebido»; nas mensagens, o texto do pedido com «Ver o pedido». **Não responder** neste teste: a resposta faz parte do teste de aceitação da P-27 |
| Voltar a «O meu trabalho» e carregar em «Marcar como lida» | O aviso perde a marca «Nova» e o cartão diz «Tudo lido.» (se não houver outros) |

Ao abrir a conversa, quem pode responder marca como lidas as mensagens do cliente, e o cliente passa a ver «Visto».
Se ninguém abrir a conversa em 30 minutos, quem responde por esta empresa recebe um e-mail de aviso, sem o texto
(Etapa 2): não é falha deste roteiro.

**Opcional, a actualização sozinha:** deixar «O meu trabalho» aberto no computador e fazer outro pedido no
telemóvel. O aviso novo deve aparecer sem recarregar a página, em poucos segundos. Se só aparecer depois de
recarregar, anotar: o aviso chega, só não acorda o painel.

## 3. O aviso no Financeiro e comercial (no computador, noutra sessão)

| Passo | Deve acontecer |
|---|---|
| Entrar como a pessoa do Financeiro e comercial e abrir `/admin/painel/financeiro?vista=trabalho` («O meu trabalho») | O mesmo aviso, com a marca «Nova», **ainda por ler**: marcar como lido no titular não o marca nesta pessoa |
| Carregar em «Abrir e responder» | Abre o mesmo pedido, com o formulário de «Estado» (sem gestor de conta, o Financeiro e comercial conta como gestor) |
| Marcar o aviso como lido | Perde a marca «Nova» |

## 4. Quem não deve receber

| Passo | Deve acontecer |
|---|---|
| Entrar como a pessoa de outro papel (Administrador, Produtor ou Conteúdo) e abrir o seu painel, em «O meu trabalho» | **Nenhum** aviso «Novo pedido: …» deste teste |

Se esta pessoa recebeu o aviso, anotar o papel dela e parar: a regra de quem recebe está errada em produção.

## 5. No fim

| Passo | Deve acontecer |
|---|---|
| Como titular, na página do pedido, mudar o «Estado» para «Não avançou» | O estado do pedido passa a «Não avançou» |
| No telemóvel, recarregar «Pedidos» da Área do Cliente | O pedido de teste aparece com o estado «Não avançou» |

- O pedido e os avisos ficam gravados: não se apagam.
- Anotar o resultado de cada secção (data, hora, aparelhos, pessoas e papéis) na linha P-26 do `EXECUTION-LOG.md`,
  e a evidência no `QUALITY-ASSURANCE.md`.

## O que este roteiro não testa

- **A equipa do projecto:** o pedido é de um serviço novo, sem projecto. Num pedido sobre um projecto, a equipa
  desse projecto também recebe o aviso; está coberto por `tests/db/portal-team-events.test.ts`.
- **As mensagens e as respostas às propostas:** usam a mesma regra e os mesmos testes automáticos.
- **A conversa e os e-mails de aviso** (Etapa 2 do ADR-048, em produção desde 12/12) e **o tempo real** (Etapa 3,
  juntada a 14/12 no PR n.º 43, ainda sem deploy): ficam para o teste de aceitação da P-27.
