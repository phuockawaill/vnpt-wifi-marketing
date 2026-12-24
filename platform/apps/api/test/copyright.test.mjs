import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkCopyright, NOTICE } from '../dist/copyright.js';

const top = path.join(import.meta.dirname, '..', '..', '..');
const license = path.join(top, 'LICENSE');

test('đủ dòng bản quyền thì chạy; gỡ khỏi giấy phép hoặc trang quản trị thì không khởi động', () => {
  checkCopyright(license, path.join(top, 'apps', 'admin', 'dist'));
  const dir = mkdtempSync(path.join(tmpdir(), 'bq-'));
  assert.throws(() => checkCopyright(path.join(dir, 'LICENSE'), dir), /LICENSE/);
  writeFileSync(path.join(dir, 'LICENSE'), readFileSync(license, 'utf8').replace('Nguyễn Văn Phước', 'Người khác'));
  assert.throws(() => checkCopyright(path.join(dir, 'LICENSE'), dir), /LICENSE/);
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'assets', 'index.js'), 'x');
  assert.throws(() => checkCopyright(license, dir), /trang quản trị/);
  writeFileSync(path.join(dir, 'assets', 'index.js'), `"${NOTICE}"`);
  checkCopyright(license, dir);
});
