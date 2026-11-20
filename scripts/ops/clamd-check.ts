// Verificação do antivírus para o verify.sh e o monitor.sh (fase 8, ADR-022). Corre dentro do
// contentor file-scanner (`docker compose exec file-scanner node dist/ops/clamd-check.mjs`):
//   1. PING → PONG;
//   2. VERSION → idade das assinaturas (data da base diária);
//   3. o EICAR, enviado só ao clamd (nunca ao R2 nem à base), tem de ser detectado.
// Imprime uma linha «clamd: ok, assinaturas de <data> (<n> h)». Saída: 0 ok · 1 assinaturas com
// mais de 3 dias · 2 o clamd não responde ou não detecta o EICAR.
import { ClamdClient } from "@/infra/storage/clamd";
import { parseClamdReply } from "@/domain/storage/scan";

const MAX_AGE_HOURS = 72;
const host = process.env.CLAMD_HOST ?? "clamav";
const port = Number(process.env.CLAMD_PORT ?? "3310");

// Montado aqui, em dois pedaços, para nenhum antivírus apanhar este ficheiro.
const EICAR = Buffer.from(["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""), "latin1");

async function* once(b: Uint8Array) {
  yield b;
}

try {
  const clamd = new ClamdClient({ host, port, idleTimeoutMs: 30_000 });
  if ((await clamd.ping()) !== "PONG") throw new Error("PING sem PONG");
  const version = await clamd.version();
  const verdict = parseClamdReply(await clamd.scan(once(EICAR)));
  if (verdict.kind !== "infected") throw new Error(`o EICAR não foi detectado (${verdict.kind})`);
  const date = version.split("/")[2];
  const when = date ? new Date(`${date} UTC`) : null;
  if (!when || Number.isNaN(when.getTime())) {
    console.log(`clamd: ok, EICAR detectado; assinaturas sem data (${version.slice(0, 40)})`);
    process.exit(1);
  }
  const hours = Math.floor((Date.now() - when.getTime()) / 3_600_000);
  console.log(`clamd: ok, EICAR detectado; assinaturas de ${when.toISOString().slice(0, 16)}Z (${hours} h)`);
  process.exit(hours > MAX_AGE_HOURS ? 1 : 0);
} catch (error) {
  console.log(`clamd: FALHA — ${error instanceof Error ? error.message.slice(0, 200) : "erro"}`);
  process.exit(2);
}
