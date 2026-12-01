// Prepara uma fotografia ou um vídeo para o site público (ADR-041 D3 a D5).
//
//   node scripts/site-media/prepare.ts --id estudio-luanda --alt "O estúdio da Versão Digital em Luanda" \
//     --origin studio --out ~/Desktop/media-site original.jpg
//
// Opções: --origin studio|client-work · --authorization <referência> (obrigatória em client-work) ·
//         --start <segundos> (onde começa o excerto do vídeo) · --full (gera também o vídeo completo em 720p).
//
// Escreve em <out>/site/<id>/ os ficheiros com o nome final (variante e hash do conteúdo) e mostra a entrada
// para colar em src/domain/content/media.ts. A pasta `site` é a que o responsável arrasta para o bucket
// `versaostudio-site` no painel da Cloudflare. Tira os metadados (EXIF, GPS) de todos os ficheiros.
//
// Precisa do ffmpeg e do ffprobe no PATH (com libx264, libwebp e aac). Corre directamente no Node 24, sem
// dependências. Não tem nem pede credenciais: não envia nada para lado nenhum.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Os mesmos limites de src/domain/content/media.ts. Um teste compara-os. */
export const LIMITS = {
  photoWidths: [480, 960, 1600],
  photoBytes: 250_000,
  posterBytes: 150_000,
  clipSeconds: 30,
  clipMobileBytes: 3_000_000,
  clipDesktopBytes: 12_000_000,
  fullBytes: 120_000_000,
} as const;

