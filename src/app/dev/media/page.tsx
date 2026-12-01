// Pré-visualização da média do site (ADR-041). SÓ em desenvolvimento: em produção é 404. Serve para ver e
// testar no browser a fotografia e o vídeo (arranque ao entrar no ecrã, pausa, som) com ficheiros de teste,
// sem depender do R2. Os espaços em branco existem para os vídeos começarem fora do ecrã.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SitePhoto } from "@/app/(public)/_components/media/SitePhoto";
import { SiteVideo } from "@/app/(public)/_components/media/SiteVideo";
import { DEV_MEDIA_BASE, DEV_PHOTO, DEV_VIDEO_A, DEV_VIDEO_B } from "./fixtures";

export const metadata: Metadata = { title: "Média do site (desenvolvimento)", robots: { index: false, follow: false } };

const SPACER = "flex min-h-[120vh] items-center justify-center text-on-surface-variant";

export default function DevMediaPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 px-4 py-10">
      <header className="flex flex-col gap-2">
        <p className="label-caps text-gold">Só em desenvolvimento</p>
        <h1 className="font-display text-3xl font-bold text-cream">Média do site</h1>
        <p className="text-on-surface-variant">Ficheiros de teste. Deslize para ver os vídeos arrancarem e pararem.</p>
      </header>
      <section aria-labelledby="foto-titulo" className="flex flex-col gap-3">
        <h2 id="foto-titulo" className="font-display text-xl font-bold text-cream">Fotografia</h2>
        <SitePhoto photo={DEV_PHOTO} sizes="(min-width: 768px) 768px, 100vw" base={DEV_MEDIA_BASE} className="aspect-[3/2] w-full rounded-2xl" />
      </section>
      <p className={SPACER}>Espaço antes do vídeo A</p>
      <section aria-labelledby="video-a-titulo" className="flex flex-col gap-3">
        <h2 id="video-a-titulo" className="font-display text-xl font-bold text-cream">Vídeo A, com som e vídeo completo</h2>
        <SiteVideo video={DEV_VIDEO_A} base={DEV_MEDIA_BASE} className="aspect-video w-full rounded-2xl" />
      </section>
      <p className={SPACER}>Espaço entre os vídeos</p>
      <section aria-labelledby="video-b-titulo" className="flex flex-col gap-3">
        <h2 id="video-b-titulo" className="font-display text-xl font-bold text-cream">Vídeo B, sem som</h2>
        <SiteVideo video={DEV_VIDEO_B} base={DEV_MEDIA_BASE} className="aspect-video w-full rounded-2xl" />
      </section>
      <p className={SPACER}>Fim</p>
    </main>
  );
}
