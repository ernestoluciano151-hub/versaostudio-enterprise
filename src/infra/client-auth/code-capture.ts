import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

// O plugin de 2FA do Better Auth gera o código do segundo passo e entrega-o a uma função de envio (otpOptions.
// sendOTP), sem devolver erros a quem chamou. Em vez de enviar lá dentro, a função guarda o código no pedido em
// curso; quem chamou (o gateway do portal) recebe-o, e o caso de uso decide se o envia e a quem, com os erros do
// envio à vista (ADR-036 Fase 3). Fora de uma captura (nenhum fluxo do portal à espera), o código não sai daqui.

interface Capture {
  userId?: string;
  code?: string;
}

const storage = new AsyncLocalStorage<Capture>();

export async function captureSecondFactorCode<T>(work: () => Promise<T>): Promise<{ result: T; userId?: string; code?: string }> {
  const capture: Capture = {};
  const result = await storage.run(capture, work);
  return { result, userId: capture.userId, code: capture.code };
}

/** otpOptions.sendOTP do plugin de 2FA (src/infra/auth/auth.ts). */
export function holdSecondFactorCode(data: { user: { id: string }; otp: string }): void {
  const capture = storage.getStore();
  if (!capture) {
    console.error("[portal] código do segundo passo gerado fora de um pedido do portal: não enviado");
    return;
  }
  capture.userId = data.user.id;
  capture.code = data.otp;
}
