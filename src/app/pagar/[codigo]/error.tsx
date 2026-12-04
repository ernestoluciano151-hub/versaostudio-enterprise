"use client";
// Erro inesperado (base em baixo, por exemplo). Não mostra detalhes: só o que a pessoa pode fazer.
export default function PayError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <section className="glass flex flex-col gap-3 p-5 sm:p-6" role="alert">
      <h1 className="font-display text-2xl font-bold text-cream">Não foi possível abrir o pagamento</h1>
      <p className="text-sm text-on-surface-variant">Tente outra vez daqui a pouco. Se pagou, o pagamento não se perde.</p>
      <button type="button" onClick={reset} className="btn-prestige min-h-11 self-start px-5 text-sm font-semibold">Tentar outra vez</button>
    </section>
  );
}
