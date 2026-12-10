// =====================================================================================
// FILE INI: mengenali tulisan CONTOH dari tutorial yang lupa diganti (misalnya ALAMAT-RELAY-ANDA).
// =====================================================================================
//
// Tutorial di situs dan docs memakai tulisan pengganti berhuruf besar: ALAMAT-RELAY-ANDA, ALAMAT-APLIKASI-ANDA, NAMA-ANDA,
// KUNCI-ANDA. Bila pengguna menempel perintahnya apa adanya, alamat itu tetap "sah" sebagai URL: subdomain *.onrender.com yang
// tidak ada dijawab 404 oleh Render, sehingga pesan galatnya menyesatkan (dikira ADMIN_SECRET yang salah). Pemeriksaan ini
// menangkapnya lebih dulu dan menyebut persis apa yang harus diganti.

const MARKERS = ["ALAMAT-RELAY-ANDA", "ALAMAT-APLIKASI-ANDA", "NAMA-ANDA", "KUNCI-ANDA", "ALAMAT-"];

/** Tulisan contoh yang ditemukan di `text` (huruf besar/kecil diabaikan), atau undefined bila tidak ada. */
export function findPlaceholder(text: string): string | undefined {
  const upper = text.toUpperCase();
  return MARKERS.find((marker) => upper.includes(marker));
}
