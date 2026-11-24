import { CONTACT_PAGE } from "@/domain/content/pages";
import { SITE } from "@/domain/content/site";
import { OG_SIZE, ogCard } from "../_components/og-card";

// O `openGraph` da página substitui a imagem da página inicial, por isso esta página tem a sua.
export const alt = `${SITE.name} · pedir orçamento`;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function ContactOpengraphImage() {
  return ogCard(CONTACT_PAGE.heading, "Fotografia · Vídeo · Design · Marketing · Luanda");
}
