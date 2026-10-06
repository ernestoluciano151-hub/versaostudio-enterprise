import 'dotenv/config';
import pg from 'pg';

/**
 * VERIFICADOR DE INVARIANTES DA BASE DE DADOS
 *
 * Confirma que as garantias que a arquitetura promete estão mesmo impostas pelo
 * Postgres — e não apenas escritas num documento.
 *
 * Existe porque "a constraint está no ficheiro de migração" e "a constraint
 * rejeita mesmo uma sobreposição" são afirmações diferentes. A segunda é a que
 * interessa, e só se verifica tentando.
 *
 *   npm run db:verificar
 *
 * Usa a ligação DIRECTA. Todas as escritas acontecem dentro de uma transação
 * que termina sempre em ROLLBACK — não deixa uma linha na base, falhe ou não.
 */

const { Client } = pg;

const VERDE = '\x1b[32m';
const VERMELHO = '\x1b[31m';
const AMARELO = '\x1b[33m';
const CINZA = '\x1b[90m';
const FIM = '\x1b[0m';

const resultados = [];

function registar(nome, passou, detalhe = '', aviso = false) {
  resultados.push({ nome, passou, detalhe, aviso });
  const marca = passou ? `${VERDE}✓${FIM}` : aviso ? `${AMARELO}!${FIM}` : `${VERMELHO}✗${FIM}`;
  console.log(`  ${marca} ${nome}${detalhe ? `  ${CINZA}${detalhe}${FIM}` : ''}`);
}

