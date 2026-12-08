// Perintah shell yang HANYA MEMBACA (issue #144): di mode yang jarang bertanya, hanya ini yang jalan tanpa ditahan.
//
// DAFTAR YANG BOLEH, sengaja tidak memakai penilai risiko (daftar hitam, bisa dikelabui) dan tidak memakai pemecah shell.
// Perintahnya hanya boleh tersusun dari karakter yang tidak punya arti khusus bagi shell. Tanpa kutip, `$`, backtick, `|`, `;`,
// `<`, `>`, `*`, `{}`, `()`, `#`, `%`, baris baru, atau non-ASCII, yang tersisa cuma "nama program diikuti kata-kata", jadi tidak
// ada yang perlu ditebak. Satu-satunya sambungan yang diterima: `&&` antara perintah yang masing-masing lolos.
//
// Salah menilai "bukan hanya-baca" cuma berarti satu pertanyaan ke HP. Salah ke arah sebaliknya berarti berkas berubah diam-diam.

const MAX_LENGTH = 2000;

// Di Bash `\` adalah escape, jadi ditolak. Di PowerShell ia pemisah jalur; `,` (membentuk array, yang elemennya menjadi argumen
// terpisah bagi program luar) dan `@` (splatting) ditolak.
const BASH_SAFE = /^[A-Za-z0-9 _./:=@+^~-]+$/;
const POWERSHELL_SAFE = /^[A-Za-z0-9 _./:=+^~\\-]+$/;

// Program yang tidak punya opsi untuk menulis berkas atau menjalankan program lain. Sengaja TIDAK ada: sort (-o), uniq (berkas
// keluaran), tree (-o), file (-C), find (-exec, -delete), rg (--pre), date (-s), sed, awk, cd (memindahkan perintah berikutnya).
const BASH_PROGRAMS = new Set(["ls", "dir", "pwd", "cat", "head", "tail", "wc", "grep", "egrep", "fgrep", "stat", "du", "df", "which", "whoami", "uname", "basename", "dirname", "realpath", "readlink", "cmp", "echo"]);
// -OutVariable, -PipelineVariable, -ErrorVariable, -WarningVariable, -InformationVariable, dan singkatannya (-ov, -outv, ...).
const POWERSHELL_VARIABLE_PARAM = /^-(ov|pv|ev|wv|iv|outv|pipelinev|errorv|warningv|informationv|infov)/i;
const POWERSHELL_PROGRAMS = new Set(["ls", "dir", "pwd", "cat", "type", "echo", "gci", "gc", "gl", "gi", "sls", "get-childitem", "get-content", "get-location", "get-item", "select-string", "test-path", "resolve-path", "get-filehash", "whoami"]);

// git: opsi juga didaftar satu per satu, karena `--output` menulis berkas, `--ext-diff` menjalankan program, dan git menerima
// singkatan opsi panjang.
const GIT_SUBCOMMANDS = new Set(["status", "diff", "log", "show", "blame", "rev-parse", "ls-files"]);
const GIT_FLAGS = new Set([
  "--", "-s", "--short", "-b", "--branch", "--porcelain", "--long", "--ignored", "-u", "-uno", "-uall",
  "--stat", "--numstat", "--shortstat", "--name-only", "--name-status", "--summary", "-p", "--patch", "--cached", "--staged",
  "--oneline", "--graph", "--all", "--decorate", "--no-color", "--reverse", "--no-merges", "--first-parent", "-n",
  "--show-toplevel", "--abbrev-ref", "--git-dir", "--is-inside-work-tree", "--verify",
  "--others", "--exclude-standard", "--modified", "--deleted",
]);
const GIT_VALUE_FLAG = /^(-\d+|-n\d+|-U\d+|--(max-count|since|until|author)=.*)$/;
// Tanpa argumen posisi: `git branch nama` MEMBUAT cabang.
const GIT_EXACT = new Set([
  "branch", "branch -a", "branch -r", "branch -v", "branch -vv", "branch --all", "branch --list", "branch --show-current",
  "remote", "remote -v", "stash list",
]);

function isReadOnlyGit(args: string[]): boolean {
  const rest = args[0] === "--no-pager" ? args.slice(1) : args;
  if (GIT_EXACT.has(rest.join(" "))) return true;
  const [subcommand, ...options] = rest;
  return subcommand !== undefined && GIT_SUBCOMMANDS.has(subcommand) && options.every((w) => !w.startsWith("-") || GIT_FLAGS.has(w) || GIT_VALUE_FLAG.test(w));
}

export function isReadOnlyCommand(command: unknown, shell: "bash" | "powershell"): boolean {
  if (typeof command !== "string" || command.length > MAX_LENGTH) return false;
  return command.split("&&").every((part) => {
    if (!(shell === "bash" ? BASH_SAFE : POWERSHELL_SAFE).test(part)) return false;
    const words = part.split(" ").filter(Boolean);
    // Jalur jaringan (//host, \\host) mengirim kredensial Windows ke host itu, dan nama host-nya bisa membawa data keluar lewat DNS.
    // Dicari di mana saja, bukan hanya di awal kata: `grep --file=//host/x`, `gc -Path:\\host\x`. Di PowerShell `::` menandai jalur
    // provider (`FileSystem::\\host`), dan parameter umum -OutVariable dan sejenisnya mengubah variabel sesi.
    if (/[\\/]{2}/.test(part)) return false;
    if (shell === "powershell" && (part.includes("::") || words.some((w) => POWERSHELL_VARIABLE_PARAM.test(w)))) return false;
    const [head, ...args] = words;
    if (head === undefined) return false;
    // PowerShell tidak membedakan huruf besar kecil; Bash membedakan. Jalur ke program (`./ls`) tidak ada di daftar.
    const name = shell === "powershell" ? head.toLowerCase() : head;
    if (name === "git") return isReadOnlyGit(args);
    return (shell === "bash" ? BASH_PROGRAMS : POWERSHELL_PROGRAMS).has(name);
  });
}
