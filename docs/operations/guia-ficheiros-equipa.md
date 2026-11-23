# Guia da equipa — Ficheiros e Entregáveis

Para quem trabalha no backoffice (`/admin`). Explica o que cada estado quer dizer, o que cada botão faz
e o que fazer quando algo não corre bem. Os nomes entre «» são os que aparecem no ecrã.

Nem todos vêem todos os botões: cada pessoa vê o que o seu papel permite. Quem só trabalha em alguns
projectos (fotógrafos, videógrafos, editores) só vê esses projectos.

---

## 1. Enviar ficheiros

Menu **«Ficheiros»** → botão **«Enviar ficheiros»**.

1. Escolha o projecto e, se quiser, a categoria.
2. Escolha os ficheiros. Seguem **um de cada vez**, pela ordem: quando um acaba, começa o próximo.
3. Pode continuar a usar o computador. Se a ligação cair, o envio retoma sozinho quando a rede voltar. Se
   fechar a página, volte a escolher o mesmo ficheiro: o envio continua de onde parou.

**Limites:**
- até **5 GB** por ficheiro;
- tipos aceites: vídeo (mp4, mov, mxf), áudio (wav, mp3, m4a, aac), imagem (jpg, png, webp, tiff,
  heic), pdf e zip;
- cada projecto tem uma quota (20 GB por omissão). Se não couber, o ecrã diz quanto espaço falta.

A velocidade depende da sua ligação, não do sistema: numa ligação de 4–5 Mbit/s, 1 GB leva cerca de 30
minutos.

## 2. Depois de enviar: a verificação

Cada ficheiro é verificado no servidor: confirma-se que chegou inteiro e passa pelo antivírus. Até lá, não
se descarrega nem se entrega a um cliente.

| Etiqueta | O que quer dizer | O que fazer |
|---|---|---|
| «Em verificação» | Ainda não foi verificado. Um ficheiro pequeno leva segundos; um de 1–2 GB, alguns minutos | Esperar |
| «Verificado» | Chegou inteiro e o antivírus não encontrou nada | Nada: pode descarregar e entregar |
| «Não analisado: maior que 2 GB» | O antivírus não analisa acima de 2 GB. Confirmou-se que o ficheiro chegou inteiro | Pode descarregar. Para o entregar a um cliente, alguém tem de **«Confirmar a partilha»** (§4) |
| «Não analisado: arquivo que o antivírus não abre por inteiro» / «arquivo acima do limite do antivírus» | Um ZIP que o antivírus não consegue abrir todo (muito grande, cifrado ou num formato que não lê) | Igual ao anterior. Se puder, envie os ficheiros sem ZIP |
| «Erro na verificação» | O antivírus não respondeu três vezes | Na página do ficheiro, **«Repetir a verificação»**. Se voltar a falhar, avise quem gere o sistema |
| «Bloqueado: ameaça detectada» | O antivírus encontrou um vírus | O ficheiro foi eliminado e não se restaura. Avise quem enviou e o responsável |
| «Bloqueado: SHA-256 diferente» | O ficheiro no servidor não é igual ao que saiu do seu computador | Envie-o outra vez |

## 3. A biblioteca

Menu **«Ficheiros»**. Mostra a versão mais recente de cada ficheiro, com filtros por cliente, projecto,
categoria, tipo, datas e tamanho. Clique num ficheiro para ver o detalhe e o histórico (quem fez o quê e
quando).

| Botão | O que faz |
|---|---|
| «Descarregar» | Descarrega o ficheiro. Só aparece depois de verificado |
| «Enviar nova versão» | Envia uma versão nova do mesmo ficheiro. As anteriores ficam em «Versões» |
| «Guardar o nome» / «Guardar a categoria» | Muda o nome (a extensão não muda) ou a categoria |
| «Mover» | Passa o ficheiro, com todas as versões, para outro projecto **do mesmo cliente**. Não se move um ficheiro que esteja num entregável |
| «Eliminar esta versão» | Vai para o separador «Eliminados». **Restaura-se durante 30 dias** |
| «Restaurar» | Traz de volta um ficheiro eliminado, dentro dos 30 dias |
| «Eliminar definitivamente» | Só o dono da conta (OWNER), escrevendo o nome. **Não tem volta**: o ficheiro é apagado do armazenamento |