export type Origin = "studio" | "client-work";
export interface Options {
  id: string;
  alt: string;
  origin: Origin;
  authorization?: string;
  start: number;
  full: boolean;
  out: string;
  input: string;
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Lê os argumentos. Lança com uma frase que diz o que falta. */
export function parseArgs(argv: readonly string[]): Options {
  const flags = new Map<string, string>();
  const rest: string[] = [];
  let full = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--full") full = true;
    else if (arg.startsWith("--")) {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Falta o valor de ${arg}`);
      flags.set(arg.slice(2), value);
    } else rest.push(arg);
  }
  const need = (name: string) => {
    const v = flags.get(name)?.trim();
    if (!v) throw new Error(`Falta --${name}`);
    return v;
  };
  const id = need("id");
  if (!ID.test(id)) throw new Error("--id: só minúsculas, números e hífenes");
  const origin = need("origin");
  if (origin !== "studio" && origin !== "client-work") throw new Error("--origin: studio ou client-work");
  const authorization = flags.get("authorization")?.trim() || undefined;
  if (origin === "client-work" && !authorization) throw new Error("Trabalho de cliente: falta --authorization com a referência da autorização escrita");
  const start = Number(flags.get("start") ?? "0");
  if (!Number.isFinite(start) || start < 0) throw new Error("--start: segundos, a partir de 0");
  if (rest.length !== 1) throw new Error("Indique um ficheiro de origem (e só um)");
  return { id, alt: need("alt"), origin, authorization, start, full, out: need("out").replace(/^~(?=\/|$)/, homedir()), input: rest[0]! };
}

/** As larguras a gerar: a de 480 sempre; as maiores só se o original as tiver. */
export function photoWidthsFor(sourceWidth: number): number[] {
  if (sourceWidth < LIMITS.photoWidths[0]) throw new Error(`A fotografia tem ${sourceWidth} px de largura; o mínimo é ${LIMITS.photoWidths[0]}`);
  return LIMITS.photoWidths.filter((w) => w <= sourceWidth);
}

const STRIP = ["-map_metadata", "-1", "-map_chapters", "-1"];

export function photoArgs(input: string, width: number, quality: number, output: string): string[] {
  return ["-y", "-i", input, "-vf", `scale=${width}:-2`, "-frames:v", "1", ...STRIP, "-c:v", "libwebp", "-quality", String(quality), output];
}

export function posterArgs(input: string, at: number, quality: number, output: string): string[] {
  return ["-y", "-ss", String(at), "-i", input, "-vf", "scale='min(960,iw)':-2", "-frames:v", "1", ...STRIP, "-c:v", "libwebp", "-quality", String(quality), output];
}

export type VideoVariant = "mobile" | "desktop" | "full";
const VIDEO: Record<VideoVariant, { side: number; rate: string; max: string; buffer: string; audio: string }> = {
  mobile: { side: 480, rate: "560k", max: "640k", buffer: "1280k", audio: "64k" },
  desktop: { side: 1080, rate: "2700k", max: "3000k", buffer: "6000k", audio: "128k" },
  full: { side: 720, rate: "1800k", max: "2200k", buffer: "4400k", audio: "128k" },
};

/** H.264 e AAC num MP4 que começa a tocar antes de descarregar tudo. Nunca aumenta o vídeo de origem. */
export function videoArgs(input: string, variant: VideoVariant, cut: { start: number; seconds?: number }, sound: boolean, output: string): string[] {
  const v = VIDEO[variant];
  const scale = `scale=w='if(gt(iw,ih),-2,min(${v.side},iw))':h='if(gt(iw,ih),min(${v.side},ih),-2)'`;
  return [
    "-y", "-ss", String(cut.start), "-i", input, ...(cut.seconds === undefined ? [] : ["-t", String(cut.seconds)]),
    "-vf", scale, "-fpsmax", "30", ...STRIP,
    "-c:v", "libx264", "-preset", "slow", "-profile:v", "high", "-pix_fmt", "yuv420p", "-b:v", v.rate, "-maxrate", v.max, "-bufsize", v.buffer,
    ...(sound ? ["-c:a", "aac", "-b:a", v.audio, "-ac", "2"] : ["-an"]),
    "-movflags", "+faststart", output,
  ];
}

/** Nome final: variante e os primeiros 12 caracteres do SHA-256 do conteúdo. */
export function hashedName(variant: string, sha256: string, ext: "webp" | "mp4"): string {
  return `${variant}-${sha256.slice(0, 12)}.${ext}`;
}

export interface Prepared { file: string; bytes: number }
export type Entry =
  | { kind: "photo"; id: string; alt: string; origin: Origin; authorization?: string; width: number; height: number; variants: (Prepared & { width: number })[] }
  | { kind: "video"; id: string; alt: string; origin: Origin; authorization?: string; width: number; height: number; seconds: number; sound: boolean;
      poster: Prepared; mobile: Prepared; desktop: Prepared; full?: Prepared & { seconds: number } };

/** A entrada do catálogo, pronta a colar em SITE_MEDIA. */
export function catalogEntry(e: Entry): string {
  const file = (p: Prepared) => `file: ${JSON.stringify(p.file)}, bytes: ${p.bytes}`;
  const head = [
    `kind: ${JSON.stringify(e.kind)}`, `id: ${JSON.stringify(e.id)}`, `alt: ${JSON.stringify(e.alt)}`, `origin: ${JSON.stringify(e.origin)}`,
    ...(e.authorization ? [`authorization: ${JSON.stringify(e.authorization)}`] : []),
    `width: ${e.width}`, `height: ${e.height}`,
  ];
  const body = e.kind === "photo"
    ? [`variants: [\n${e.variants.map((v) => `      { width: ${v.width}, ${file(v)} },`).join("\n")}\n    ]`]
    : [
        `seconds: ${e.seconds}`, `sound: ${e.sound}`, `poster: { ${file(e.poster)} }`, `mobile: { ${file(e.mobile)} }`, `desktop: { ${file(e.desktop)} }`,
        ...(e.full ? [`full: { ${file(e.full)}, seconds: ${e.full.seconds} }`] : []),
      ];
  return `  {\n${[...head, ...body].map((l) => `    ${l},`).join("\n")}\n  },`;
}

// ── Daqui para baixo: ffmpeg e ficheiros ─────────────────────────────────────────────────────────────────

function run(cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`${cmd} não arrancou: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} falhou:\n${r.stderr.split("\n").slice(-8).join("\n")}`);
  return r.stdout;
}

interface Probe { image: boolean; width: number; height: number; seconds: number; sound: boolean }

function probe(file: string): Probe {
  const data = JSON.parse(run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file])) as {
    format?: { format_name?: string; duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number; side_data_list?: { rotation?: number }[] }[];
  };
  const video = data.streams?.find((s) => s.codec_type === "video");
  if (!video?.width || !video.height) throw new Error("O ficheiro não tem imagem");
  const turned = Math.abs(video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
  const name = data.format?.format_name ?? "";
  return {
    image: name.includes("image2") || name.endsWith("_pipe"),
    width: turned ? video.height : video.width,
    height: turned ? video.width : video.height,
    seconds: Number(data.format?.duration ?? "0"),
    sound: data.streams?.some((s) => s.codec_type === "audio") ?? false,
  };
}

/** Dá o nome final ao ficheiro e devolve o caminho no bucket e o tamanho. */
function finish(dir: string, id: string, temp: string, variant: string, ext: "webp" | "mp4", maxBytes: number): Prepared {
  const path = join(dir, temp);
  const bytes = statSync(path).size;
  if (bytes > maxBytes) throw new Error(`${variant}: ${bytes} bytes, acima do máximo de ${maxBytes}`);
  const name = hashedName(variant, createHash("sha256").update(readFileSync(path)).digest("hex"), ext);
  renameSync(path, join(dir, name));
  return { file: `site/${id}/${name}`, bytes };
}

/** Gera um WebP, baixando a qualidade até caber no limite. */
function webp(dir: string, temp: string, maxBytes: number, args: (quality: number, output: string) => string[]): void {
  for (let quality = 82; quality >= 40; quality -= 6) {
    run("ffmpeg", ["-v", "error", ...args(quality, join(dir, temp))]);
    if (statSync(join(dir, temp)).size <= maxBytes) return;
  }
  throw new Error(`Não coube em ${maxBytes} bytes, mesmo com a qualidade mínima`);
}

export function prepare(o: Options): Entry {
  const source = probe(o.input);
  const dir = resolve(o.out, "site", o.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const base = { id: o.id, alt: o.alt, origin: o.origin, authorization: o.authorization };

  if (source.image) {
    const variants = photoWidthsFor(source.width).map((width) => {
      webp(dir, "tmp.webp", LIMITS.photoBytes, (q, out) => photoArgs(o.input, width, q, out));
      return { width, ...finish(dir, o.id, "tmp.webp", `w${width}`, "webp", LIMITS.photoBytes) };
    });
    return { kind: "photo", ...base, width: source.width, height: source.height, variants };
  }

  const seconds = Math.min(LIMITS.clipSeconds, Math.floor((source.seconds - o.start) * 10) / 10);
  if (!(seconds > 0)) throw new Error("--start fica depois do fim do vídeo");
  const cut = { start: o.start, seconds };
  webp(dir, "tmp.webp", LIMITS.posterBytes, (q, out) => posterArgs(o.input, o.start + Math.min(1, seconds / 2), q, out));
  const poster = finish(dir, o.id, "tmp.webp", "poster", "webp", LIMITS.posterBytes);
  const encode = (variant: VideoVariant, part: { start: number; seconds?: number }, maxBytes: number) => {
    run("ffmpeg", ["-v", "error", ...videoArgs(o.input, variant, part, source.sound, join(dir, "tmp.mp4"))]);
    return finish(dir, o.id, "tmp.mp4", variant, "mp4", maxBytes);
  };
  const mobile = encode("mobile", cut, LIMITS.clipMobileBytes);
  const desktop = encode("desktop", cut, LIMITS.clipDesktopBytes);
  const full = o.full ? { ...encode("full", { start: 0 }, LIMITS.fullBytes), seconds: Math.round(source.seconds) } : undefined;
  return { kind: "video", ...base, width: source.width, height: source.height, seconds, sound: source.sound, poster, mobile, desktop, full };
}

function main(): void {
  try {
    const options = parseArgs(process.argv.slice(2));
    const entry = prepare(options);
    console.log(`\nFicheiros em ${resolve(options.out, "site", options.id)}`);
    console.log("Confirme a orientação e o enquadramento antes de enviar.\n");
    console.log("Entrada para SITE_MEDIA (src/domain/content/media.ts):\n");
    console.log(catalogEntry(entry));
    if (entry.kind === "video" && !entry.full && !options.full) console.log("\nSem vídeo completo. Para o gerar, repita com --full.");
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

if (import.meta.main) main();
