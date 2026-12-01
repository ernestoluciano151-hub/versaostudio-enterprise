import { SITE } from "@/domain/content/site";
import { OG_SIZE, ogCard } from "./_components/og-card";

export const alt = `${SITE.name}, agência de marketing 360° e produção audiovisual em Luanda, Angola`;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OpengraphImage() {
  // Os 6 serviços de ADR-036 D3.
  return ogCard("Marketing 360° e produção audiovisual em Luanda", "Marketing · Vídeo · Fotografia · Drone · Podcast · Redes sociais");
}