Passados os 30 dias, um ficheiro eliminado é apagado definitivamente pelo sistema.

## 4. «Não analisado» e o cliente

Um ficheiro «Não analisado» enviado pela equipa:
- a equipa descarrega-o, com um aviso;
- só chega a um cliente depois de alguém abrir o ficheiro e carregar em **«Confirmar a partilha»**. Ao
  confirmar, assume que o ficheiro é seguro para o cliente. Fica registado com o seu nome.

Quando os clientes puderem enviar ficheiros, um «Não analisado» enviado por um cliente fica bloqueado até o
OWNER carregar em **«Libertar o download»**, com uma justificação.

## 5. Entregáveis

Menu **«Entregáveis»**. Um entregável é o conjunto de ficheiros que o cliente recebe. A lista mostra o
estado de cada um; os eliminados só aparecem quando se filtra pelo estado «Eliminado».

No topo da página do entregável, um aviso diz se o cliente consegue descarregar agora:

| Texto | Quer dizer |
|---|---|
| «Disponível ao cliente» | O cliente descarrega |
| «Bloqueado: pagamento pendente» | O entregável é protegido e o projecto ainda tem saldo em dívida ou nenhuma factura emitida. Quem tem acesso às finanças vê o saldo em «Pagamento do projecto» |
| «Prazo terminado: o cliente já não descarrega» | Passou a data limite |
| «Limite de downloads atingido» | O cliente usou todos os downloads |
| «O cliente não o vê» | Não está publicado ao cliente |

| Botão | O que faz | Quem |
|---|---|---|
| «Retirar do cliente» | O cliente deixa de ver o entregável logo a seguir. Pede confirmação | OWNER, ADMIN, PRODUCER |
| «Tirar do entregável» (na lista de ficheiros) | Só com o entregável fora do cliente. O ficheiro continua na biblioteca | OWNER, ADMIN, PRODUCER |
| «Libertar ao cliente» | Deixa o cliente descarregar um entregável protegido **sem o pagamento feito**. Pede uma justificação (10 a 500 caracteres). Não muda nada nas facturas nem nos pagamentos | OWNER |
| «Revogar a libertação» | Volta a exigir o pagamento | OWNER |
| «Retenção» | Marca o dia em que o entregável deve ser revisto. **Não elimina nada**: nesse dia aparece um aviso vermelho e o filtro «Retenção vencida», e alguém decide | OWNER, ADMIN |
| «Eliminar» | Pede o título escrito. Um entregável que nunca foi publicado desaparece; os ficheiros ficam na biblioteca. Um que já esteve com o cliente fica «Eliminado» e os ficheiros vão para os eliminados da biblioteca, onde se restauram durante 30 dias | OWNER, ADMIN |

Criar entregáveis e juntar-lhes ficheiros pelo ecrã ainda não existe: chega com o portal do cliente.

## 6. Mensagens que pode ver

| Mensagem | O que fazer |
|---|---|
| «Demasiadas alterações seguidas. Tente daqui a um minuto.» | Esperar um minuto. Há um limite por pessoa para proteger o sistema |
| «O entregável mudou entretanto. Actualize a página e tente de novo.» | Outra pessoa alterou-o ao mesmo tempo. Actualizar a página |
| «Não tem permissão para esta operação.» | O seu papel não permite esta acção. Pedir a quem a tem |
| «O título escrito não é igual ao do entregável. Nada foi eliminado.» | Escrever o título exactamente como aparece |
| Quota excedida no envio | O projecto está cheio. Falar com o responsável: eliminar versões antigas ou subir a quota |

## 7. Quando algo não corre bem

- **Um ficheiro fica «Em verificação» muito tempo** (mais de meia hora): avise quem gere o sistema.
- **O cliente diz que não consegue descarregar:** abra o entregável e leia o aviso no topo da página.
  Se disser «Disponível ao cliente», peça ao cliente para tentar de novo; se persistir, avise quem gere o
  sistema com o nome do entregável e a hora.
- **Eliminou algo por engano:** separador «Eliminados» da biblioteca → «Restaurar», dentro de 30 dias.

Nunca envie palavras-passe, códigos ou ligações de download por WhatsApp ou e-mail para resolver um
problema: quem gere o sistema não precisa deles.
