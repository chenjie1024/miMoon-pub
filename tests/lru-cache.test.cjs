// LRU 缓存：固定容量、命中刷新顺序、超容量淘汰最久未用的键。

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLruCache } = require('../electron/main/services/lru-cache.cjs');

test('超出容量时淘汰最久未用的键', () => {
  const cache = createLruCache(2);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.size, 2);
  cache.set('c', 3);
  assert.equal(cache.size, 2);
  assert.equal(cache.has('a'), false);
  assert.equal(cache.get('b'), 2);
  assert.equal(cache.get('c'), 3);
  assert.deepEqual(cache.keys(), ['b', 'c']);
});

test('命中会刷新顺序，之后不会被优先淘汰', () => {
  const cache = createLruCache(2);
  cache.set('a', 1);
  cache.set('b', 2);
  // 读一下 a，让 b 变成最久未用。
  assert.equal(cache.get('a'), 1);
  cache.set('c', 3);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('a'), 1);
  // get('a') 之后 c 是最久未用；顺序按“最近使用”从旧到新。
  assert.deepEqual(cache.keys(), ['c', 'a']);
});

test('同键再次写入只更新值，不新增条目', () => {
  const cache = createLruCache(2);
  cache.set('a', 1);
  cache.set('a', 2);
  assert.equal(cache.size, 1);
  assert.equal(cache.get('a'), 2);
});

test('容量为 1 时只保留最后一个键', () => {
  const cache = createLruCache(1);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.size, 1);
  assert.equal(cache.has('a'), false);
  assert.equal(cache.get('b'), 2);
});

test('未命中返回 undefined，delete / clear 生效', () => {
  const cache = createLruCache(4);
  assert.equal(cache.get('missing'), undefined);
  assert.equal(cache.has('missing'), false);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.delete('a'), true);
  assert.equal(cache.has('a'), false);
  cache.clear();
  assert.equal(cache.size, 0);
});

test('非法容量回退为 1，不会出现无限增长', () => {
  for (const value of [undefined, 0, -3, NaN, 'x']) {
    const cache = createLruCache(value);
    assert.equal(cache.limit(), 1);
    cache.set('a', 1);
    cache.set('b', 2);
    assert.equal(cache.size, 1);
  }
});
