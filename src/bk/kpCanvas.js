// @ts-nocheck
/* Penampil Report KP berbasis KANVAS (ringan untuk HP entry-level).
   Masalah lama: tabel KP = ribuan <td> dengan gaya inline; zoom memaksa browser menghitung ulang seluruh tabel.
   Sekarang: hanya sel yang TERLIHAT di layar yang digambar ke satu kanvas (puluhan-ratusan sel, bukan ribuan).
   Zoom/geser = gambar ulang kanvas (beberapa milidetik), tanpa render ulang React dan tanpa hitung ulang tata letak. */

const f0 = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const f2 = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const RH = 20;                    // tinggi baris (px pada zoom 1)
const OFFS = [0, 0, 38, 142, 238]; // posisi kolom 1-4 saat "Kunci kolom nama"
const FONT = "system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif";
const colW = (M, c) => (c === 1 ? 38 : c === 2 ? 104 : c === 3 ? 96 : c === 4 ? 88 : c === M.A ? 64 : 44);

export function createKpCanvas(host, opts = {}) {
  const st = {
    M: null, lock: false, s: 1, fit: 1, base: 1, r: 1, xs: [], ys: [], wt: 1, ht: 1,
    mgA: {}, cov: {}, starts: [], raf: 0, zt: 0, w: 0, pinch: null,
  };
  host.style.overflow = "auto";
  host.style.touchAction = "pan-x pan-y";
  host.style.overscrollBehavior = "contain";
  host.style.WebkitOverflowScrolling = "touch";
  host.style.position = "relative";
  const spacer = document.createElement("div");
  spacer.style.position = "relative";
  const cv = document.createElement("canvas");
  cv.style.position = "sticky";
  cv.style.top = "0";
  cv.style.left = "0";
  cv.style.display = "block";
  spacer.appendChild(cv);
  host.appendChild(spacer);
  const ctx = cv.getContext("2d", { alpha: false });

  // Skala awal = ukuran NORMAL yang terbaca (bukan memuat seluruh sheet ke layar, sheet KP lebar >3000 px).
  // Bisa diperkecil sampai muat selebar layar (ikhtisar) dan diperbesar sampai 3x.
  const baseScale = () => Math.max(0.75, Math.min(1, host.clientWidth / 480));
  const limits = () => ({ lo: Math.max(0.1, Math.min(st.fit, st.base)), hi: Math.max(3, st.base * 3) });
  const clamp = (v) => { const { lo, hi } = limits(); return Math.max(lo, Math.min(hi, v)); };
  const emitZoom = () => {
    clearTimeout(st.zt);
    st.zt = setTimeout(() => opts.onZoom && opts.onZoom(Math.round(st.r * 100) / 100), 120);
  };
  const sizeSpacer = () => {
    spacer.style.width = Math.ceil(st.wt * st.s) + "px";
    spacer.style.height = Math.ceil(st.ht * st.s) + "px";
  };
  const schedule = () => { if (!st.raf) st.raf = requestAnimationFrame(draw); };

  const geometry = () => {
    const M = st.M;
    st.mgA = {}; st.cov = {}; st.starts = [];
    (M.mg || []).forEach(([ra, ca, rb, cb]) => {
      st.mgA[ra * 512 + ca] = [rb - ra + 1, cb - ca + 1];
      st.starts.push([ra, ca, rb - ra + 1, cb - ca + 1]);
      for (let r = ra; r <= rb; r++) for (let c = ca; c <= cb; c++) if (r !== ra || c !== ca) st.cov[r * 512 + c] = 1;
    });
    st.xs = [0, 0];
    for (let c = 1; c <= M.nc; c++) st.xs[c + 1] = st.xs[c] + colW(M, c);
    st.ys = [0, 0];
    for (let r = 1; r <= M.nr; r++) st.ys[r + 1] = st.ys[r] + RH;
    st.wt = Math.max(1, st.xs[M.nc + 1]);
    st.ht = Math.max(1, st.ys[M.nr + 1]);
  };

  const measure = () => {
    if (!st.M) return;
    st.w = host.clientWidth;
    st.fit = Math.max(0.05, Math.min(1.5, (host.clientWidth - 2) / st.wt));
    st.base = baseScale();
    st.s = clamp(st.base * st.r);
    sizeSpacer();
    schedule();
    emitZoom();
  };

  // zoom ke skala baru dengan titik fokus (fx,fy) tetap di tempatnya
  const setScale = (ns, fx, fy) => {
    ns = clamp(ns);
    const o = st.s;
    if (Math.abs(ns - o) < 1e-4) return;
    const sl = host.scrollLeft, stp = host.scrollTop;
    st.s = ns; st.r = ns / st.base;
    sizeSpacer();
    host.scrollLeft = (sl + fx) * ns / o - fx;
    host.scrollTop = (stp + fy) * ns / o - fy;
    schedule();
    emitZoom();
  };

  function draw() {
    st.raf = 0;
    const M = st.M;
    if (!M) return;
    const vw = host.clientWidth, vh = host.clientHeight;
    if (!vw || !vh) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(vw * dpr), ph = Math.round(vh * dpr);
    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw; cv.height = ph;
      cv.style.width = vw + "px"; cv.style.height = vh + "px";
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, vw, vh);

    const s = st.s, sl = host.scrollLeft, stp = host.scrollTop, xs = st.xs, ys = st.ys, lock = st.lock;
    // rentang kolom & baris yang terlihat
    let c0 = 1, c1 = M.nc;
    while (c0 < M.nc && xs[c0 + 1] * s <= sl) c0++;
    while (c1 > c0 && xs[c1] * s >= sl + vw) c1--;
    let r0 = Math.max(1, Math.floor(stp / (RH * s)) + 1);
    let r1 = Math.min(M.nr, Math.floor((stp + vh) / (RH * s)) + 1);
    const inR = {}, inC = {};
    const rowsArr = [], colsArr = [];
    for (let r = r0; r <= r1; r++) { inR[r] = 1; rowsArr.push(r); }
    for (const r of [7, 8]) if (r <= M.nr && !inR[r]) { inR[r] = 1; rowsArr.push(r); }
    for (let c = c0; c <= c1; c++) { inC[c] = 1; colsArr.push(c); }
    if (lock) for (let c = 1; c <= 4 && c <= M.nc; c++) if (!inC[c]) { inC[c] = 1; colsArr.push(c); }

    const layers = [[], [], [], []];
    const add = (r, c, rs, cs) => {
      const hd = r === 7 || r === 8, fz = lock && c <= 4;
      let x = xs[c] * s - sl, y = ys[r] * s - stp;
      if (fz) x = Math.max(x, OFFS[c] * s);
      if (r === 7) y = Math.max(y, 0); else if (r === 8) y = Math.max(y, RH * s);
      const w = (xs[c + cs] - xs[c]) * s, h = rs * RH * s;
      if (x + w <= 0 || x >= vw || y + h <= 0 || y >= vh) return;
      layers[hd ? (fz ? 3 : 2) : (fz ? 1 : 0)].push({ r, c, x, y, w, h, hd });
    };
    for (let i = 0; i < rowsArr.length; i++) {
      const r = rowsArr[i];
      for (let j = 0; j < colsArr.length; j++) {
        const c = colsArr[j], k = r * 512 + c;
        if (st.cov[k]) continue;
        const sp = st.mgA[k];
        add(r, c, sp ? sp[0] : 1, sp ? sp[1] : 1);
      }
    }
    // sel gabungan yang sel awalnya di luar layar tetapi isinya masih terlihat
    for (let i = 0; i < st.starts.length; i++) {
      const [ra, ca, rs, cs] = st.starts[i];
      if (inR[ra] && inC[ca]) continue;
      const rowVis = !(ra + rs - 1 < r0 || ra > r1) || ra === 7 || ra === 8;
      const colVis = !(ca + cs - 1 < c0 || ca > c1) || (lock && ca <= 4);
      if (!rowVis || !colVis) continue;
      add(ra, ca, rs, cs);
    }

    const fontPx = 11 * s;
    const showText = fontPx >= 2.2;
    for (let li = 0; li < 4; li++) {
      const items = layers[li];
      if (!items.length) continue;
      // latar + garis tipis
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        ctx.fillStyle = it.hd ? "#f1f5f9" : "#fff";
        ctx.fillRect(it.x, it.y, it.w, it.h);
      }
      ctx.strokeStyle = "#eceff4";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        ctx.rect(Math.round(it.x) + 0.5, Math.round(it.y) + 0.5, Math.round(it.w), Math.round(it.h));
      }
      ctx.stroke();
      // garis tebal (kotak data)
      for (let i = 0; i < items.length; i++) {
        const it = items[i], cell = M.cells[it.r * 512 + it.c], cs = cell && cell.s;
        if (!cs || !(cs.bl || cs.br || cs.bt || cs.bb)) continue;
        const seg = (v, x1, y1, x2, y2) => {
          if (!v) return;
          ctx.strokeStyle = v === 2 ? "#111" : "#333";
          ctx.lineWidth = Math.max(1, (v === 2 ? 2 : 1) * Math.min(s, 1.5));
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        };
        const xl = Math.round(it.x) + 0.5, xr = Math.round(it.x + it.w) + 0.5, yt = Math.round(it.y) + 0.5, yb = Math.round(it.y + it.h) + 0.5;
        seg(cs.bl, xl, yt, xl, yb); seg(cs.br, xr, yt, xr, yb); seg(cs.bt, xl, yt, xr, yt); seg(cs.bb, xl, yb, xr, yb);
      }
      // teks
      if (showText) {
        ctx.fillStyle = "#0f172a";
        const pad = 3 * s;
        let lastBold = -1;
        for (let i = 0; i < items.length; i++) {
          const it = items[i], cell = M.cells[it.r * 512 + it.c];
          if (!cell || cell.v === undefined || cell.v === null || cell.v === "") continue;
          const cs = cell.s || {}, v = cell.v, isNum = typeof v === "number";
          const txt = isNum ? (cs.nf === 4 ? f2 : f0).format(v) : String(v);
          const b = cs.b ? 1 : 0;
          if (b !== lastBold) { ctx.font = (b ? "700 " : "400 ") + fontPx + "px " + FONT; lastBold = b; }
          const al = cs.h === "c" ? "center" : cs.h === "r" || isNum ? "right" : "left";
          const tx = al === "center" ? it.x + it.w / 2 : al === "right" ? it.x + it.w - pad : it.x + pad;
          const mid = cs.v === "c";
          ctx.save();
          ctx.beginPath(); ctx.rect(it.x, it.y, it.w, it.h); ctx.clip();
          ctx.textAlign = al;
          ctx.textBaseline = mid ? "middle" : "bottom";
          ctx.fillText(txt, tx, mid ? it.y + it.h / 2 : it.y + it.h - 2 * s);
          ctx.restore();
        }
      }
    }
  }

  // ---- gestur: cubit 2 jari + Ctrl/Cmd+scroll ----
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  let d0 = 0, s0 = 1;
  const ts = (ev) => {
    if (ev.touches.length === 2) {
      d0 = dist(ev.touches); s0 = st.s; st.pinch = true;
    }
  };
  const tm = (ev) => {
    if (ev.touches.length === 2 && st.pinch && d0 > 0) {
      ev.preventDefault();
      const r = host.getBoundingClientRect(), t = ev.touches;
      setScale(s0 * dist(t) / d0, (t[0].clientX + t[1].clientX) / 2 - r.left, (t[0].clientY + t[1].clientY) / 2 - r.top);
    }
  };
  const te = (ev) => { if (st.pinch && ev.touches.length < 2) { st.pinch = null; d0 = 0; } };
  const wh = (ev) => {
    if (!(ev.ctrlKey || ev.metaKey)) return;
    ev.preventDefault();
    const r = host.getBoundingClientRect();
    setScale(st.s * Math.exp(-ev.deltaY * 0.0025), ev.clientX - r.left, ev.clientY - r.top);
  };
  const onScroll = () => schedule();
  host.addEventListener("touchstart", ts, { passive: true });
  host.addEventListener("touchmove", tm, { passive: false });
  host.addEventListener("touchend", te, { passive: true });
  host.addEventListener("touchcancel", te, { passive: true });
  host.addEventListener("wheel", wh, { passive: false });
  host.addEventListener("scroll", onScroll, { passive: true });

  let lastW = host.clientWidth, lastH = host.clientHeight;
  let roRaf = 0;
  const ro = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(() => {
        if (roRaf) return;
        roRaf = requestAnimationFrame(() => {
          roRaf = 0;
          const w = host.clientWidth, h = host.clientHeight;
          if (!w || !h) return;
          if (Math.abs(w - lastW) >= 2) { lastW = w; lastH = h; measure(); }
          else if (Math.abs(h - lastH) >= 2) { lastH = h; schedule(); }
        });
      })
    : null;
  if (ro) ro.observe(host);

  return {
    set(M, lock) {
      const changedM = M !== st.M;
      st.lock = !!lock;
      if (changedM) { st.M = M; geometry(); measure(); } else schedule();
    },
    zin() { setScale(st.s * 1.25, host.clientWidth / 2, host.clientHeight / 2); },
    zout() { setScale(st.s / 1.25, host.clientWidth / 2, host.clientHeight / 2); },
    reset() { st.r = 1; measure(); host.scrollLeft = 0; host.scrollTop = 0; },
    fit() { st.r = Math.max(0.05, st.fit / (st.base || 1)); measure(); host.scrollLeft = 0; host.scrollTop = 0; },
    getScale: () => st.s,
    destroy() {
      cancelAnimationFrame(st.raf); cancelAnimationFrame(roRaf); clearTimeout(st.zt);
      if (ro) ro.disconnect();
      host.removeEventListener("touchstart", ts); host.removeEventListener("touchmove", tm);
      host.removeEventListener("touchend", te); host.removeEventListener("touchcancel", te);
      host.removeEventListener("wheel", wh); host.removeEventListener("scroll", onScroll);
      if (spacer.parentNode === host) host.removeChild(spacer);
    },
  };
}
