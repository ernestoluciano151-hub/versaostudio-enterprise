import { type ScanOrigin, type ScanStatus, type ScanTone, scanStatusLabel, scanStatusTone } from "@/domain/storage/scan";

// Etiqueta do estado da verificação numa linha da biblioteca. Mesmo texto do detalhe; todos os
// ficheiros a têm, o «Verificado» incluído (ajuste de 20/11).
const TONE_CLASS: Record<ScanTone, string> = {
  ok: "border-gold/30 text-on-surface-variant",
  attention: "border-gold-light/50 text-gold-light",
  danger: "border-danger/50 text-danger",
};

export interface ScanTagFile extends ScanOrigin {
  readonly scanStatus: ScanStatus;
  readonly scanResult: string | null;
}

export function ScanStatusTag({ file }: { file: ScanTagFile }) {
  const tone = scanStatusTone(file.scanStatus);
  return (
    <span data-tone={tone} className={`w-fit rounded-full border px-2.5 py-0.5 text-xs ${TONE_CLASS[tone]}`}>
      {scanStatusLabel(file.scanStatus, file.scanResult, file)}
    </span>
  );
}
