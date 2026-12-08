// Kotak kode (perintah shell, isi berkas, diff teks) yang harus terbaca UTUH di layar HP yang sempit.
//
// - Bawaan: baris panjang DIBUNGKUS, termasuk "kata" tanpa spasi seperti jalur berkas atau URL panjang
//   (overflow-wrap: anywhere), jadi tidak ada yang tersembunyi di luar layar dan tidak perlu menggulir ke samping.
// - "Satu baris": tampilan asli kode (tiap baris tetap satu baris), digulir ke samping. Berguna untuk kode yang
//   indentasinya penting dibaca.
// - "Salin": menyalin teks yang TERLIHAT (sudah dibersihkan dari karakter berbahaya), bukan isi mentah.
import { useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n/react";

type CopyState = "idle" | "copied" | "failed";

export function CodeBlock({ children, label, className = "" }: { children: ReactNode; label: string; className?: string }) {
  const { t } = useI18n();
  const preRef = useRef<HTMLPreElement>(null);
  const [wrap, setWrap] = useState(true);
  const [copy, setCopy] = useState<CopyState>("idle");

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(preRef.current?.textContent ?? "");
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
    setTimeout(() => setCopy("idle"), 1600);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-line/70 bg-bg">
      <div className="flex items-center justify-end gap-1 border-b border-line/60 px-1.5 py-1">
        <button
          type="button"
          aria-pressed={wrap}
          onClick={() => setWrap((value) => !value)}
          className="min-h-9 rounded-lg px-2.5 text-xs font-bold text-muted active:bg-raised"
        >
          {wrap ? t("code.nowrap") : t("code.wrap")}
        </button>
        <button
          type="button"
          onClick={() => void onCopy()}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold active:bg-raised ${copy === "copied" ? "text-ok" : copy === "failed" ? "text-danger" : "text-accent"}`}
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
            {copy === "copied" ? <path d="M3 8.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" /> : <><rect x="5" y="5" width="8.5" height="8.5" rx="2" /><path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5" /></>}
          </svg>
          <span aria-live="polite">{copy === "copied" ? t("code.copied") : copy === "failed" ? t("code.copyFailed") : t("code.copy")}</span>
        </button>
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
