/**
 * Menempelkan jejak GPS ke jalan (road snapping) lewat OSRM publik.
 * 1) /match  (map matching) → paling akurat bila titik GPS cukup rapat
 * 2) /route  (rute antar titik) → cadangan bila titik jarang
 * Bila semua gagal / offline → null (pemanggil tetap memakai garis lurus).
 */
export type LL = [number, number]; // [lat, lng]

const BASE = "https://router.project-osrm.org";
const cache = new Map<string, LL[] | null>();

function jarakM(a: LL, b: LL): number {
  const R = 6371000, rad = Math.PI / 180;
  const dLa = (b[0] - a[0]) * rad, dLn = (b[1] - a[1]) * rad;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function siapkan(pts: LL[], maks = 90): LL[] {
  const out: LL[] = [];
  for (const p of pts) if (!out.length || jarakM(out[out.length - 1], p) >= 8) out.push(p);
  const last = pts[pts.length - 1];
  if (out.length && out[out.length - 1] !== last && jarakM(out[out.length - 1], last) > 0) out.push(last);
  if (out.length <= maks) return out;
  const hasil: LL[] = [];
  for (let i = 0; i < maks; i++) hasil.push(out[Math.round((i * (out.length - 1)) / (maks - 1))]);
  return hasil;
}

async function ambil(url: string): Promise<any | null> {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(to);
  }
}

const keLL = (coords: number[][]): LL[] => coords.map((c) => [c[1], c[0]] as LL);

export async function snapRoute(raw: LL[]): Promise<LL[] | null> {
  if (raw.length < 2 || (typeof navigator !== "undefined" && navigator.onLine === false)) return null;
  const pts = siapkan(raw);
  if (pts.length < 2) return null;
  const key = pts.map((p) => p[0].toFixed(5) + "," + p[1].toFixed(5)).join(";");
  if (cache.has(key)) return cache.get(key)!;
  const path = pts.map((p) => p[1].toFixed(6) + "," + p[0].toFixed(6)).join(";");

  let hasil: LL[] | null = null;

  const m = await ambil(
    `${BASE}/match/v1/driving/${path}?geometries=geojson&overview=full&tidy=true&gaps=ignore&radiuses=${pts.map(() => 45).join(";")}`
  );
  if (m && m.code === "Ok" && Array.isArray(m.matchings) && m.matchings.length) {
    const gabung: LL[] = [];
    m.matchings.forEach((mt: any) => gabung.push(...keLL(mt.geometry.coordinates)));
    // Tolak hasil match yang jauh lebih panjang dari jejak asli (salah tempel)
    const pj = (a: LL[]) => a.reduce((s, p, i) => (i ? s + jarakM(a[i - 1], p) : 0), 0);
    if (gabung.length > 1 && pj(gabung) <= pj(pts) * 2.5 + 200) hasil = gabung;
  }

  if (!hasil) {
    const r = await ambil(`${BASE}/route/v1/driving/${path}?geometries=geojson&overview=full&continue_straight=false`);
    if (r && r.code === "Ok" && r.routes && r.routes[0]) hasil = keLL(r.routes[0].geometry.coordinates);
  }

  cache.set(key, hasil);
  return hasil;
}
