import { ImageResponse } from "next/og";
import { SITE } from "@/domain/content/site";

// Imagem de partilha (ADR-029 §2.5), gerada no build: só a marca e o título, sem fotografias de stock
// nem de trabalhos (R-2). Substitui o og-cover.jpg que nunca existiu no site antigo.
export const OG_SIZE = { width: 1200, height: 630 };

export function ogCard(title: string, subtitle: string): ImageResponse {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: "80px", background: "linear-gradient(135deg, #2c1f08 0%, #1a1208 100%)", color: "#fdf6e8" }}>
        <div style={{ display: "flex", fontSize: 28, letterSpacing: 6, color: "#b8862a", textTransform: "uppercase" }}>Versão Digital · Luanda, Angola</div>
        <div style={{ display: "flex", fontSize: 84, fontWeight: 700, marginTop: 24, lineHeight: 1.1 }}>{title}</div>
        <div style={{ display: "flex", fontSize: 36, marginTop: 28, color: "#d3c4b1" }}>{subtitle}</div>
        <div style={{ display: "flex", fontSize: 28, marginTop: 48, color: "#f0c96a" }}>{SITE.slogan}</div>
      </div>
    ),
    OG_SIZE,
  );
}
