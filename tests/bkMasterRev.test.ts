import test from 'node:test';
import assert from 'node:assert/strict';
import { createBkService, memoryRepo, sha256 } from '../bkApi.js';

const yl = [{ yl_id: 'YL001', token_hash: sha256('token-rahasia-1'), aktif: true }];
const auth = { yl: 'YL001', token: 'token-rahasia-1' };
const svc = () => createBkService(memoryRepo({ yl, master: { YL001: { rev: 5, data: { bulan: '2026-12' } } } }));

test('pull: master dikirim bila HP belum punya / revisi beda, tidak dikirim bila revisi sama', async () => {
  const s = svc();
  assert.equal((await s.pull({ ...auth, since_op: 0, seragam_v: 0 })).body.master.rev, 5);
  assert.equal((await s.pull({ ...auth, since_op: 0, seragam_v: 0, master_rev: 4 })).body.master.rev, 5);
  assert.equal((await s.pull({ ...auth, since_op: 0, seragam_v: 0, master_rev: 5 })).body.master, null);
});
