import test from 'node:test';
import assert from 'node:assert/strict';
import { foldBkPlanIntoJossDb } from '../bkBreakdown.js';

const mkDb = () => ({ ylList: [{ kodeYl: 'YL01', area: '05', nama: 'Dewi' }], breakdownPlan: {}, breakdownPlanAt: {} });

test('rencana BK yang lebih baru dari admin masuk ke Joss beserta waktunya', () => {
  const db: any = mkDb();
  db.breakdownPlan['2026-12'] = { '05': { pembagiTanggal: 25, days: { '3': { yo: 10, om: 0, os: 0, yt: 0 } } } };
  db.breakdownPlanAt['2026-12'] = { '3': 1000 };
  const r = foldBkPlanIntoJossDb(db, '05', { bd: { '2026-12-03': { OM: 5, OS: 6, YO: 7, YT: 8 } }, bdAt: { '2026-12-03': 2000 } });
  assert.equal(r.changed, true);
  assert.deepEqual(db.breakdownPlan['2026-12']['05'].days['3'], { yo: 7, om: 5, os: 6, yt: 8 });
  assert.equal(db.breakdownPlanAt['2026-12']['3'], 2000);
  assert.deepEqual(r.months, ['2026-12']);
});

test('rencana admin yang lebih baru atau sama tidak ditimpa BK', () => {
  const db: any = mkDb();
  db.breakdownPlan['2026-12'] = { '05': { pembagiTanggal: 25, days: { '3': { yo: 10, om: 0, os: 0, yt: 0 } } } };
  db.breakdownPlanAt['2026-12'] = { '3': 3000 };
  const r = foldBkPlanIntoJossDb(db, '05', { bd: { '2026-12-03': { OM: 5 } }, bdAt: { '2026-12-03': 2000 } });
  assert.equal(r.changed, false);
  assert.equal(db.breakdownPlan['2026-12']['05'].days['3'].yo, 10);
  const r2 = foldBkPlanIntoJossDb(db, '05', { bd: { '2026-12-03': { OM: 5 } }, bdAt: { '2026-12-03': 3000 } });
  assert.equal(r2.changed, false);
});

test('rencana kosong dari BK tidak menghapus rencana admin', () => {
  const db: any = mkDb();
  db.breakdownPlan['2026-12'] = { '05': { pembagiTanggal: 25, days: { '4': { yo: 9, om: 9, os: 9, yt: 9 } } } };
  const r = foldBkPlanIntoJossDb(db, '05', { bd: { '2026-12-04': { OM: 0, OS: 0, YO: 0, YT: 0 } }, bdAt: { '2026-12-04': 5000 } });
  assert.equal(r.changed, false);
  assert.equal(db.breakdownPlan['2026-12']['05'].days['4'].om, 9);
});

test('isi yang sama tidak ditulis ulang (mencegah putaran sinkron)', () => {
  const db: any = mkDb();
  db.breakdownPlan['2026-12'] = { '05': { pembagiTanggal: 25, days: { '5': { yo: 1, om: 2, os: 3, yt: 4 } } } };
  const r = foldBkPlanIntoJossDb(db, '05', { bd: { '2026-12-05': { YO: 1, OM: 2, OS: 3, YT: 4 } }, bdAt: { '2026-12-05': 9000 } });
  assert.equal(r.changed, false);
  assert.equal(db.breakdownPlanAt['2026-12']?.['5'], undefined);
});

test('membuat entri area baru bila belum ada, dan memakai kunci area yang sudah ada ("Area 05")', () => {
  const db: any = mkDb();
  foldBkPlanIntoJossDb(db, '05', { bd: { '2026-11-02': { OM: 3 } }, bdAt: { '2026-11-02': 100 } });
  assert.equal(db.breakdownPlan['2026-11']['05'].days['2'].om, 3);
  const db2: any = mkDb();
  db2.breakdownPlan['2026-12'] = { 'Area 05': { pembagiTanggal: 25, days: {} } };
  foldBkPlanIntoJossDb(db2, '05', { bd: { '2026-12-02': { OM: 3 } }, bdAt: { '2026-12-02': 100 } });
  assert.equal(db2.breakdownPlan['2026-12']['Area 05'].days['2'].om, 3);
  assert.equal(Object.keys(db2.breakdownPlan['2026-12']).length, 1);
});

