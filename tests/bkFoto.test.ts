import test from 'node:test';
import assert from 'node:assert/strict';
import { findFotoUrl, versionedUrl, validFotoDataUrl, isHttpUrl } from '../bkFoto.js';

const U = 'https://x.supabase.co/storage/v1/object/public/media/foto/dewi.jpg';

test('findFotoUrl: nama persis, nama bersih, dan kode area', () => {
  assert.equal(findFotoUrl({ Dewi: U }, ['Dewi'], '05')?.url, U);
  assert.equal(findFotoUrl({ 'Area 05 - Dewi Ati': U }, ['Dewi Ati'], '')?.url, U);
  assert.equal(findFotoUrl({ '05 Dewi': U }, ['Nama Lain'], 'A0007417 - YL017105')?.url, U);
});

test('findFotoUrl: data base64 dan alamat salah diabaikan, tidak error', () => {
  assert.equal(findFotoUrl({ Dewi: 'data:image/jpeg;base64,AAAA' }, ['Dewi'], '05'), null);
  assert.equal(findFotoUrl(null, ['Dewi'], '05'), null);
  assert.equal(findFotoUrl({}, [], ''), null);
  assert.equal(isHttpUrl('javascript:alert(1)'), false);
});

test('versionedUrl menambah penanda versi', () => {
  assert.equal(versionedUrl(U, 123), U + '?v=123');
  assert.equal(versionedUrl(U + '?a=1', 123), U + '?a=1&v=123');
  assert.equal(versionedUrl(U, 0), U);
});

test('validFotoDataUrl: hanya gambar base64 dan dibatasi ukuran', () => {
  assert.equal(validFotoDataUrl('data:image/jpeg;base64,/9j/4AAQ=='), true);
  assert.equal(validFotoDataUrl('data:text/html;base64,AAAA'), false);
  assert.equal(validFotoDataUrl('data:image/jpeg;base64,' + 'A'.repeat(500000)), false);
  assert.equal(validFotoDataUrl(null), false);
});
