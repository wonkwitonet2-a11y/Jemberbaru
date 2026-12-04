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
