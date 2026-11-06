// Página provisória enquanto o site novo (roadmap, fase 1) não está pronto.
// Serve também para confirmar, no primeiro deploy, que tipografia e tokens chegam ao servidor.
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-8 px-5 py-16 md:px-12">
      <p className="label-caps text-gold">◆ Luanda · Angola</p>
      <h1 className="font-display text-4xl leading-tight font-bold text-cream md:text-6xl">
        Transformamos marcas <em className="font-normal text-gold-light">em referências digitais</em>
      </h1>
      <p className="max-w-xl text-lg text-on-surface-variant">
        Estúdio audiovisual e agência digital. A nova plataforma da Versão Digital está em construção.
      </p>
      <div className="glass flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-on-surface-variant">Enquanto isso, falamos por WhatsApp.</p>
        <a className="btn-prestige px-6 py-3 text-center" href="https://wa.me/244939183513" rel="noopener">
          Falar connosco
        </a>
      </div>
    </main>
  );
}
