import 'server-only';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';

/**
 * Instância única do Prisma Client.
 *
 * `import 'server-only'` é a primeira linha por uma razão: se alguém importar
 * este ficheiro a partir de um componente de cliente, o build falha com uma
 * mensagem clara em vez de enviar a string de ligação da base de dados para o
 * browser. Já aconteceu neste projeto com o `node:crypto` — uma constante
 * importada arrastou o módulo inteiro para o grafo do cliente.
 *
 * O singleton em `globalThis` existe por causa do hot reload em
 * desenvolvimento: sem ele, cada recarga cria um cliente novo e as ligações à
 * base esgotam-se ao fim de algumas dezenas de gravações. Em produção o módulo
 * é avaliado uma vez e o ramo do global nunca é usado.
 */

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient(): PrismaClient {
  const connectionString = process.env['DATABASE_URL'];

  if (connectionString === undefined || connectionString === '') {
    // Falha no arranque, com o nome da variável em falta. O contrário —
    // arrancar e falhar na primeira query — dá um erro de ligação obscuro em
    // runtime, longe da causa.
    throw new Error(
      'DATABASE_URL não está definida. Copiar de .env.example e preencher com ' +
        'a ligação POOLED do Neon (host com "-pooler"). Ver ADR-010 §2.',
    );
  }

  // Adaptador explícito: o Prisma 7 já não abre a ligação sozinho. Usamos a URL
  // pooled porque em runtime somos funções serverless — cada pedido pode ser um
  // processo novo, e sem pooler as ligações da base esgotam-se sob carga.
  // As migrações usam DIRECT_DATABASE_URL e não passam por aqui.
  const adapter = new PrismaPg({ connectionString });

  return new PrismaClient({
    adapter,
    // `query` só em desenvolvimento: em produção inundaria os logs e, pior,
    // registaria valores de parâmetros — que incluem dados de clientes.
    log:
      process.env.NODE_ENV === 'development'
        ? ['query', 'warn', 'error']
        : ['warn', 'error'],
  });
}

export const prisma: PrismaClient = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
