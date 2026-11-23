import type { Metadata, Viewport } from "next";
import { Playfair_Display, Raleway } from "next/font/google";
import { SITE_URL } from "@/domain/content/site";
import "./globals.css";

// next/font descarrega as fontes no build e serve-as do próprio domínio: sem pedidos ao Google
// em tempo de execução e sem saltos de layout (rede 3G, CLAUDE.md «Contexto de negócio»).
const playfair = Playfair_Display({ subsets: ["latin"], variable: "--font-playfair", display: "swap", style: ["normal", "italic"] });
const raleway = Raleway({ subsets: ["latin"], variable: "--font-raleway", display: "swap" });

export const metadata: Metadata = {
  // Canónicos e Open Graph absolutos no domínio sem `www` (ADR-029 §2.3).
  metadataBase: new URL(SITE_URL),
  title: { default: "Versão Digital", template: "%s · Versão Digital" },
  description: "Estúdio audiovisual e agência digital em Luanda, Angola.",
  // Indexação (ADR-029 §2.2): o site público é indexável, dito explicitamente. O layout de /admin
  // substitui por `noindex, nofollow`. Não depende de variáveis de ambiente.
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#1a1208",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-AO" className={`${playfair.variable} ${raleway.variable}`}>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