async function main() {
  const connectionString = process.env['DATABASE_URL_UNPOOLED'];
  if (!connectionString) {
    console.error('DATABASE_URL_UNPOOLED não definida. Ver .env.example.');
    process.exit(1);
  }

  const client = new Client({ connectionString });
  await client.connect();

  const { rows: [{ host }] } = await client.query(
    `SELECT inet_server_addr()::text AS host`,
  ).catch(() => ({ rows: [{ host: 'desconhecido' }] }));
  const alvo = connectionString.split('@')[1]?.split('/')[0] ?? host;
  console.log(`\n${CINZA}Base: ${alvo}${FIM}\n`);

  // ── 1. Extensões ──────────────────────────────────────────────────────────
  console.log('Extensões');
  const esperadas = ['btree_gist', 'pg_trgm', 'pgcrypto', 'unaccent'];
  const { rows: exts } = await client.query(
    `SELECT extname, extversion FROM pg_extension WHERE extname = ANY($1)`,
    [esperadas],
  );
  for (const nome of esperadas) {
    const e = exts.find((r) => r.extname === nome);
    registar(nome, Boolean(e), e ? `v${e.extversion}` : 'ausente');
  }

  // ── 2. Constraint de exclusão ─────────────────────────────────────────────
  console.log('\nInvariante #2 — duplo agendamento');
  const { rows: cons } = await client.query(
    `SELECT contype FROM pg_constraint WHERE conname = 'BookingResource_sem_sobreposicao'`,
  );
  registar(
    'a constraint existe e é de exclusão',
    cons[0]?.contype === 'x',
    cons.length === 0 ? 'não encontrada' : `contype = ${cons[0].contype}`,
  );

  // ── 3. Comportamento real ─────────────────────────────────────────────────
  // Quatro casos. O terceiro é o que costuma partir implementações ingénuas.
  await client.query('BEGIN');
  try {
    const agora = new Date().toISOString();
    await client.query(
      `INSERT INTO "Organization" ("id","name","slug","createdAt","updatedAt")
       VALUES ('_v_org','Verificação','_v_org',$1,$1)`,
      [agora],
    );
    await client.query(
      `INSERT INTO "Resource" ("id","organizationId","type","name")
       VALUES ('_v_r1','_v_org','STUDIO','Estúdio 1'),
              ('_v_r2','_v_org','STUDIO','Estúdio 2')`,
    );
    for (const id of ['_v_b1', '_v_b2', '_v_b3']) {
      await client.query(
        `INSERT INTO "Booking"
           ("id","organizationId","reference","scheduledStart","scheduledEnd","createdAt","updatedAt")
         VALUES ($1,'_v_org',$1,$2,$2,$2,$2)`,
        [id, agora],
      );
    }

    const reservar = (booking, recurso, inicio, fim) =>
      client.query(
        `INSERT INTO "BookingResource" ("bookingId","resourceId","periodStart","periodEnd")
         VALUES ($1,$2,$3,$4)`,
        [booking, recurso, inicio, fim],
      );

    const D = (h) => `2026-10-10T${h}:00:00+01:00`;

    await reservar('_v_b1', '_v_r1', D('09'), D('12'));
    registar('reserva inicial 09:00–12:00 aceite', true);

    // 1. Sobreposição no mesmo recurso → tem de ser rejeitada.
    let rejeitou = false;
    await client.query('SAVEPOINT s1');
    try {
      await reservar('_v_b2', '_v_r1', D('11'), D('14'));
    } catch (erro) {
      rejeitou = erro.code === '23P01'; // exclusion_violation
    }
    await client.query('ROLLBACK TO SAVEPOINT s1');
    registar(
      'sobreposição no mesmo recurso é REJEITADA',
      rejeitou,
      rejeitou ? '' : 'ACEITOU — o duplo agendamento é possível',
    );

    // 2. Mesma hora, recurso diferente → tem de passar.
    let aceitou = false;
    await client.query('SAVEPOINT s2');
    try {
      await reservar('_v_b2', '_v_r2', D('11'), D('14'));
      aceitou = true;
    } catch { /* falhou */ }
    await client.query('ROLLBACK TO SAVEPOINT s2');
    registar('outro recurso à mesma hora é aceite', aceitou);

    // 3. Sessão encostada ao fim da anterior → tem de passar.
    //    tstzrange é [): 12:00 a seguir a 09:00–12:00 NÃO é sobreposição.
    //    Se isto falhar, a agenda perde metade da capacidade do estúdio.
    let encostada = false;
    await client.query('SAVEPOINT s3');
    try {
      await reservar('_v_b3', '_v_r1', D('12'), D('15'));
      encostada = true;
    } catch { /* falhou */ }
    await client.query('ROLLBACK TO SAVEPOINT s3');
    registar(
      'sessão encostada (12:00 após 09:00–12:00) é aceite',
      encostada,
      encostada ? '' : 'REJEITOU — metade da capacidade perdida',
    );
  } finally {
    await client.query('ROLLBACK');
  }

  // ── 4. Append-only ────────────────────────────────────────────────────────
  //
  // Verifica os privilégios do PAPEL APLICACIONAL, não os de quem corre este
  // script. É uma distinção que importa: as migrações correm como dono da base,
  // e um dono tem sempre todos os privilégios sobre o que possui. Medir o dono
  // dir-nos-ia apenas que ele é dono — nunca se o livro-razão está protegido de
  // quem serve os pedidos.
  //
  // Qualquer tabela append-only acrescentada no futuro tem de entrar nesta
  // lista, e a migração que a criar tem de incluir o REVOKE para este papel.
  // Ver docs/migrations/002-papel-aplicacional.md §3.
  const APPEND_ONLY = ['AuditLog', 'AuthEvent', 'LedgerEntry'];
  const PAPEL_APP = 'versaostudio_app';

  console.log('\nAppend-only — livro-razão e auditoria');
  const { rows: [{ existe }] } = await client.query(
    `SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname = $1) AS existe`,
    [PAPEL_APP],
  );

  let appendOnlyImposto = false;
  if (!existe) {
    registar(
      `o papel ${PAPEL_APP} existe`,
      false,
      'ausente — a aplicação liga como dono da base',
      true,
    );
  } else {
    const { rows: privs } = await client.query(
      `SELECT relname,
              has_table_privilege($1, oid, 'UPDATE') AS update,
              has_table_privilege($1, oid, 'DELETE') AS delete,
              has_table_privilege($1, oid, 'INSERT') AS insert,
              has_table_privilege($1, oid, 'SELECT') AS select
       FROM pg_class
       WHERE relname = ANY($2)
       ORDER BY relname`,
      [PAPEL_APP, APPEND_ONLY],
    );
    appendOnlyImposto = true;
    for (const t of privs) {
      const protegida = !t.update && !t.delete;
      // Append-only não é "sem acesso": tem de continuar a poder escrever
      // entradas novas e a lê-las. Só não pode reescrever o passado.
      const utilizavel = t.insert && t.select;
      if (!protegida || !utilizavel) appendOnlyImposto = false;
      registar(
        `${t.relname} aceita INSERT/SELECT e recusa UPDATE/DELETE`,
        protegida && utilizavel,
        protegida
          ? utilizavel ? '' : 'sem INSERT ou SELECT — a aplicação não consegue registar'
          : `${PAPEL_APP} ainda pode alterar ou apagar`,
        true,
      );
    }
  }

  await client.end();

  // ── Veredicto ─────────────────────────────────────────────────────────────
  const falhas = resultados.filter((r) => !r.passou && !r.aviso);

  console.log('');
  if (falhas.length > 0) {
    console.log(`${VERMELHO}${falhas.length} invariante(s) por impor.${FIM}`);
  } else {
    console.log(`${VERDE}Invariantes estruturais impostos pela base de dados.${FIM}`);
  }

  if (!appendOnlyImposto) {
    console.log(
      `\n${AMARELO}AVISO — append-only não está imposto.${FIM}\n` +
        `Sem um papel aplicacional sem posse das tabelas, os REVOKE não produzem\n` +
        `efeito: um dono não pode revogar privilégios a si próprio.\n` +
        `O livro-razão e a auditoria ficam editáveis — a imutabilidade é uma\n` +
        `convenção que o código respeita, não uma garantia que a base impõe.\n` +
        `Correção: docs/migrations/002-papel-aplicacional.md`,
    );
  }

  process.exit(falhas.length > 0 ? 1 : 0);
}

main().catch((erro) => {
  console.error(`\n${VERMELHO}Falhou:${FIM}`, erro.message);
  process.exit(1);
});
