import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertText, step } from '../dist/monitor-state.js';

const HOUR = 3600_000;

test('chỉ báo khi lỗi ba lần liền, nhắc lại sau 6 giờ, báo khi đã ổn', () => {
  let states = new Map();
  const run = (problem, now) => {
    const r = step(states, [['app', problem]], now);
    states = r.next;
    return [r.down.length, r.up.length];
  };
  assert.deepEqual(run('hỏng', 0), [0, 0]);
  assert.deepEqual(run('hỏng', 1), [0, 0]);
  assert.deepEqual(run(undefined, 2), [0, 0], 'lỗi thoáng qua thì không báo gì');
  run('hỏng', 3); run('hỏng', 4);
  assert.deepEqual(run('hỏng', 5), [1, 0]);
  assert.deepEqual(run('hỏng', 6), [0, 0], 'không báo lặp mỗi phút');
  assert.deepEqual(run('hỏng', 5 + 6 * HOUR), [1, 0]);
  assert.deepEqual(run(undefined, 6 + 6 * HOUR), [0, 1]);
  assert.deepEqual(run(undefined, 7 + 6 * HOUR), [0, 0]);
});

test('nội dung cảnh báo', () => {
  assert.equal(alertText('a.vn', [], []), null);
  assert.match(alertText('a.vn', ['Ổ đầy'], ['Mất HTTPS']).title, /^\[Lỗi\]/);
  assert.match(alertText('a.vn', [], ['Mất HTTPS']).title, /^\[Đã ổn\]/);
});
