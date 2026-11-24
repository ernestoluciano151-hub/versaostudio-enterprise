import { SITE } from "@/domain/content/site";
import { OG_SIZE, ogCard } from "./_components/og-card";

export const alt = `${SITE.name}, agência de marketing em Luanda, Angola`;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OpengraphImage() {
  return ogCard("Transformamos marcas em referências", "Fotografia · Vídeo · Design · Edição · Marketing");
}
