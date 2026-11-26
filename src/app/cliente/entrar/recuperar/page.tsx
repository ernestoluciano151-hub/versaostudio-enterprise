// Recuperar a palavra-passe (ADR-036 Fase 3): um link de uso único por e-mail, válido 60 minutos.
import Link from "next/link";
import { PortalIcon } from "../../_components/PortalIcon";
import { RecoverForm } from "../_components/forms";

export default function ClientRecoverPage() {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/cliente/entrar" className="flex min-h-11 items-center gap-2 self-start rounded-lg text-body-sm text-on-surface-variant hover:text-on-surface">
        <PortalIcon name="arrowLeft" className="size-[18px]" />
        Voltar a entrar
      </Link>
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-headline-md font-bold text-on-surface">Esqueci a palavra-passe</h2>
        <p className="text-body-sm text-on-surface-variant">Indique o e-mail da sua conta. Enviamos um link para definir uma nova palavra-passe.</p>
      </div>
      <RecoverForm />
    </div>
  );
}
