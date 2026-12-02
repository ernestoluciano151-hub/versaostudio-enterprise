"use server";
// Server actions da entrada do cliente (ADR-042 Fase 3). Só lêem o formulário, chamam os casos de uso e
// traduzem o resultado; as regras (limites, bloqueio, separação equipa/cliente) estão em
// src/application/client-auth. Os redirect ficam fora de try (o Next lança-os como erro).
import { redirect } from "next/navigation";
import { activateInvitation, previewInvitation } from "@/application/client-auth/invitation";
import { clientFailureMessage } from "@/application/client-auth/messages";
import { requestClientPasswordReset } from "@/application/client-auth/recover";
import {
  requestAccessCode, resendSecondFactorCode, signInClient, signInWithAccessCode, verifyClientSecondFactor,
} from "@/application/client-auth/sign-in";
import { resetPassword, signOut } from "@/application/identity/account";
import { serverEnv } from "@/infra/config/env";
import { clientAuth } from "@/infra/client-auth/container";
import { identity } from "@/infra/identity/container";
import { clientRequestContext } from "../_lib/request";
import type { EntryState } from "./_lib/state";

function field(form: FormData, name: string, max = 512): string {
  const value = form.get(name);
  return typeof value === "string" ? value.slice(0, max) : "";
}

export async function signInAction(_: EntryState, form: FormData): Promise<EntryState> {
  const email = field(form, "email", 254);
  const result = await signInClient(clientAuth(), { email, password: field(form, "password", 1024), remember: form.get("remember") === "on" }, await clientRequestContext());
  if (!result.ok) return { error: clientFailureMessage(result), kept: { email } };
  redirect(result.next === "code" ? "/cliente/entrar/verificar" : "/cliente");
}

export async function verifyCodeAction(_: EntryState, form: FormData): Promise<EntryState> {
  const result = await verifyClientSecondFactor(clientAuth(), { code: field(form, "code", 16) }, await clientRequestContext());
  if (!result.ok) return { error: clientFailureMessage(result) };
  redirect("/cliente");
}

export async function resendCodeAction(): Promise<EntryState> {
  const result = await resendSecondFactorCode(clientAuth(), await clientRequestContext());
  if (!result.ok) return { error: clientFailureMessage(result) };
  return { success: "Enviámos um código novo para o seu e-mail.", sentAt: Date.now() };
}

export async function requestCodeAction(_: EntryState, form: FormData): Promise<EntryState> {
  const email = field(form, "email", 254);
  const channel = form.get("channel") === "whatsapp" ? "whatsapp" : "email";
  const result = await requestAccessCode(clientAuth(), { email, channel }, await clientRequestContext());
  if (!result.ok) return { error: clientFailureMessage(result, "code"), kept: { email, channel } };
  return {
    codeSentTo: email.trim().toLowerCase(),
    sentAt: Date.now(),
    success: "Se este e-mail tiver acesso à Área do Cliente, recebe um código de 6 dígitos dentro de momentos. Veja também a pasta de spam.",
  };
}

export async function codeSignInAction(_: EntryState, form: FormData): Promise<EntryState> {
  const email = field(form, "email", 254);
  const result = await signInWithAccessCode(clientAuth(), { email, code: field(form, "code", 16) }, await clientRequestContext());
  if (!result.ok) return { error: clientFailureMessage(result, "code"), codeSentTo: email };
  redirect("/cliente");
}

export async function previewInviteAction(_: EntryState, form: FormData): Promise<EntryState> {
  const code = field(form, "code", 40);
  const result = await previewInvitation(clientAuth(), code, await clientRequestContext());
  if (!result.ok) return { error: clientFailureMessage(result, "invite"), kept: { code } };
  return { invite: { code, ...result.preview } };
}

export async function activateInviteAction(previous: EntryState, form: FormData): Promise<EntryState> {
  const input = {
    code: field(form, "code", 40),
    name: field(form, "name", 200),
    taxId: field(form, "taxId", 40),
    password: field(form, "password", 1024),
    acceptTerms: form.get("acceptTerms") === "on",
  };
  const result = await activateInvitation(clientAuth(), input, await clientRequestContext());
  if (!result.ok) {
    // O convite deixou de valer: volta ao primeiro passo. Os outros erros ficam no segundo, com o nome e o NIF.
    const invite = result.code === "invalid_token" || result.code === "rate_limited" ? undefined : previous.invite;
    return { error: clientFailureMessage(result, "invite"), invite, kept: { name: input.name, taxId: input.taxId } };
  }
  redirect(result.signedIn ? "/cliente" : "/cliente/entrar?activada=1");
}

export async function requestResetAction(_: EntryState, form: FormData): Promise<EntryState> {
  const email = field(form, "email", 254);
  const base = serverEnv().APP_URL;
  const result = await requestClientPasswordReset(clientAuth(), email, await clientRequestContext(), (token) => `${base}/cliente/entrar/redefinir?token=${encodeURIComponent(token)}`);
  if (!result.ok) return { error: clientFailureMessage(result, "reset"), kept: { email } };
  return { success: "Se este e-mail tiver acesso à Área do Cliente, recebe um link para definir uma nova palavra-passe. O link vale 60 minutos." };
}

export async function resetPasswordAction(_: EntryState, form: FormData): Promise<EntryState> {
  // A troca da senha é a da equipa (account.ts): 60 min, uma só vez, e acaba com as sessões abertas.
  const result = await resetPassword(identity(), { token: field(form, "token", 200), password: field(form, "password", 1024) }, await clientRequestContext());
  if (!result.ok) return { error: clientFailureMessage(result, "reset") };
  redirect("/cliente/entrar?senha=redefinida");
}

export async function clientSignOutAction(): Promise<void> {
  await signOut(identity(), await clientRequestContext());
  redirect("/cliente/entrar?saida=1");
}
