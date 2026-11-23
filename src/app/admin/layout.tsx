import type { Metadata } from "next";
import type { ReactNode } from "react";

// O backoffice nunca é indexado (ADR-029 §2.2). Antes estava no layout raiz, para toda a aplicação.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function AdminRootLayout({ children }: { children: ReactNode }) {
  return children;
}
