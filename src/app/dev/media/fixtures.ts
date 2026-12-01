// Peças de teste da média do site (ADR-041). SÓ para a página de desenvolvimento e para os testes no browser:
// nunca entram no catálogo real. Os ficheiros estão em e2e/support/site-media, fora da imagem de produção.
// São WebM porque o Chromium dos testes não lê H.264; o catálogo real só aceita MP4.
import type { PhotoMedia, VideoMedia } from "@/domain/content/media";

/** Onde a rota de desenvolvimento serve os ficheiros de teste. */
export const DEV_MEDIA_BASE = "/dev/media/ficheiro";

export const DEV_PHOTO: PhotoMedia = {
  kind: "photo", id: "dev-foto", alt: "Fotografia de teste: um gradiente de cores", origin: "studio", width: 1600, height: 1066,
  variants: [
    { width: 480, file: "site/dev-foto/w480-00000000c480.webp", bytes: 2262 },
    { width: 960, file: "site/dev-foto/w960-00000000c960.webp", bytes: 11190 },
    { width: 1600, file: "site/dev-foto/w1600-00000000c1600.webp", bytes: 10866 },
  ],
};

export const DEV_VIDEO_A: VideoMedia = {
  kind: "video", id: "dev-video-a", alt: "Vídeo de teste A: padrão de cores em movimento", origin: "studio", width: 640, height: 360,
  seconds: 4, sound: true,
  poster: { file: "site/dev-video-a/poster-00000000a004.webp", bytes: 7484 },
  mobile: { file: "site/dev-video-a/mobile-00000000a002.webm", bytes: 39271 },
  desktop: { file: "site/dev-video-a/desktop-00000000a001.webm", bytes: 68799 },
  full: { file: "site/dev-video-a/full-00000000a003.webm", bytes: 102829, seconds: 6 },
};

export const DEV_VIDEO_B: VideoMedia = {
  kind: "video", id: "dev-video-b", alt: "Vídeo de teste B: barras de cor, sem som", origin: "studio", width: 640, height: 360,
  seconds: 4, sound: false,
  poster: { file: "site/dev-video-b/poster-00000000b003.webp", bytes: 1394 },
  mobile: { file: "site/dev-video-b/mobile-00000000b002.webm", bytes: 6318 },
  desktop: { file: "site/dev-video-b/desktop-00000000b001.webm", bytes: 9168 },
};
