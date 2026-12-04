import { SITE } from "@/domain/content/site";

// Código desconhecido, mal escrito ou de um pedido que não existe: a mesma resposta em todos os casos.
export default function PayNotFound() {
  return (
    <section className="glass flex flex-col gap-3 p-5 sm:p-6">
      <h1 className="font-display text-2xl font-bold text-cream">Pagamento não encontrado</h1>
      <p className="text-sm text-on-surface-variant">
        O link pode estar incompleto. Abra-o outra vez a partir da mensagem que recebeu ou fale connosco pelo WhatsApp.
      </p>
      <a href={`https://wa.me/${SITE.whatsapp}`} rel="noopener noreferrer" target="_blank" className="inline-flex min-h-11 items-center self-start text-gold-light underline underline-offset-4">
        Falar pelo WhatsApp<span className="sr-only"> (abre noutra janela)</span>
      </a>
    </section>
  );
}
