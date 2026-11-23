import { SITE } from "@/domain/content/site";
import { OG_SIZE, ogCard } from "./_components/og-card";

export const alt = `${SITE.name} — Agência de Marketing em Luanda, Angola`;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OpengraphImage() {
  return ogCard("Transformamos Marcas em Referências", "Fotografia · Vídeo · Design · Edição · Marketing");
}
