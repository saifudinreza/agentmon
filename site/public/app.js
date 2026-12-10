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

  let apiDown = false;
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
      apiDown = false;
    } catch {
      if (!apiDown) {
        apiDown = true;
        const note = document.querySelector("[data-stats-note]");
        if (note) note.textContent = "Statistik langsung sedang tidak tersedia.";
      }
    }
  }
  function track(kind) { send(kind); }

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
})();
