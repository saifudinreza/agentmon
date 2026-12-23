// Situs AgentMon: tab OS, tombol salin, dan statistik langsung.
// Statistik memakai Cloudflare Pages Function di /api/stats (lihat functions/api/stats.js).
// Pengenal pengunjung hanya angka acak di localStorage: tanpa cookie, tanpa IP, tanpa data pribadi.
(() => {
  "use strict";

  const REPO = "saifudinreza/agentmon";
  const BEAT_MS = 15000;

  // ---------- Tab sistem operasi ----------
  const tabs = document.querySelectorAll("[data-os-tab]");
  function showOs(os) {
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t.dataset.osTab === os)));
    // data-os berisi satu atau beberapa OS dipisah spasi, mis. "mac linux".
    document.querySelectorAll("[data-os]").forEach((el) => { el.hidden = !el.dataset.os.split(" ").includes(os); });
    try { localStorage.setItem("agentmon-os", os); } catch { /* mode privat */ }
  }
  tabs.forEach((t) => t.addEventListener("click", () => showOs(t.dataset.osTab)));
  let savedOs = null;
  try { savedOs = localStorage.getItem("agentmon-os"); } catch { /* mode privat */ }
  const ua = navigator.userAgent;
  const guess = /Android|iPhone|iPad/.test(ua) ? "win" : /Mac/.test(ua) ? "mac" : /Linux|X11/.test(ua) ? "linux" : "win";
  showOs(["win", "mac", "linux"].includes(savedOs) ? savedOs : guess);

  // ---------- Pengenal pengunjung ----------
  function visitorId() {
    const key = "agentmon-visitor";
    try {
      let id = localStorage.getItem(key);
      if (!id) { id = crypto.randomUUID(); localStorage.setItem(key, id); }
      return id;
    } catch {
      // Tanpa localStorage: pakai id per-muatan halaman.
      return (visitorId.fallback ||= crypto.randomUUID());
    }
  }
  const id = visitorId();

  // ---------- Isian alamat (relay dan aplikasi HP) ----------
  // Pengguna menempel alamatnya SEKALI; semua perintah yang memuat ALAMAT-... langsung diganti, jadi tidak ada yang lupa diganti.
  // Alamat itu bukan rahasia, tetapi hanya disimpan di browser ini (localStorage) dan tidak dikirim ke mana pun.
  const ADDR = {
    relay: { key: "agentmon-addr-relay", example: "https://ALAMAT-RELAY-ANDA.onrender.com", hint: "onrender.com" },
    app: { key: "agentmon-addr-app", example: "https://ALAMAT-APLIKASI-ANDA.pages.dev", hint: "pages.dev" },
  };
  function cleanAddr(raw) {
    const text = raw.trim().replace(/\/+$/, "");
    if (!text) return { value: "" };
    if (/ALAMAT-/i.test(text)) return { error: "Itu masih alamat contoh. Tempel alamat Anda sendiri dari catatan." };
    let url;
    try { url = new URL(text); } catch { return { error: "Belum terbaca sebagai alamat. Tempel lengkap, diawali https://" }; }
    if (url.protocol !== "https:") return { error: "Alamat harus diawali https://" };
    if (url.pathname !== "/" || url.search || url.hash) return { error: `Cukup alamat dasarnya saja, tanpa /health atau garis miring di belakang, misalnya https://${url.host}` };
    return { value: url.origin };
  }
  function applyAddr(kind, value) {
    document.querySelectorAll(`[data-fill="${kind}"]`).forEach((el) => {
      el.textContent = value || ADDR[kind].example;
      el.classList.toggle("filled", Boolean(value));
    });
    document.querySelectorAll(`[data-fill-warn="${kind}"]`).forEach((el) => { el.hidden = Boolean(value); });
  }
  Object.keys(ADDR).forEach((kind) => {
    let saved = "";
    try { saved = localStorage.getItem(ADDR[kind].key) || ""; } catch { /* mode privat */ }
    const inputs = document.querySelectorAll(`[data-addr="${kind}"]`);
    const setStatus = (msg, state) => {
      document.querySelectorAll(`[data-addr-status="${kind}"]`).forEach((el) => {
        el.textContent = msg;
        el.className = `addr-status${state ? ` is-${state}` : ""}`;
      });
    };
    const update = (raw, fromInput) => {
      const r = cleanAddr(raw);
      if (r.error) { applyAddr(kind, ""); setStatus(r.error, "bad"); return; }
      applyAddr(kind, r.value);
      if (r.value) setStatus("Siap. Perintah di bawah sudah memakai alamat ini, tinggal Salin.", "ok");
      else setStatus(`Belum diisi. Contoh bentuknya: https://nama-anda.${ADDR[kind].hint}`, "");
      try { if (fromInput) localStorage.setItem(ADDR[kind].key, r.value || ""); } catch { /* mode privat */ }
      // Semua kotak isian jenis yang sama ikut terisi (alamat aplikasi HP dipakai di beberapa langkah).
      inputs.forEach((i) => { if (!fromInput || i !== fromInput) i.value = r.value || i.value; });
    };
    inputs.forEach((input) => input.addEventListener("input", () => update(input.value, input)));
    if (saved) inputs.forEach((i) => { i.value = saved; });
    update(saved, null);
  });

  // ---------- Tombol salin ----------
  document.querySelectorAll(".code").forEach((box) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy";
    btn.textContent = "Salin";
    btn.addEventListener("click", async () => {
      const text = box.querySelector("code").innerText.trim();
      try {
        await navigator.clipboard.writeText(text);
        // Perintah yang masih memuat ALAMAT-... pasti gagal: ingatkan langsung di tombolnya.
        const unfilled = box.querySelector("[data-fill]:not(.filled)");
        btn.textContent = unfilled ? "Ganti ALAMAT dulu!" : "Tersalin!";
        btn.classList.add(unfilled ? "warn" : "done");
        setTimeout(() => { btn.textContent = "Salin"; btn.classList.remove("done", "warn"); }, unfilled ? 4000 : 1600);
      } catch {
        btn.textContent = "Gagal";
      }
      if (box.dataset.copyKind) track(box.dataset.copyKind);
    });
    box.appendChild(btn);
  });
  document.querySelectorAll("[data-track]").forEach((a) => {
    a.addEventListener("click", () => track(a.dataset.track));
  });

  // ---------- Statistik langsung ----------
  const fmt = new Intl.NumberFormat("id-ID");
  const shown = {};
  function setStat(name, value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    const el = document.querySelector(`[data-stat="${name}"]`);
    if (!el) return;
    // Angka kecil malah membuat situs tampak sepi: kotak baru tampil setelah melewati ambang data-min.
    const box = el.closest(".stat");
    const min = Number(box?.dataset.min ?? 0);
    if (box) box.hidden = value < min;
    const section = document.querySelector("[data-stats]");
    if (section) section.hidden = !section.querySelector(".stat:not([hidden])");
    const from = shown[name];
    shown[name] = value;
    if (from === value) return;
    if (from === undefined || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.textContent = fmt.format(value);
    } else {
      animate(el, from, value);
    }
    if (from !== undefined) {
      el.classList.remove("bump");
      void el.offsetWidth; // mulai ulang animasi
      el.classList.add("bump");
    }
  }
  function animate(el, from, to) {
    const start = performance.now();
    const dur = 600;
    const step = (now) => {
      const p = Math.min(1, (now - start) / dur);
      el.textContent = fmt.format(Math.round(from + (to - from) * (1 - (1 - p) ** 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function render(s) {
    if (!s || typeof s !== "object") return;
    setStat("online", s.online);
    setStat("today", s.today);
    setStat("total", s.total);
    setStat("users", s.users);
  }

  async function send(type) {
    try {
      const res = await fetch("/api/stats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, type }),
        keepalive: true,
      });
      if (!res.ok) throw new Error(String(res.status));
      render(await res.json());
    } catch {
      // Statistik hanya hiasan: kalau API mati, bagiannya tetap tersembunyi.
    }
  }
  function track(kind) { send(kind); }
  // Untuk aksi yang bisa terjadi berulang (demo diulang, video diputar lagi): kirim sekali per muatan halaman.
  // Server memang sudah menghitung satu kali per pengunjung, ini hanya menghemat permintaan.
  const trackedOnce = new Set();
  function trackOnce(kind) {
    if (trackedOnce.has(kind)) return;
    trackedOnce.add(kind);
    send(kind);
  }

  let timer = null;
  function startBeat() {
    if (timer) return;
    send("beat");
    timer = setInterval(() => send("beat"), BEAT_MS);
  }
  function stopBeat() {
    clearInterval(timer);
    timer = null;
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") startBeat();
    else { stopBeat(); leave(); }
  });
  function leave() {
    // sendBeacon tetap terkirim saat tab ditutup; angka "online" turun tanpa menunggu kedaluwarsa.
    const body = new Blob([JSON.stringify({ id, type: "leave" })], { type: "application/json" });
    navigator.sendBeacon?.("/api/stats", body);
  }
  addEventListener("pagehide", leave);
  if (document.visibilityState === "visible") startBeat();

  // Bintang GitHub: API publik, cukup sekali per muatan halaman.
  fetch(`https://api.github.com/repos/${REPO}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((r) => { if (r) setStat("stars", r.stargazers_count); })
    .catch(() => {});

  // ---------- Video ----------
  document.querySelector("[data-track-video]")?.addEventListener("play", () => trackOnce("video"));

  // ---------- Demo interaktif ----------
  // Simulasi murni di browser: jawaban tidak dikirim ke mana pun. Hanya "demo_start" dan "demo_done" yang dicatat ke /api/stats.
  // Isi kartu adalah teks statis milik situs, jadi aman dirakit dengan innerHTML.
  const log = document.querySelector("[data-demo-log]");
  const screen = document.querySelector("[data-demo-screen]");
  const toast = document.querySelector("[data-demo-toast]");
  if (log && screen) {
    const STEPS = [
      {
        ask: "Claude ingin mengubah src/api/user.ts",
        title: "Claude mau mengubah <code>src/api/user.ts</code>",
        risk: ["pill-mid", "Risiko sedang"],
        diff: '<span class="del">- const limit = 10;</span><span class="add">+ const limit = Number(env.LIMIT ?? 10);</span><span class="ctx">  export function list() {</span>',
        why: "Kenapa sedang: mengubah nilai yang dibaca dari pengaturan lingkungan.",
        ok: "Edit diterapkan. Claude lanjut menulis tes.",
        no: "Claude membatalkan edit dan bertanya cara lain.",
      },
      {
        ask: "Claude ingin menjalankan: rm -rf ./uploads",
        title: "Claude mau menjalankan perintah",
        risk: ["pill-high", "Risiko tinggi"],
        diff: '<span class="del">$ rm -rf ./uploads</span>',
        why: "Kenapa tinggi: menghapus folder beserta isinya dan tidak bisa dibatalkan.",
        high: true,
        ok: "Folder uploads dihapus.",
        no: "Perintah dibatalkan. Folder uploads aman.",
      },
      {
        ask: "Claude ingin mengubah README.md",
        title: "Claude mau mengubah <code>README.md</code>",
        risk: ["pill-low", "Risiko rendah"],
        diff: '<span class="ctx">  ## Konfigurasi</span><span class="add">+ LIMIT: jumlah data per halaman (bawaan 10).</span>',
        why: "Kenapa rendah: hanya dokumentasi, tidak menyentuh kode.",
        ok: "README diperbarui. Selesai!",
        no: "README tidak diubah. Selesai!",
      },
    ];
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const wait = (ms) => new Promise((r) => setTimeout(r, reduce ? Math.min(ms, 150) : ms));
    let run = 0; // naik setiap demo diulang, supaya timer lama berhenti sendiri
    let decisions = [];

    function line(cls, text) {
      const li = document.createElement("li");
      li.className = cls;
      li.textContent = text;
      log.appendChild(li);
      log.scrollTop = log.scrollHeight;
    }
    function head() {
      return '<div class="ph-head"><span class="dot ok"></span> Laptop saya &middot; Online</div>';
    }
    function buzz() {
      if (!toast) return;
      toast.classList.add("show");
      setTimeout(() => toast.classList.remove("show"), 1800);
    }

    async function start() {
      const me = ++run;
      decisions = [];
      log.textContent = "";
      screen.innerHTML = `${head()}<p class="demo-count">Belum ada izin yang menunggu.</p>`;
      line("t-cmd", '$ claude "tambah batas data per halaman di API user"');
      await wait(700);
      if (me === run) step(me, 0);
    }

    async function step(me, i) {
      const s = STEPS[i];
      line("t-dim", `● ${s.ask}`);
      await wait(500);
      if (me !== run) return;
      line("t-wait", "  ⏳ Menunggu jawaban dari HP…");
      buzz();
      screen.innerHTML = `${head()}
        <p class="demo-count">Izin ${i + 1} dari ${STEPS.length}</p>
        <div class="card-approval">
          <div class="ca-top"><span class="pill pill-wait">Menunggu Anda</span><span class="pill ${s.risk[0]}">${s.risk[1]}</span></div>
          <p class="ca-title">${s.title}</p>
          <pre class="diff">${s.diff}</pre>
          <p class="ca-why">${s.why}</p>
          <div class="ca-actions">
            <button type="button" class="b b-deny">Tolak</button>
            <button type="button" class="b b-ok">Setujui</button>
          </div>
        </div>`;
      const okBtn = screen.querySelector(".b-ok");
      const noBtn = screen.querySelector(".b-deny");
      let armed = false;
      okBtn.addEventListener("click", () => {
        if (s.high && !armed) {
          // Sama seperti aplikasi aslinya: risiko tinggi butuh ketukan kedua, aktif setelah 0,7 detik.
          armed = true;
          okBtn.textContent = "Yakin? Ketuk lagi";
          okBtn.classList.add("confirm");
          okBtn.disabled = true;
          setTimeout(() => { okBtn.disabled = false; }, 700);
          return;
        }
        answer(me, i, true);
      });
      noBtn.addEventListener("click", () => answer(me, i, false));
    }

    async function answer(me, i, ok) {
      if (me !== run) return;
      const s = STEPS[i];
      decisions.push(ok);
      // Demo mulai sendiri saat terlihat, jadi yang dihitung "mencoba" adalah yang benar-benar menjawab.
      if (i === 0) trackOnce("demo_start");
      screen.querySelectorAll(".b").forEach((b) => { b.disabled = true; });
      line(ok ? "t-ok" : "t-no", ok ? `  ✓ Disetujui dari HP. ${s.ok}` : `  ✕ Ditolak dari HP. ${s.no}`);
      await wait(600);
      if (me !== run) return;
      if (i + 1 < STEPS.length) step(me, i + 1);
      else done();
    }

    function done() {
      trackOnce("demo_done");
      const yes = decisions.filter(Boolean).length;
      line("t-dim", `● Giliran selesai: ${yes} disetujui, ${decisions.length - yes} ditolak. Rekap dikirim ke HP.`);
      screen.innerHTML = `${head()}
        <div class="demo-done">
          <img src="/assets/logo.png" alt="" width="84" height="84">
          <h3>Begitu saja!</h3>
          <p>${decisions.length} keputusan, semuanya dari HP. Claude tidak pernah mengubah apa pun tanpa izin Anda.</p>
          <a class="btn" href="#unduh">Pasang gratis</a>
          <button type="button" class="linkbtn" data-demo-restart>Ulangi demo</button>
        </div>`;
      screen.querySelector("[data-demo-restart]").addEventListener("click", start);
    }

    // Mulai saat bagian demo terlihat, supaya pengunjung melihatnya dari awal.
    const demo = document.getElementById("demo");
    if ("IntersectionObserver" in window && demo) {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) { io.disconnect(); start(); }
      }, { threshold: 0.35 });
      io.observe(demo);
    } else {
      start();
    }
  }
})();
