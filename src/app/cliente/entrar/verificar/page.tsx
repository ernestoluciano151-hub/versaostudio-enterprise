// Segundo passo da entrada (ADR-036 Fase 3): o código de 6 dígitos que enviámos por e-mail. Só o vê quem acabou
// de passar a senha numa conta com a verificação em dois passos ligada; o desafio vale 10 minutos.
import Link from "next/link";
import { redirect } from "next/navigation";
import { PortalIcon } from "../../_components/PortalIcon";
import { currentClient } from "../../_lib/guard";
import { VerifyForm } from "../_components/forms";

export default async function ClientVerifyPage() {
  if ((await currentClient()).status === "ok") redirect("/cliente");
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <Link href="/cliente/entrar" className="flex min-h-11 items-center gap-2 rounded-lg text-body-sm text-on-surface-variant hover:text-on-surface">
          <PortalIcon name="arrowLeft" className="size-[18px]" />
          Voltar
        </Link>
        <span className="label-caps rounded-full bg-surface-high px-3 py-1 text-primary">Passo 2 de 2</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-headline-md font-bold text-on-surface">Verificação em dois passos</h2>
        <p className="text-body-sm text-on-surface-variant">Enviámos um código de 6 dígitos para o e-mail da sua conta. Vale 10 minutos.</p>
      </div>
      <VerifyForm />
    </div>
  );
}
