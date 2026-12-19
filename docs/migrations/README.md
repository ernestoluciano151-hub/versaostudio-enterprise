# Documentos das migrações

Um documento por migração. **O número é só um identificador:** a ordem em que as migrações correm é a do carimbo
no nome da pasta em `prisma/migrations/`, e é a coluna «Ordem» desta tabela.

| N.º | Documento | Pasta em `prisma/migrations/` | Ordem |
|---|---|---|---|
| 011 | [Painéis da equipa](011-paineis-equipa.md) | `20261125180000_paineis_equipa` | 1 |
| 012 | [Notificações da equipa](012-notificacoes-equipa.md) | `20261125210000_notificacoes_equipa` | 2 |
| 013 | [Produção](013-producao.md) | `20261126090000_producao` | 3 |
| 020 | [NIF e faixa de orçamento no pedido](020-lead-nif-orcamento.md) | `20261126120000_lead_nif_orcamento` | 4 |
| 014 | [Negócio](014-negocio.md) | `20261126150000_negocio` | 5 |
| 021 | [Convites da Área do Cliente](021-convite-cliente.md) | `20261126180000_convite_cliente` | 6 |
| 022 | [Dados da Área do Cliente](022-dados-portal.md) | `20261126200000_dados_portal` | 7 |
| 023 | [Resposta do cliente a uma proposta](023-resposta-proposta.md) | `20261126220000_resposta_proposta` | 8 |
| 015 | [Fluxo entre painéis](015-fluxo.md) | `20261127090000_fluxo` | 9 |
| 016 | [Actualização automática](016-tempo-real.md) | `20261128090000_tempo_real` | 10 |
| 017 | [Salários](017-salarios.md) | `20261129090000_salarios` | 11 |
| 024 | [Permissões do portal](024-permissoes-portal.md) | `20261129120000_permissoes_portal` | 12 |
| 018 | [Papéis unificados](018-papeis-unificados.md) | `20261130090000_papeis_unificados` | 13 |
| 019 | [Convites de clientes: um em aberto por empresa e e-mail](019-convites-clientes.md) | `20261201090000_convites_clientes` | 14 |
| 025 | [Pedido de pagamento](025-pedido-pagamento.md) | `20261203090000_pagamentos_enums` e `20261203091000_pedido_pagamento` | 15 e 16 |
| 026 | [Consultas e estado dos pagamentos por referência](026-pagamentos-consultas.md) | `20261204090000_pagamentos_consultas` | 17 |
| 027 | [Comissão do gateway e fila do comprovativo](027-pagamentos-comissao-comprovativo.md) | `20261204150000_pagamentos_comissao_comprovativo` | 18 |
| 028 | [Avisos do cliente à equipa](028-avisos-do-cliente.md) | `20261208090000_avisos_cliente_enums` e `20261208091000_avisos_cliente` | 19 e 20 |
| 029 | [Caixa de atendimento da equipa](029-conversa-atendimento.md) | `20261210090000_conversa_atendimento` | 21 |
| 030 | [Conversa de atendimento da empresa e e-mails de aviso](030-conversa-atendimento-empresa.md) | `20261211090000_conversa_atendimento_empresa` | 22 |
| 031 | [Sinal da Área do Cliente](031-sinal-do-cliente.md) | `20261214090000_sinal_do_cliente` | 23 |
| 032 | [Pagamento em cash e por TPA](032-pagamento-cash-tpa.md) | `20261217090000_pagamento_tpa_enum` e `20261217091000_pagamento_cash_tpa` | 24 e 25 |

A tabela começa na 011, a primeira migração do período em que dois ramos trabalharam em paralelo. Os documentos
anteriores (001 a 010) não tiveram números repetidos.

## Porque os números 020 a 024 não estão por ordem

O ramo dos painéis da equipa e o do portal do cliente usaram os mesmos números (014 a 018) para migrações
diferentes. A 01/12, a pedido do responsável, os cinco documentos do portal passaram a 020 a 024. Os dos painéis
ficaram como estavam, porque as migrações já aplicadas os citam.

- **Os ficheiros SQL não mudaram.** Uma migração aplicada não se altera: os comentários das migrações do portal
  continuam a dizer «014» a «018» e «ADR-036». Leia-se 020 a 024 e [ADR-042](../adr/ADR-042-portal-do-cliente.md).
- **A 019 ficou com os convites de clientes**, que entraram em `rebuild/hetzner` a 01/12 enquanto a renumeração
  estava a ser feita. Por isso os documentos do portal começam na 020.
- **Próximo número livre: 033.** Quem criar uma migração acrescenta-a a este índice. O teste
  `tests/tooling/doc-numbers.test.ts` falha se dois documentos ficarem com o mesmo número, aqui ou em `docs/adr/`.
