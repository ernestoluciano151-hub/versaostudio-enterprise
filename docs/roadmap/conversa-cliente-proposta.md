# Conversa entre o cliente e a equipa: proposta

Pedido do responsável a 07/12/2026: «quero que tenha uma área de bate-papo, entre clientes que solicitam serviços
por meio da sua conta dedicada, onde pode se interagir de forma imediata».

**Estado:** D1 a D6 aprovadas pelo responsável a 09/12, como recomendadas. A decisão está no
[ADR-048](../adr/ADR-048-conversa-cliente-equipa.md), que ainda pede aprovação antes do código. Este documento fica
como registo da proposta; onde os dois diferirem, vale o ADR-048.

## 1. O que existe hoje

| Peça | Lado do cliente | Lado da equipa |
|---|---|---|
| Pedido de serviço (`ClientServiceRequest`) | Formulário em «Pedidos», lista com o estado | **Nenhum ecrã.** Desde a P-26 chega um aviso no painel («Trabalho») com um excerto |
| Mensagens de um projecto (`ClientProjectMessage`) | «Mensagens», uma conversa por projecto | **Nenhum ecrã.** Desde a P-26 chega um aviso com um excerto; a equipa não consegue responder |
| Conversa sem projecto | Não existe: um pedido de um serviço novo não tem onde continuar | Não existe |
| Actualização sem recarregar | Não existe na Área do Cliente | Existe nos painéis (ADR-038: `LISTEN panel_change` e `/api/painel/sinal`) |

Ou seja: o cliente já escreve, mas a equipa só lê o aviso e não tem como responder dentro do site.

## 2. O que se propõe

**Etapa 1. A caixa de atendimento da equipa** (`/admin/atendimento`).

- Lista de conversas por empresa, as não lidas primeiro, com o gestor de conta e o último movimento.
- Abrir uma conversa: o histórico, o campo para responder e, se a conversa começou num pedido, o pedido com o
  estado (Recebido, Em análise, Proposta enviada, Recusado).
- O aviso da P-26 passa a abrir a conversa certa.
- Contador de não lidas no menu do backoffice.

**Etapa 2. Uma conversa de atendimento por empresa**, além das conversas de cada projecto.

- Um pedido de serviço novo abre ou continua essa conversa, com o pedido como primeira mensagem.
- Na Área do Cliente, «Mensagens» mostra a conversa de atendimento no topo e as dos projectos por baixo.

**Etapa 3. Tempo real nos dois lados.**

- A mensagem nova aparece sem recarregar, com o mesmo mecanismo dos painéis (o aviso da base acorda o browser, que
  pede só o que mudou). Sem servidor novo e sem fornecedor novo.
- Rede 3G instável: se a ligação cair, o browser volta a perguntar de 10 em 10 segundos e mostra «a reconectar».
- «Visto» nas mensagens, e «A equipa responde de segunda a sexta, das 8h às 18h» fora do horário.

Fora desta fase: anexos na conversa, chamadas de voz ou vídeo, integração com o WhatsApp e respostas automáticas.

## 3. Decisões do responsável

| N.º | Pergunta | Recomendação |
|---|---|---|
| D1 | Quem da equipa pode ler e responder numa conversa? | O gestor de conta, a equipa do projecto e o titular. O administrador lê tudo |
| D2 | Uma conversa de atendimento por empresa, além das dos projectos? | Sim |
| D3 | Avisar o cliente por e-mail quando a equipa responde e ele não lê em 15 minutos? | Sim, no máximo um e-mail por conversa por hora |
| D4 | Avisar a equipa por e-mail (além do painel) quando um cliente escreve? | Sim, ao gestor de conta, se a mensagem ficar 30 minutos por ler |
| D5 | Quanto tempo se guardam as mensagens? | Enquanto a empresa for cliente e mais 5 anos, como as facturas; a Política de privacidade (P-21) passa a dizê-lo |
| D6 | O WhatsApp continua como canal paralelo? | Sim, sem integração nesta fase |

## 4. Riscos

- **Servidor:** cada browser aberto faz uma pergunta leve de poucos em poucos segundos. Na CPX32, com o número de
  clientes de hoje, é pouco; o ADR-048 mede o custo antes de publicar ([capacity.md](../operations/capacity.md)).
- **Privacidade:** as mensagens são dados pessoais. A RLS continua a separar empresas; a Política tem de as
  descrever (liga com a P-21, já decidida a 07/12).
- **Expectativa de resposta imediata:** «tempo real» é a mensagem chegar logo, não alguém responder logo. O horário
  de atendimento fica à vista.
- **Migração:** a conversa de atendimento pede uma alteração aditiva às mensagens (o projecto passa a opcional).
  Cópia manual antes, como em todas.

## 5. Ordem

1. Responsável aprova D1 a D6.
2. ADR-048 com o modelo de dados, a matriz de permissões (`rbac.md`) e os testes.
3. Etapa 1, PR e deploy. Etapa 2, PR e deploy. Etapa 3, PR e deploy. Cada uma com e2e no telemóvel.
