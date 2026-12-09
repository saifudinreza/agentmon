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
        btn.textContent = "Tersalin!";
        btn.classList.add("done");
        setTimeout(() => { btn.textContent = "Salin"; btn.classList.remove("done"); }, 1600);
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
