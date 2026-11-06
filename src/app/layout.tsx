import type { Metadata, Viewport } from "next";
import { Playfair_Display, Raleway } from "next/font/google";
import "./globals.css";

// next/font descarrega as fontes no build e serve-as do próprio domínio: sem pedidos ao Google
// em tempo de execução e sem saltos de layout (rede 3G, CLAUDE.md «Contexto de negócio»).
const playfair = Playfair_Display({ subsets: ["latin"], variable: "--font-playfair", display: "swap", style: ["normal", "italic"] });
const raleway = Raleway({ subsets: ["latin"], variable: "--font-raleway", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Versão Digital", template: "%s · Versão Digital" },
  description: "Estúdio audiovisual e agência digital em Luanda, Angola.",
  // Até ao corte do site (roadmap, fase 1) nada desta aplicação é indexado.
  robots: { index: false, follow: false },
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
