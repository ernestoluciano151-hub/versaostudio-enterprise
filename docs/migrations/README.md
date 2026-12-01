# Documentos das migrações

Um documento por migração. **O número é só um identificador:** a ordem em que as migrações correm é a do carimbo
no nome da pasta em `prisma/migrations/`, e é a coluna «Ordem» desta tabela.

| N.º | Documento | Pasta em `prisma/migrations/` | Ordem |
|---|---|---|---|
| 011 | [Painéis da equipa](011-paineis-equipa.md) | `20261125180000_paineis_equipa` | 1 |
| 012 | [Notificações da equipa](012-notificacoes-equipa.md) | `20261125210000_notificacoes_equipa` | 2 |
| 013 | [Produção](013-producao.md) | `20261126090000_producao` | 3 |
| 019 | [NIF e faixa de orçamento no pedido](019-lead-nif-orcamento.md) | `20261126120000_lead_nif_orcamento` | 4 |
| 014 | [Negócio](014-negocio.md) | `20261126150000_negocio` | 5 |
| 020 | [Convites da Área do Cliente](020-convite-cliente.md) | `20261126180000_convite_cliente` | 6 |
| 021 | [Dados da Área do Cliente](021-dados-portal.md) | `20261126200000_dados_portal` | 7 |
| 022 | [Resposta do cliente a uma proposta](022-resposta-proposta.md) | `20261126220000_resposta_proposta` | 8 |
| 015 | [Fluxo entre painéis](015-fluxo.md) | `20261127090000_fluxo` | 9 |
| 016 | [Actualização automática](016-tempo-real.md) | `20261128090000_tempo_real` | 10 |
| 017 | [Salários](017-salarios.md) | `20261129090000_salarios` | 11 |
| 023 | [Permissões do portal](023-permissoes-portal.md) | `20261129120000_permissoes_portal` | 12 |
| 018 | [Papéis unificados](018-papeis-unificados.md) | `20261130090000_papeis_unificados` | 13 |

A tabela começa na 011, a primeira migração do período em que dois ramos trabalharam em paralelo. Os documentos
anteriores (001 a 010) não tiveram números repetidos.

## Porque os números 019 a 023 não estão por ordem

O ramo dos painéis da equipa e o do portal do cliente usaram os mesmos números (014 a 018) para migrações
diferentes. A 01/12, a pedido do responsável, os cinco documentos do portal passaram a 019 a 023. Os dos painéis
ficaram como estavam, porque as migrações já aplicadas os citam.

- **Os ficheiros SQL não mudaram.** Uma migração aplicada não se altera: os comentários das migrações do portal
  continuam a dizer «014» a «018» e «ADR-036». Leia-se 019 a 023 e [ADR-042](../adr/ADR-042-portal-do-cliente.md).
- **Próximo número livre: 024.** Quem criar uma migração confirma primeiro este índice, incluindo nos ramos por
  juntar.
