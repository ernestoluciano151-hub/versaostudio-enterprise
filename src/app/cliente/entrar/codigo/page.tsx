// Entrar sem palavra-passe (ADR-036 Fase 3): um código de 6 dígitos por e-mail. Por WhatsApp ainda não há envio
// (stub com TODO no caso de uso); a opção aparece marcada como «brevemente».
import Link from "next/link";
import { redirect } from "next/navigation";
import { PortalIcon } from "../../_components/PortalIcon";
import { currentClient } from "../../_lib/guard";
import { AccessCodeForm } from "../_components/forms";

export default async function ClientAccessCodePage() {
  if ((await currentClient()).status === "ok") redirect("/cliente");
  return (
    <div className="flex flex-col gap-6">
      <Link href="/cliente/entrar" className="flex min-h-11 items-center gap-2 self-start rounded-lg text-body-sm text-on-surface-variant hover:text-on-surface">
        <PortalIcon name="arrowLeft" className="size-[18px]" />
        Entrar com palavra-passe
      </Link>
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-headline-md font-bold text-on-surface">Receber código de acesso</h2>
        <p className="text-body-sm text-on-surface-variant">Enviamos um código de 6 dígitos para entrar sem palavra-passe.</p>
      </div>
      <AccessCodeForm />
    </div>
  );
}