test('data BK tanpa bd/bdAt atau tanggal rusak diabaikan tanpa error', () => {
  const db: any = mkDb();
  assert.equal(foldBkPlanIntoJossDb(db, '05', {}).changed, false);
  assert.equal(foldBkPlanIntoJossDb(db, '05', null).changed, false);
  assert.equal(foldBkPlanIntoJossDb(db, '05', { bd: { x: { OM: 1 } }, bdAt: { x: 5, '2026-12-01': 'abc' } }).changed, false);
});

test('breakdownPlanAtArea terpisah antar area: simpanan admin area 01 tidak menahan rencana BK area 05', () => {
  const db: any = {
    ylList: [
      { kodeYl: 'YL01', area: '01', nama: 'Ani' },
      { kodeYl: 'YL02', area: '05', nama: 'Dewi' },
    ],
    breakdownPlan: {
      '2026-12': {
        '01': { pembagiTanggal: 25, days: { '3': { yo: 99, om: 0, os: 0, yt: 0 } } },
        '05': { pembagiTanggal: 25, days: { '3': { yo: 10, om: 0, os: 0, yt: 0 } } },
      },
    },
    breakdownPlanAt: { '2026-12': { '3': 5000 } },
    breakdownPlanAtArea: {
      '2026-12': {
        '01': { '3': 5000 },
        '05': { '3': 1000 },
      },
    },
  };
  const r = foldBkPlanIntoJossDb(db, '05', {
    bd: { '2026-12-03': { OM: 4, OS: 5, YO: 6, YT: 7 } },
    bdAt: { '2026-12-03': 2000 },
  });
  assert.equal(r.changed, true);
  assert.deepEqual(db.breakdownPlan['2026-12']['05'].days['3'], { yo: 6, om: 4, os: 5, yt: 7 });
  assert.equal(db.breakdownPlanAtArea['2026-12']['05']['3'], 2000);
  assert.equal(db.breakdownPlanAtArea['2026-12']['01']['3'], 5000);

  // Sebaliknya jika admin area 05 lebih baru daripada BK, BK lama tidak menimpa admin
  const rOld = foldBkPlanIntoJossDb(db, '05', {
    bd: { '2026-12-03': { OM: 1, OS: 1, YO: 1, YT: 1 } },
    bdAt: { '2026-12-03': 1500 },
  });
  assert.equal(rOld.changed, false);
  assert.equal(db.breakdownPlan['2026-12']['05'].days['3'].yo, 6);
});

test('prioritas tanggal: realisasi > PDM > breakdown', async () => {
  const { pdmPlanOverride } = await import('../bkBreakdown.js');
  const r = pdmPlanOverride({
    pdmSebelum: { '2026-12-03': { yo: 12, om: 1 }, '2026-12-05': { yo: 25 } },
    realisasi: { '2026-12-05': { yo: 22 } },
  });
  assert.deepEqual(r['2026-12-03'], { YO: 12, OM: 1, OS: 0, YT: 0 });
  assert.equal(r['2026-12-05'], undefined);
});

