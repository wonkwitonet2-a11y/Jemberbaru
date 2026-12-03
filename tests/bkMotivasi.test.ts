import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBkMotivasi, motivasiVersion, currentBkMotivasi } from '../bkMotivasi.js';
import { createBkService, memoryRepo, sha256 } from '../bkApi.js';
import { applyMot, syncState } from '../src/bk/jossSync.js';

const CFG = { list: ['A', 'B', 'C'], terpilih: ['Semangat!', '  Tetap   senyum ', 'Semangat!', ''], intervalDetik: 5, enabled: false };

test('motivasi BK: hanya kalimat terpilih, rapi, tanpa duplikat; saklar BK terpisah dari Running Text YL', () => {
  const b = buildBkMotivasi(CFG);
  assert.deepEqual(b.items, ['Semangat!', 'Tetap senyum']);
  assert.equal(b.on, true); // enabled(YL)=false tidak mematikan BK
  assert.equal(b.iv, 10); // minimal 10 detik
  assert.equal(buildBkMotivasi({ ...CFG, bkEnabled: false }).on, false);
  assert.equal(buildBkMotivasi({ terpilih: [] }).on, false); // tanpa kalimat = tidak tampil
  assert.equal(buildBkMotivasi(null).on, false);
});

test('motivasi BK: dibatasi 60 kalimat x 160 huruf (hemat egress & memori)', () => {
  const many = Array.from({ length: 200 }, (_, i) => 'k' + i + 'x'.repeat(300));
  const b = buildBkMotivasi({ terpilih: many });
  assert.equal(b.items.length, 60);
  assert.ok(b.items.every((t: string) => t.length <= 160));
});

test('versi motivasi stabil bila sama dan berubah bila kalimat / saklar / interval berubah', () => {
  const a = currentBkMotivasi(CFG);
  assert.equal(a.v, currentBkMotivasi({ ...CFG }).v);
  assert.ok(a.v > 0);
  assert.notEqual(currentBkMotivasi({ ...CFG, terpilih: [...CFG.terpilih, 'Baru'] }).v, a.v);
  assert.notEqual(currentBkMotivasi({ ...CFG, bkEnabled: false }).v, a.v);
  assert.notEqual(currentBkMotivasi({ ...CFG, intervalDetik: 60 }).v, a.v);
  assert.equal(currentBkMotivasi({ ...CFG, bkEnabled: false }).items.length, 0);
  assert.equal(motivasiVersion(buildBkMotivasi(CFG)), a.v);
});

const makeSvc = (cfg: any) => {
  const repo = memoryRepo({ yl: [{ yl_id: 'YL001', token_hash: sha256('token-rahasia-1'), aktif: true }] });
  return createBkService(repo, { getMotivasi: () => cfg });
};
const auth = { yl: 'YL001', token: 'token-rahasia-1' };

test('pull: kalimat motivasi dikirim bila versi HP beda, TIDAK dikirim bila sama (hemat egress)', async () => {
  const svc = makeSvc(CFG);
  const r1 = await svc.pull({ ...auth, since_op: 0, seragam_v: 0 });
  assert.equal(r1.status, 200);
  assert.ok(r1.body.mot && r1.body.mot.v > 0 && r1.body.mot.items.length === 2);
  const r2 = await svc.pull({ ...auth, since_op: 0, seragam_v: 0, mot_v: r1.body.mot.v });
  assert.equal(r2.body.mot, undefined);
});

test('pull: admin mematikan banner BK → HP menerima on:false dan daftar kosong', async () => {
  const svc = makeSvc({ ...CFG, bkEnabled: false });
  const r = await svc.pull({ ...auth, since_op: 0, seragam_v: 0, mot_v: 1 });
  assert.equal(r.body.mot.on, false);
  assert.deepEqual(r.body.mot.items, []);
});

test('bootstrap selalu membawa motivasi; tanpa getMotivasi sinkron tetap jalan', async () => {
  const b = await makeSvc(CFG).bootstrap(auth);
  assert.equal(b.status, 200);
  assert.equal(b.body.mot.on, true);
  const repo = memoryRepo({ yl: [{ yl_id: 'YL001', token_hash: sha256('token-rahasia-1'), aktif: true }] });
  const p = await createBkService(repo).pull({ ...auth, since_op: 0, seragam_v: 0 });
  assert.equal(p.status, 200);
  assert.equal(p.body.mot, undefined);
});

test('jossSync: applyMot menyimpan di data BK, dan TIDAK ikut dikirim balik ke Joss', () => {
  const n: any = {};
  assert.equal(applyMot(n, { v: 7, on: true, iv: 30, items: ['a', 'b', 5, ''] }), true);
  assert.deepEqual(n.mot, { v: 7, on: true, iv: 30, items: ['a', 'b'] });
  assert.equal(applyMot({}, null), false);
  const out: any = syncState({ customers: [], days: {}, mot: n.mot, pk: { v: 1, items: [] } } as any);
  assert.equal('mot' in out, false);
  assert.equal('pk' in out, false);
});
