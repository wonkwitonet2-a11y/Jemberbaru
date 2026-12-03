import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPkItems, pkVersion, currentPk, createPkService, jossPkMethods } from '../bkPk.js';
import { PK_DATA } from '../src/lib/productKnowledgeData.ts';

test('PK BK = isi PK Joss: tiap kategori jadi 1 topik, tiap tanya-jawab jadi 2 poin', () => {
  const items = buildPkItems();
  assert.equal(items.length, PK_DATA.length);
  PK_DATA.forEach((c, i) => assert.equal(items[i].isi.length, c.questions.length * 2));
  assert.match(items[0].isi[0], /^Tanya: /);
  assert.match(items[0].isi[1], /^Jawab: /);
});

test('versi PK berubah otomatis kalau isi Joss berubah, dan stabil kalau sama', () => {
  const a = currentPk();
  assert.equal(a.v, currentPk().v);
  assert.ok(a.v > 0);
  const lain = PK_DATA.map((c, i) => (i === 0 ? { ...c, questions: [{ q: 'x?', a: 'y' }, ...c.questions] } : c));
  assert.notEqual(currentPk(lain).v, a.v);
  assert.equal(pkVersion(buildPkItems(lain)), currentPk(lain).v);
});

test('layanan untuk HP mengirim PK Joss', async () => {
  const svc = createPkService(jossPkMethods());
  const pk = await svc.forHp();
  assert.ok(pk && pk.v > 0 && pk.items.length === PK_DATA.length);
});
