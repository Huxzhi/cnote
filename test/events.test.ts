import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Component } from '../src/components/Component.ts';
import { Events } from '../src/events.ts';

class TestEvents extends Events {
  fire(n) { this.trigger('ping', n); }
  fireOther() { this.trigger('other'); }
}

test('on/trigger delivers arguments to all listeners of that event only', () => {
  const ev = new TestEvents();
  const got = [];
  ev.on('ping', (n) => got.push(['a', n]));
  ev.on('ping', (n) => got.push(['b', n]));
  ev.on('other', () => got.push(['other']));
  ev.fire(7);
  assert.deepEqual(got, [['a', 7], ['b', 7]]);
});

test('unsubscribe stops delivery; triggering with no listeners is a no-op', () => {
  const ev = new TestEvents();
  let count = 0;
  const off = ev.on('ping', () => { count += 1; });
  ev.fire(1);
  off();
  ev.fire(2);
  assert.equal(count, 1);
  ev.fireOther(); // 无监听器，不抛错
});

test('a listener may unsubscribe itself during dispatch without breaking others', () => {
  const ev = new TestEvents();
  const got = [];
  const offA = ev.on('ping', () => { got.push('a'); offA(); });
  ev.on('ping', () => got.push('b'));
  ev.fire(0);
  ev.fire(0);
  assert.deepEqual(got, ['a', 'b', 'b']);
});

test('Component unloads disposers in reverse order and is reusable', () => {
  const c = new Component();
  const order = [];
  c.register(() => order.push(1));
  c.register(() => order.push(2));
  c.unload();
  assert.deepEqual(order, [2, 1]);
  c.unload(); // 已清空，无副作用
  assert.deepEqual(order, [2, 1]);
  c.register(() => order.push(3));
  c.unload();
  assert.deepEqual(order, [2, 1, 3]);
});
