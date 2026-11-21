// Avaliação da D7 da fase 9 (ADR-026 §4): uma imagem do ClamAV lê o EICAR dentro de um ZIP64? Sobe um
// clamd descartável com a imagem dada, o clamd.conf de produção com os limites dos testes e uma base de
// assinaturas só com o EICAR (como o test:db), envia cada variante de ZIP64 por INSTREAM e imprime a
// resposta. Só avalia: nada muda em produção sem uma decisão própria. Corre directamente no Node.
//
//   node scripts/qa/clamav-zip64-probe.ts clamav/clamav:1.5.4_base-debian13-slim@sha256:…
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ZipItem, ZipOptions } from "../../tests/zip-builders";

const root = new URL("../../", import.meta.url);
const { buildZip } = (await import(new URL("tests/zip-builders.ts", root).href)) as { buildZip: (items: readonly ZipItem[], o?: ZipOptions) => Buffer };
const { TEST_CLAMD_LIMITS } = (await import(new URL("tests/clamd-test-limits.ts", root).href)) as { TEST_CLAMD_LIMITS: Record<string, string> };

const image = process.argv[2];
if (!image || !/^clamav\/clamav:[\w.-]+@sha256:[0-9a-f]{64}$/.test(image)) {
  throw new Error("uso: node scripts/qa/clamav-zip64-probe.ts clamav/clamav:<tag>@sha256:<digest> (fixa por digest)");
}

const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*", "latin1");
let conf = readFileSync(new URL("deploy/clamav/clamd.conf", root), "utf8");
for (const [key, value] of Object.entries(TEST_CLAMD_LIMITS)) conf = conf.replace(new RegExp(`^${key} .*$`, "m"), `${key} ${value}`);

const dir = mkdtempSync(join(tmpdir(), "vs-clamprobe-"));
execFileSync("mkdir", ["-p", join(dir, "db")]);
writeFileSync(join(dir, "clamd.conf"), conf);
writeFileSync(join(dir, "db", "test.hdb"), `${createHash("md5").update(eicar).digest("hex")}:${eicar.length}:Eicar-Test-Signature\n`);
const name = `vs-clamprobe-${process.pid}`;
const docker = (args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();

function instream(port: number, body: Buffer | null): Promise<string> {
  return new Promise((resolve) => {
    const s = connect(port, "127.0.0.1");
    let out = "";
    s.on("data", (d) => { out += d.toString(); });
    s.on("end", () => resolve(out.replace(/\0+$/, "").trim()));
    s.on("error", () => resolve(""));
    if (body === null) {
      s.write("zPING\0");
      return;
    }
    s.write("zINSTREAM\0");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    s.write(Buffer.concat([len, body, Buffer.alloc(4)]));
  });
}

try {
  docker(["run", "-d", "--rm", "--name", name, "-p", "127.0.0.1::3310", "--tmpfs", "/scantmp:uid=1000,gid=1000",
    "-v", `${join(dir, "db")}:/var/lib/clamav`, "-v", `${join(dir, "clamd.conf")}:/etc/clamav/clamd.conf:ro`, image, "clamd", "--foreground"]);
  const port = Number(docker(["port", name, "3310/tcp"]).split(":").pop());
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    up = (await instream(port, null)).startsWith("PONG");
    if (!up) await sleep(500);
  }
  if (!up) throw new Error("o clamd não arrancou");
  const version = docker(["exec", name, "clamd", "--version"]);
  const virus = [{ name: "eicar.txt", data: eicar }];
  const variants: [string, ZipOptions][] = [
    ["ZIP normal (controlo)", {}],
    ["ZIP64 no cabeçalho local", { local64: true }],
    ["ZIP64 no directório central", { cd64: true }],
    ["ZIP64 no fim do directório", { eocd64: true }],
    ["ZIP64 completo (Info-ZIP em fluxo)", { local64: true, cd64: true, eocd64: true }],
  ];
  console.log(`Imagem: ${image}\nVersão: ${version}\n`);
  let detected = 0;
  for (const [label, o] of variants) {
    const reply = await instream(port, buildZip(virus, o));
    const found = /Eicar-Test-Signature.* FOUND/.test(reply);
    if (found && Object.keys(o).length > 0) detected++;
    console.log(`${found ? "VÊ   " : "NÃO VÊ"}  ${label}: ${reply}`);
  }
  console.log(`\n${detected}/${variants.length - 1} variantes ZIP64 com o EICAR detectado`);
} finally {
  execFileSync("docker", ["rm", "-f", name], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
}
