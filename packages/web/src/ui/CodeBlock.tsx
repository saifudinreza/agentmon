// Kotak kode (perintah shell, isi berkas, diff teks) yang harus terbaca UTUH di layar HP yang sempit.
//
// - Bawaan: baris panjang DIBUNGKUS, termasuk "kata" tanpa spasi seperti jalur berkas atau URL panjang
//   (overflow-wrap: anywhere), jadi tidak ada yang tersembunyi di luar layar dan tidak perlu menggulir ke samping.
// - Tombol "Bungkus" (sakelar, aria-pressed): matikan untuk tampilan asli kode (tiap baris tetap satu baris,
//   digulir ke samping), berguna bila indentasinya penting dibaca.
// - "Salin": menyalin teks yang TERLIHAT (sudah dibersihkan dari karakter berbahaya), bukan isi mentah.
//
// Nama tombol memuat label kotaknya ("Salin Perintah …"), karena satu layar bisa punya beberapa kotak kode.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n/react";

type CopyState = "idle" | "copied" | "failed";

const COPY_FEEDBACK_MS = 1600;

export function CodeBlock({ children, label, className = "" }: { children: ReactNode; label: string; className?: string }) {
  const { t } = useI18n();
  const preRef = useRef<HTMLPreElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [wrap, setWrap] = useState(true);
  const [copy, setCopy] = useState<CopyState>("idle");

  // Timer umpan balik dibatalkan saat kotak hilang dari layar.
  useEffect(() => () => clearTimeout(timer.current), []);

  const onCopy = async () => {
    let next: CopyState;
    try {
      await navigator.clipboard.writeText(preRef.current?.textContent ?? "");
      next = "copied";
    } catch {
      next = "failed";
    }
    setCopy(next);
    // Ketukan berikutnya memulai hitungan ulang, bukan menumpuk timer lama yang mengembalikan "Salin" terlalu cepat.
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopy("idle"), COPY_FEEDBACK_MS);
  };

  const copyText = copy === "copied" ? t("code.copied") : copy === "failed" ? t("code.copyFailed") : t("code.copy");

  return (
    <div className="overflow-hidden rounded-xl border border-line/70 bg-bg">
      <div className="flex items-center justify-end gap-1 border-b border-line/60 px-1.5 py-1">
        <button
          type="button"
          aria-pressed={wrap}
          aria-label={`${t("code.wrap")} ${label}`}
          onClick={() => setWrap((value) => !value)}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold active:bg-raised ${wrap ? "text-fg" : "text-muted"}`}
        >
          {/* Kotak centang kecil: status sakelar terlihat tanpa mengubah tulisan tombolnya. */}
          <span aria-hidden="true" className={`flex size-3.5 items-center justify-center rounded-[4px] border ${wrap ? "border-accent bg-accent text-on-accent" : "border-muted"}`}>
            {wrap && (
              <svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M2.5 6.2l2.2 2.2 4.8-4.9" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
          {t("code.wrap")}
        </button>
        <button
          type="button"
          aria-label={`${copyText} ${label}`}
          onClick={() => void onCopy()}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold active:bg-raised ${copy === "copied" ? "text-ok" : copy === "failed" ? "text-danger" : "text-accent"}`}
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
            {copy === "copied" ? (
              <path d="M3 8.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
            ) : (
              <>
                <rect x="5" y="5" width="8.5" height="8.5" rx="2" />
                <path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5" />
              </>
            )}
          </svg>
          {copyText}
        </button>
        {/* Hasil menyalin diumumkan lewat wilayah status di LUAR tombol (pembaca layar tidak andal mengumumkan isi tombol). */}
        <span aria-live="polite" className="sr-only">
          {copy === "idle" ? "" : copyText}
        </span>
      </div>
      <pre
        ref={preRef}
        tabIndex={0}
        aria-label={label}
        className={`max-h-80 overflow-auto p-3 font-mono text-[0.875rem] leading-relaxed ${wrap ? "whitespace-pre-wrap wrap-anywhere" : "whitespace-pre"} ${className}`}
      >
        {children}
      </pre>
    </div>
  );
}
