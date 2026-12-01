// Conteúdo de exemplo da Página Inicial (ADR-036 D4): números, logótipos, portefólio, testemunhos e o episódio do
// podcast só aparecem fora de produção. Em produção, uma secção sem itens reais não aparece (nem o seu link).
// As páginas públicas são estáticas: o valor fica fixo no build.
export const SHOW_EXAMPLES = process.env.NODE_ENV !== "production";
