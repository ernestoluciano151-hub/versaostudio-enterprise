// Serve os ficheiros de teste da média do site (ADR-043). SÓ em desenvolvimento: em produção é 404, e a pasta
// e2e/ nem sequer entra na imagem. Em produção, a média vem do R2 pelo subdomínio próprio, nunca da aplicação.
// Aceita pedidos parciais (Range), como o R2: o browser precisa deles para repetir e avançar um vídeo.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const ROOT = join(process.cwd(), "e2e", "support", "site-media");
const TYPES: Record<string, string> = { webp: "image/webp", webm: "video/webm", mp4: "video/mp4" };
const SEGMENT = /^[a-z0-9][a-z0-9.-]*$/;

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }): Promise<Response> {
  if (process.env.NODE_ENV === "production") return new Response(null, { status: 404 });
  const { path } = await context.params;
  const type = TYPES[path.at(-1)?.split(".").pop() ?? ""];
  if (!type || path.some((segment) => !SEGMENT.test(segment))) return new Response(null, { status: 404 });

  let data: Buffer;
  try {
    data = await readFile(join(ROOT, ...path));
  } catch {
    return new Response(null, { status: 404 });
  }
  const headers = { "content-type": type, "accept-ranges": "bytes", "cache-control": "no-store" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (!range || (range[1] === "" && range[2] === "")) {
    return new Response(new Uint8Array(data), { headers: { ...headers, "content-length": String(data.length) } });
  }
  const start = range[1] === "" ? Math.max(0, data.length - Number(range[2])) : Number(range[1]);
  const end = range[1] === "" || range[2] === "" ? data.length - 1 : Math.min(Number(range[2]), data.length - 1);
  if (start > end || start >= data.length) return new Response(null, { status: 416, headers: { "content-range": `bytes */${data.length}` } });
  const part = data.subarray(start, end + 1);
  return new Response(new Uint8Array(part), {
    status: 206,
    headers: { ...headers, "content-length": String(part.length), "content-range": `bytes ${start}-${end}/${data.length}` },
  });
}
