// Kotak kode (perintah shell, isi berkas, diff teks) yang harus terbaca UTUH dan NYAMAN di layar HP yang sempit.
//
// - Tiap baris kode punya nomor di kolom kiri (bila lebih dari satu baris). Baris panjang yang dibungkus TIDAK mendapat
//   nomor baru dan potongan lanjutannya menjorok (indentasi gantung), jadi pengguna bisa membedakan "baris baru"
//   dari "baris yang sama, hanya dilipat" tanpa berpikir.
// - Bawaan: baris panjang DILIPAT, termasuk "kata" tanpa spasi seperti jalur berkas atau URL panjang
//   (overflow-wrap: anywhere; pemisahan di spasi tetap diutamakan), jadi tidak ada yang tersembunyi di luar layar.
// - Tombol "Lipat baris" (sakelar, aria-pressed, hanya bila ada lebih dari satu baris): matikan untuk tampilan asli
//   kode (tiap baris tetap satu baris, digulir ke samping), berguna bila bentuk indentasinya penting dibaca.
// - "Salin": menyalin teks yang TERLIHAT (sudah dibersihkan dari karakter berbahaya oleh pemanggil), tanpa nomor baris.
//
// Nama tombol memuat label kotaknya ("Salin Perintah …"), karena satu layar bisa punya beberapa kotak kode.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "../i18n/react";
import { hangStyle } from "./code-lines";

type CopyState = "idle" | "copied" | "failed";

const COPY_FEEDBACK_MS = 1600;

export function CodeBlock({
  text,
  label,
  renderLine,
  numbered = true,
  prefixChars = 0,
}: {
  /** Teks yang ditampilkan dan disalin, apa adanya. */
  text: string;
  label: string;
  /** Isi tampilan baris ke-i (misalnya dengan sorotan). Teksnya harus sama persis dengan baris ke-i dari `text`. */
  renderLine?: (index: number) => ReactNode;
  /** Tampilkan nomor baris bila lebih dari satu baris. */
  numbered?: boolean;
  /** Jumlah karakter awalan tiap baris yang bukan bagian kode (misalnya tanda +/- diff), untuk indentasi gantung. */
  prefixChars?: number;
}) {
  const { t } = useI18n();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [wrap, setWrap] = useState(true);
  const [copy, setCopy] = useState<CopyState>("idle");
  // Baris baru di akhir teks (hampir semua isi berkas) bukan baris tambahan: ia ikut di akhir baris terakhir, jadi tidak
  // ada baris kosong "hantu" yang menambah hitungan dan nomor.
  const endsWithNewline = text.endsWith("\n");
  const lines = useMemo(() => {
    const all = text.split("\n");
    return endsWithNewline ? all.slice(0, -1) : all;
  }, [text, endsWithNewline]);
  const multiline = lines.length > 1;
  const showNumbers = numbered && multiline;
  // Satu baris selalu dilipat: tidak ada indentasi yang perlu dijaga, dan menggulir ke samping hanya menyembunyikan isi.
  const wrapped = wrap || !multiline;

  // Timer umpan balik dibatalkan saat kotak hilang dari layar.
  useEffect(() => () => clearTimeout(timer.current), []);

  const onCopy = async () => {
    let next: CopyState;
    try {
      await navigator.clipboard.writeText(text);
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
  // Lebar kolom nomor mengikuti jumlah digit baris terakhir (minimal 2), supaya tidak memakan tempat di layar sempit.
  const gutterStyle = showNumbers ? ({ "--gutter": `${Math.max(2, String(lines.length).length) + 0.5}ch` } as CSSProperties) : undefined;

  return (
    <div className="overflow-hidden rounded-xl border border-line/70 bg-bg">
      <div className="flex items-center gap-1 border-b border-line/60 py-1 pr-1.5 pl-3">
        {/* Jumlah baris: pengguna tahu seberapa panjang isinya sebelum menggulir. */}
        <span className="mr-auto text-xs text-muted tabular-nums">{multiline ? t("code.lines", { count: lines.length }) : ""}</span>
        {multiline && (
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
        )}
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
      {/* Tiap baris diakhiri "\n" (yang terakhir hanya bila teksnya begitu), jadi isi teks kotak ini sama persis dengan `text`. */}
      <pre
        tabIndex={0}
        aria-label={label}
        data-numbered={showNumbers ? "" : undefined}
        style={gutterStyle}
        className={`code-lines max-h-[60vh] overflow-auto py-3 pr-3 font-mono text-[0.875rem] leading-relaxed ${showNumbers ? "pl-[calc(var(--gutter)+1.375rem)]" : "pl-3"} ${wrapped ? "whitespace-pre-wrap wrap-anywhere" : "whitespace-pre"}`}
      >
        {lines.map((line, i) => (
          <span key={i} className={`code-line ${wrapped ? "code-hang" : ""}`} style={wrapped ? hangStyle(line, prefixChars) : undefined}>
            {renderLine ? renderLine(i) : line}
            {i < lines.length - 1 || endsWithNewline ? "\n" : ""}
          </span>
        ))}
      </pre>
    </div>
  );
}
