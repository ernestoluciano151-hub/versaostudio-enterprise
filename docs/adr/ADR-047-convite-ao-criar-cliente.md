# ADR-047: Convite por e-mail ao criar o cliente, com o código no link

**Data:** 2026-12-04 · **Estado:** **aceite**; aprovado pelo responsável a 04/12 («Aprovo, avançar», com as
recomendações D1 a D4). Proposta em [convite-ao-criar-cliente-proposta.md](../roadmap/convite-ao-criar-cliente-proposta.md).

**Substitui em parte** o [ADR-041](ADR-041-convites-de-clientes.md) §2.3: onde dizia «o código nunca vai no
endereço», passa a valer «o código nunca vai na parte do endereço que chega ao servidor». O resto do ADR-041 fica
igual. Não muda a matriz do [rbac.md](../security/rbac.md), a base de dados nem as dependências.

---

## 1. Contexto

Pedido do responsável (04/12): ao criar um cliente no backoffice, ter a opção de enviar logo o convite por e-mail,
com um link que leve directamente ao primeiro acesso, onde a pessoa define a palavra-passe.

Até aqui eram precisos dois passos da equipa («Novo cliente» e depois «Criar convite» na ficha). Do lado do
cliente era preciso escrever à mão um código de 12 caracteres, porque o link do e-mail não o levava (ADR-041 §2.3).

## 2. Decisões

### 2.1 Convidar ao criar (D1)

- **Opção:** o formulário «Novo cliente» tem a caixa «Enviar já o convite por e-mail», ligada por omissão. Vai para
  o e-mail do cliente.
- **Implementação:** com a caixa ligada, o `createClient` cria o cliente e depois chama o `inviteClientContact` que
  já existe, com a mesma permissão (`client:update` com âmbito total), o mesmo limite e o mesmo `AuditLog`.
- **Sem permissão para convidar:** um papel com `client:create` mas sem `client:update` total não vê a caixa. Se
  a mandar à mão, o cliente é criado e o convite é recusado.
- **E-mail enviado:** a ficha abre com o aviso de que o convite seguiu.
- **E-mail não enviado** (falhou ou não está configurado): o ecrã mostra o código e a mensagem para o WhatsApp uma
  vez, como na ficha, com o link para a ficha.

### 2.2 O primeiro acesso pelo link (D2)

- **O link:** o botão do e-mail leva o código no **fragmento**,
  `/cliente/entrar?separador=convite#codigo=XXXX-XXXX-XXXX`.
- **Porque o fragmento:** o browser nunca o envia ao servidor. Por isso não chega ao Nginx, aos registos, à
  Cloudflare nem ao cabeçalho `Referer`.
- **Na página:** só o JavaScript lê o fragmento. Primeiro apaga-o da barra de endereço (`history.replaceState`),
  depois valida o código com a mesma acção de hoje. A pessoa vê a empresa e o e-mail, escreve o nome (e o NIF, se
  faltar), define a palavra-passe e aceita os Termos. Sem JavaScript, escreve o código, como antes.
- **Abrir o link não gasta o convite.** Os filtros de e-mail que abrem os links antes da pessoa não o estragam: o
  convite só se gasta em «Activar e entrar».
- **O código continua escrito no corpo do e-mail,** para quem abrir o link noutro aparelho.
- **Alternativa rejeitada:** criar já a conta e mandar um link de «redefinir a senha». Criaria contas sem os
  Termos aceites (contra o ADR-042), e esse link vale só 60 minutos.

### 2.3 O WhatsApp fica como está (D3)

A mensagem para copiar continua com o link **sem** o código e o código à parte. O WhatsApp mostra pré-visualizações
e guarda cópias das conversas; o fragmento lá não protegeria nada.

## 3. Consequências

- **Para a equipa:** um passo a menos. **Para o cliente:** um clique em vez de escrever o código.
- **O que se mantém:** a validade de 7 dias, o uso único, o código guardado só em hash, a revogação e o limite de
  tentativas por IP.
- **Novo risco:** o código fica no histórico do browser de quem abre o link, até a página o apagar da barra.
  Aceite: é o mesmo aparelho da pessoa convidada, o convite vale uma só vez e pode ser revogado.

## 4. Verificação

- **Unitários:** o link do e-mail tem o código só no fragmento; o do WhatsApp não o tem; a caixa ligada sem
  permissão de convidar é recusada.
- **Base real:** cliente, convite e os dois `AuditLog`; o código em claro em nenhuma tabela.
- **e2e:** criar com a caixa ligada; abrir o link com o fragmento; o código aparece validado e sai da barra;
  activar e entrar.
- **Mutações:** o código passar para a query; a caixa ignorar a permissão; o fragmento não ser apagado.
