import { connect, type Socket } from "node:net";
import type { VirusScanner } from "@/application/storage/ports";

// Cliente do clamd por TCP (protocolo em docs.clamav.net/manual/Usage/ClamdProtocol.html). Comandos
// com o prefixo «z» (terminados em NUL). INSTREAM: blocos de <4 bytes de tamanho, big-endian><dados>,
// terminados por um bloco de tamanho 0. O clamd escreve o stream num ficheiro temporário dele
// (TemporaryDirectory) e responde «stream: OK» ou «stream: <assinatura> FOUND». Se o stream passar
// o StreamMaxLength, responde «INSTREAM size limit exceeded. ERROR» e fecha a ligação a meio.
//
// Sem dependências: só node:net. Os bytes não passam pelo disco deste processo.

export interface ClamdConfig {
  readonly host: string;
  readonly port: number;
  /** Sem resposta nem progresso durante este tempo: falha (o ficheiro volta à fila). */
  readonly idleTimeoutMs?: number;
  /**
   * Depois do fim do envio o clamd analisa sem escrever nada: a espera pela resposta soma este tempo
   * por MiB enviado ao `idleTimeoutMs`. Medido em produção a 22/11/2026: 127 s para 1 GB (≈ 133 ms por
   * MiB); 250 dá quase o dobro de margem, e 2 GB esperam no máximo cerca de 10,5 minutos.
   */
  readonly replyMsPerMiB?: number;
}

const IDLE_TIMEOUT_MS = 120_000;
const REPLY_MS_PER_MIB = 250;

/** Quanto esperar pela resposta do clamd depois de enviar `bytesSent` bytes (o bloco final incluído). */
export function clamdReplyTimeoutMs(bytesSent: number, config: Pick<ClamdConfig, "idleTimeoutMs" | "replyMsPerMiB">): number {
  const idle = config.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  return idle + Math.ceil((bytesSent / (1024 * 1024)) * (config.replyMsPerMiB ?? REPLY_MS_PER_MIB));
}

/** Tamanho de cada bloco enviado (muito abaixo do StreamMaxLength). */
const CHUNK = 256 * 1024;

export class ClamdError extends Error {
  constructor(readonly code: "clamd_unavailable" | "clamd_timeout" | "clamd_protocol", message: string) {
    super(message);
    this.name = "ClamdError";
  }
}

export class ClamdClient implements VirusScanner {
  constructor(private readonly config: ClamdConfig) {}

  /** «PONG» se o clamd estiver a responder. */
  ping(): Promise<string> {
    return this.command("PING");
  }

  /** «ClamAV 1.4.7/27830/Thu Nov 19 08:25:02 2026»: versão, versão da base e data das assinaturas. */
  version(): Promise<string> {
    return this.command("VERSION");
  }

  private open(): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const socket = connect(this.config.port, this.config.host);
      socket.setTimeout(this.config.idleTimeoutMs ?? IDLE_TIMEOUT_MS);
      socket.once("connect", () => resolve(socket));
      socket.once("error", (e: NodeJS.ErrnoException) => reject(new ClamdError("clamd_unavailable", `clamd indisponível (${e.code ?? "erro"})`)));
    });
  }

  private reply(socket: Socket): Promise<string> {
    return new Promise((resolve, reject) => {
      let out = "";
      socket.on("data", (d: Buffer) => {
        out += d.toString("utf8");
        if (out.length > 4096) socket.destroy(new ClamdError("clamd_protocol", "resposta do clamd demasiado longa"));
      });
      socket.once("timeout", () => socket.destroy(new ClamdError("clamd_timeout", "o clamd não respondeu a tempo")));
      // O clamd responde e fecha a ligação a meio de um envio (limite do stream): a escrita seguinte dá
      // EPIPE/ECONNRESET. Se a resposta já chegou, é ela que conta.
      socket.once("error", (e) => {
        if (out && !(e instanceof ClamdError)) return resolve(out.replace(/\0+$/, "").trim());
        reject(e instanceof ClamdError ? e : new ClamdError("clamd_unavailable", "ligação ao clamd interrompida"));
      });
      socket.once("close", () => (out ? resolve(out.replace(/\0+$/, "").trim()) : reject(new ClamdError("clamd_protocol", "o clamd fechou sem responder"))));
    });
  }

  private async command(name: "PING" | "VERSION"): Promise<string> {
    const socket = await this.open();
    const reply = this.reply(socket);
    // Sem fechar o envio: o clamd responde e fecha ele a ligação.
    socket.write(`z${name}\0`);
    return reply;
  }

  /**
   * Envia o stream ao clamd e devolve a resposta. Pára de ler a origem assim que o clamd responde
   * (por exemplo, limite do stream): quem chama sabe pelo resultado que a leitura não chegou ao fim.
   */
  async scan(chunks: AsyncIterable<Uint8Array>): Promise<string> {
    const socket = await this.open();
    const reply = this.reply(socket);
    let answered = false;
    let sent = 0;
    reply.then(() => { answered = true; }, () => { answered = true; });

    const write = (data: Uint8Array): Promise<void> =>
      new Promise((resolve, reject) => {
        if (socket.destroyed || answered) return resolve();
        socket.write(data, (error) => (error && !answered ? reject(new ClamdError("clamd_unavailable", "escrita no clamd falhou")) : resolve()));
      });

    try {
      await write(Buffer.from("zINSTREAM\0"));
      for await (const chunk of chunks) {
        for (let offset = 0; offset < chunk.byteLength && !answered; offset += CHUNK) {
          const part = chunk.subarray(offset, Math.min(offset + CHUNK, chunk.byteLength));
          const size = Buffer.alloc(4);
          size.writeUInt32BE(part.byteLength);
          await write(size);
          await write(part);
          sent += part.byteLength;
        }
        if (answered) break;
      }
      if (!answered) {
        // A partir daqui o clamd fica calado até ter a resposta: o tempo sem actividade passa a ser o
        // do tamanho enviado (falha de 22/11/2026: 127 s para 1 GB contra 120 s de espera).
        socket.setTimeout(clamdReplyTimeoutMs(sent, this.config));
        await write(Buffer.alloc(4));
      }
    } catch (error) {
      // A escrita falhou: o clamd pode ter respondido e fechado (limite do stream) antes de a resposta
      // ser lida. Esperar pelo fecho da ligação; se a resposta chegou, é ela que conta.
      if (!socket.destroyed) socket.end();
      try {
        return await reply;
      } catch {
        throw error;
      }
    }
    return reply;
  }
}
