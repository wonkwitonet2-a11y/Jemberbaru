import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBkTeamEvalFromRows } from '../bkAdminApi.js';

const cust = (id: string, cat: string, block: string) => ({ id, name: id, cats: [cat], block, active: true });
const mk = (nama: string, area: string, days: any, customers: any[]) => ({ yl: { yl_id: 'YL' + area, nama, area }, data: { customers, days } });
const prod = (n: number) => ({ OM: n, OS: 0, YO: 0, YT: 0 });

// 2026-12-07 = Senin, 2026-12-14 = Senin
const A = mk('Area 01 Sari', '01', {
  '2026-12-07': { sv: { Pagi: { data: { tx: { r1: { ...prod(10) }, r2: { st: 'X' }, r3: { st: '-' }, p1: { ...prod(5), pb: true }, k1: { ...prod(7) } }, ib: [prod(3)] } } } },
  '2026-12-14': { sv: { Pagi: { data: { tx: { r1: { ...prod(20) }, r2: { ...prod(4) } } } } } },
}, [cust('r1', 'Rumah', 'Senin Pagi'), cust('r2', 'Rumah', 'Senin Pagi'), cust('r3', 'Rumah', 'Senin Pagi'), cust('r4', 'Rumah', 'Senin Pagi'), cust('p1', 'Pasar', 'Senin Pagi'), cust('k1', 'Kantor', 'Senin Pagi')]);
const B = mk('Area 02 Budi', '02', { '2026-12-07': { sv: { Sore: { data: { tx: { r1: { ...prod(8) } } } } } } }, [cust('r1', 'Rumah', 'Senin Sore')]);

test('rangkuman BK semua YL: total, Pagi/Sore, corong rumah, PB dijumlah dari semua YL', () => {
  const r = computeBkTeamEvalFromRows([A, B] as any, '2026-12');
  assert.equal(r.found, true);
  assert.equal(r.yls.length, 2);
  const d = r.days['2026-12-07'];
  assert.equal(d.team.yl, 2);
  assert.equal(d.team.tot, 10 + 5 + 7 + 3 + 8); // 33
  assert.equal(d.team.pagi, 25);
  assert.equal(d.team.sore, 8);
  // Rumah YL A: r1 beli, r2 ada orang tolak, r3 kosong, jadwal 4 ; YL B: r1 beli, jadwal 1
  assert.equal(d.team.plg, 5);
  assert.equal(d.team.rk, 4); // r1,r2,r3 (A) + r1 (B)
  assert.equal(d.team.ra, 3); // r1,r2 (A) + r1 (B)
  assert.equal(d.team.rb, 2);
  assert.equal(d.team.pbN, 1);
  assert.equal(d.team.pbBot, 5);
  assert.equal(d.team.cats.IB, 3);
  assert.equal(d.rows.length, 2);
});

test('rangkuman BK: pembanding hari yang sama minggu lalu & rekap mingguan', () => {
  const r = computeBkTeamEvalFromRows([A, B] as any, '2026-12');
  const d14 = r.days['2026-12-14'];
  assert.equal(d14.team.tot, 24);
  assert.equal(d14.prev.tot, 33); // 7 Des
  const w = r.weeks.find((x: any) => x.hasData && x.days === undefined && x.label.startsWith('14'));
  assert.ok(w);
  assert.equal((w as any).full.tot, 24);
  assert.equal((w as any).cmp.prevTot, 33); // senin 14 vs senin 7 saja (data baru sampai 14)
  assert.equal((w as any).rows.length, 1);
});

test('rangkuman BK: YL tanpa data BK diabaikan; tanpa data sama sekali = found:false', () => {
  assert.equal(computeBkTeamEvalFromRows([{ yl: { yl_id: 'X', nama: 'X', area: '09' }, data: null }] as any, '2026-12').found, false);
  assert.equal(computeBkTeamEvalFromRows([], '2026-12').found, false);
});
