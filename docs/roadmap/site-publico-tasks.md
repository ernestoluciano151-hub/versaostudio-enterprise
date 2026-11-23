# Site público — plano de tarefas

Proposta: [`site-publico-proposta.md`](site-publico-proposta.md) (D1–D3 aprovadas a 23/11).
**SP-1 fechada:** em produção a 23/11 (`b3bb7a2`), aprovado pelo responsável a 23/11 («Approve both»). SP-1.8 e SP-1.9 continuam com o responsável.
Estados: PENDENTE · EM EXECUÇÃO · CONCLUÍDO · NECESSITA DE APROVAÇÃO.

## SP-1 — Recuperar os endereços antigos ([ADR-029](../adr/ADR-029-site-publico-sp1.md))

| Tarefa | Estado | Critério de aceite |
|---|---|---|
| SP-1.1 Texto do site antigo recuperado do GitHub Pages | CONCLUÍDO | As 5 páginas lidas do `github.io`; o texto em `src/domain/content/` com o mesmo conteúdo |
| SP-1.2 Indexação: `noindex` só no backoffice | CONCLUÍDO | Teste no browser: páginas públicas sem `noindex`, `/admin` com `noindex` |
| SP-1.3 Página inicial e 4 páginas de serviço | CONCLUÍDO | 200; título, descrição, canónico, Open Graph; ligações internas válidas |
| SP-1.4 Redireccionamentos num salto (Nginx e Next) | CONCLUÍDO | Teste no browser e `verify.sh`: 301 directo de todas as variantes; teste que compara as duas listas |
| SP-1.5 `robots.txt`, `sitemap.xml`, imagem Open Graph, JSON-LD | CONCLUÍDO | Sitemap = páginas com rota; robots bloqueia `/admin` e `/api`; JSON-LD sem preços nem números inventados |
| SP-1.6 Testes, mutações, regressão, CI | CONCLUÍDO (unitários 542, depois 543, `test:db` 547, mutações 42/42, Playwright 31/31, CI 6/6) | Unitários, `test:db`, Playwright, mutações, CI verdes |
| SP-1.7 Deploy e prova em produção | CONCLUÍDO (23/11, 20:44 UTC, `b3bb7a2`; `verify.sh` 150/0, R2 19, 0 erros em 10 min) | Depois do deploy do Next 16.4.6 provado; `verify.sh` com as verificações novas |
| SP-1.8 Search Console (responsável) | NECESSITA DE APROVAÇÃO | Domínio verificado, sitemap submetido, dados dos últimos 3 e 16 meses exportados |
| SP-1.9 Revisão do texto (responsável) | NECESSITA DE APROVAÇÃO | O responsável confirma ou corrige o texto, os contactos, a morada e o horário |

## SP-2 a SP-7

Por planear depois do fecho da SP-1 e das decisões D4 a D8.
