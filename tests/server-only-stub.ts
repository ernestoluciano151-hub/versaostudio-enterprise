// Substitui o pacote server-only nos testes (vitest.config.ts e vitest.db.config.ts). Fica fora de
// tests/db porque essa pasta não entra na imagem Docker e os testes unitários correm lá dentro.
export {};
