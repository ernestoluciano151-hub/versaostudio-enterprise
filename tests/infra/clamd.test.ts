// Cliente do clamd (src/infra/storage/clamd.ts) contra um clamd falso por TCP: o tempo de espera pela
// resposta depois do fim do envio cresce com o tamanho enviado. Falha 22 de 11/2026 (fase 9, D4): o
// clamd de produção levou 127 s a responder a 1 GB depois do fim do envio e o verificador desistia aos
// 120 s, por isso cada ficheiro de 1 GB falhava a primeira tentativa.
import { type AddressInfo, type Server, type Socket, createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ClamdClient, clamdReplyTimeoutMs } from "@/infra/storage/clamd";

const MiB = 1024 * 1024;
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

/** Lê um INSTREAM inteiro; no bloco de tamanho 0, espera `delayMs` e responde (ou nunca, com null). */
async function fakeClamd(delayMs: number | null): Promise<{ port: number; received: () => number }> {
  let received = 0;
  const server = createServer((socket: Socket) => {
    let buf = Buffer.alloc(0);
    let started = false;
    socket.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (!started) {
        if (buf.byteLength < 10) return;
        expect(buf.subarray(0, 10).toString("latin1")).toBe("zINSTREAM\0");
        buf = buf.subarray(10);
        started = true;
      }
      while (buf.byteLength >= 4) {
        const size = buf.readUInt32BE(0);
        if (size === 0) {
          buf = buf.subarray(4);
          if (delayMs !== null) setTimeout(() => socket.end("stream: OK\0"), delayMs);
          return;
        }
        if (buf.byteLength < 4 + size) return;
        received += size;
        buf = buf.subarray(4 + size);
      }
    });
    socket.on("error", () => undefined);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as AddressInfo).port, received: () => received };
}

async function* bytes(n: number) {
  for (let left = n; left > 0; left -= MiB) yield new Uint8Array(Math.min(MiB, left));
}

describe("clamdReplyTimeoutMs", () => {
  it("sem bytes: só o tempo sem actividade", () => {
    expect(clamdReplyTimeoutMs(0, { idleTimeoutMs: 120_000 })).toBe(120_000);
  });

  it("com os valores de produção, 1 GB tem margem sobre os 127 s medidos (pelo menos o dobro)", () => {
    expect(clamdReplyTimeoutMs(1_000_000_000, {})).toBeGreaterThanOrEqual(2 * 127_300);
  });

  it("2 GB (o maior ficheiro que vai ao clamd) espera no máximo 15 minutos: um clamd preso não prende a fila", () => {
    const t = clamdReplyTimeoutMs(2 * 1024 * MiB, {});
    expect(t).toBeGreaterThanOrEqual(2 * 2 * 127_300);
    expect(t).toBeLessThanOrEqual(15 * 60_000);
  });
});

describe("ClamdClient.scan: espera pela resposta depois do fim do envio", () => {
  it("resposta depois do tempo sem actividade, mas dentro do tempo do tamanho enviado → a resposta conta", async () => {
    const clamd = await fakeClamd(500);
    const client = new ClamdClient({ host: "127.0.0.1", port: clamd.port, idleTimeoutMs: 200, replyMsPerMiB: 600 });
    await expect(client.scan(bytes(MiB))).resolves.toBe("stream: OK");
    expect(clamd.received()).toBe(MiB);
  });

  it("um clamd que nunca responde → clamd_timeout, ao fim do tempo do tamanho enviado", async () => {
    const clamd = await fakeClamd(null);
    const client = new ClamdClient({ host: "127.0.0.1", port: clamd.port, idleTimeoutMs: 100, replyMsPerMiB: 200 });
    const started = Date.now();
    await expect(client.scan(bytes(MiB))).rejects.toMatchObject({ code: "clamd_timeout" });
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(280);
    expect(waited).toBeLessThan(2_000);
  });

  it("sem configuração própria do tempo por MiB, a espera não é só a do tempo sem actividade", async () => {
    const clamd = await fakeClamd(300);
    const client = new ClamdClient({ host: "127.0.0.1", port: clamd.port, idleTimeoutMs: 200 });
    await expect(client.scan(bytes(4 * MiB))).resolves.toBe("stream: OK");
  });
});