test('nextScheduledVisitDate: ganjil, genap, center, skip/add, manual, dan lintas bulan', async () => {
  const { nextScheduledVisitDate } = await import('../bkBreakdown.js');
  // 2026-12-07 Senin (1), ganjil -> Rabu 2026-12-09 (3)
  assert.equal(nextScheduledVisitDate('2026-12-07', { cfg: { mode: 'ganjil' } }), '2026-12-09');
  // 2026-12-11 Jumat (5), ganjil -> Senin 2026-12-14 (1)
  assert.equal(nextScheduledVisitDate('2026-12-11', { cfg: { mode: 'ganjil' } }), '2026-12-14');
  // skip tgl 9 -> lompat ke Jumat 2026-12-11
  assert.equal(
    nextScheduledVisitDate('2026-12-07', { cfg: { mode: 'ganjil' }, skip: { '2026-12-09': true } }),
    '2026-12-11'
  );
  // add tgl 8 -> tgl 8 terpilih meski ganjil
  assert.equal(
    nextScheduledVisitDate('2026-12-07', { cfg: { mode: 'ganjil' }, add: { '2026-12-08': true } }),
    '2026-12-08'
  );
  // genap: Selasa 2026-12-08 -> Kamis 2026-12-10
  assert.equal(nextScheduledVisitDate('2026-12-08', { cfg: { mode: 'genap' } }), '2026-12-10');
  // center: Sabtu 2026-12-12 -> Senin 2026-12-14 (lewati Minggu)
  assert.equal(nextScheduledVisitDate('2026-12-12', { cfg: { mode: 'center' } }), '2026-12-14');
  // lintas bulan: Rabu 2026-12-30 ganjil -> Jumat 2027-01-01
  assert.equal(nextScheduledVisitDate('2026-12-30', { cfg: { mode: 'ganjil' } }), '2027-01-01');
  // mode manual mengikuti tanggal rencana berikutnya
  assert.equal(
    nextScheduledVisitDate('2026-12-07', { cfg: { mode: 'manual' } }, ['2026-12-10', '2026-12-15']),
    '2026-12-10'
  );
});

test('pdmHariIni tanggal D menggantikan breakdown kunjungan berikutnya (bukan realisasi)', async () => {
  const { pdmPlanOverride, nextScheduledVisitDate } = await import('../bkBreakdown.js');
  const nextVisitFn = (d: string) => nextScheduledVisitDate(d, { cfg: { mode: 'ganjil' } });

  const r = pdmPlanOverride({
    pdmSebelum: { '2026-12-07': { yo: 5000, om: 3000, os: 1500, yt: 500 } },
    pdmHariIni: { '2026-12-07': { yo: 4500, om: 2700, os: 1300, yt: 500 } }, // total 9000
    pdmPrev: { date: '2026-11-30', YO: 4000, OM: 2000, OS: 1000, YT: 500 }, // next visit: 2026-12-02
    realisasi: { '2026-12-07': { yo: 4800, om: 2900, os: 1400, yt: 400 } },
    nextVisitFn,
  });

  // 2026-12-07 sudah terealisasi -> tidak masuk override
  assert.equal(r['2026-12-07'], undefined);
  // 2026-12-09 kunjungan berikutnya setelah 2026-12-07 -> dapat 9000
  assert.deepEqual(r['2026-12-09'], { YO: 4500, OM: 2700, OS: 1300, YT: 500 });
  // Lintas bulan dari 2026-11-30 -> masuk 2026-12-02
  assert.deepEqual(r['2026-12-02'], { YO: 4000, OM: 2000, OS: 1000, YT: 500 });

  // Bila edit manual breakdown tanggal 9 LEBIH BARU daripada simpan LHPP tanggal 7, edit manual menang
  const rManualNewer = pdmPlanOverride({
    pdmHariIni: { '2026-12-07': { yo: 4500, om: 2700, os: 1300, yt: 500 } },
    nextVisitFn,
    pdmAt: { '2026-12-07': 2000 },
    breakdownAt: { '2026-12-09': 3000 },
  });
  assert.equal(rManualNewer['2026-12-09'], undefined);

  // Bila 2026-12-09 sudah punya realisasi, pdmHariIni 2026-12-07 tidak menimpanya
  const rRealized = pdmPlanOverride({
    pdmHariIni: { '2026-12-07': { yo: 4500, om: 2700, os: 1300, yt: 500 } },
    realisasi: { '2026-12-09': { yo: 4400, om: 2600, os: 1200, yt: 400 } },
    nextVisitFn,
  });
  assert.equal(rRealized['2026-12-09'], undefined);
});
