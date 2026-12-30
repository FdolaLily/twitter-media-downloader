// Drive the real decoding functions with deterministic WebCodecs and HTML video events.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const source = readFileSync(join(__dirname, '../ios/gif-engine.js'), 'utf8');
const load = new Function('window', 'document', 'URL', 'VideoDecoder', 'EncodedVideoChunk',
  'performance', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
  source + '\nreturn { decodeAvc, seekFrames };');

function runtime({ decoder, video } = {}) {
  let now = 0;
  const timers = new Set();
  const schedule = repeat => (run, delay) => {
    const task = { run, delay, repeat, due: now + delay };
    timers.add(task);
    return task;
  };
  const clear = task => timers.delete(task);
  function advance(ms) {
    now += ms;
    for (const task of timers) {
      if (task.due > now) continue;
      if (task.repeat) task.due = now + task.delay;
      else clear(task);
      task.run();
    }
  }
  const document = { body: { dataset: {}, appendChild() {} }, createElement: () => video };
  const urls = { createObjectURL: () => 'blob:fixture', revokeObjectURL: url => { urls.revoked = url; } };
  const engine = load({}, document, urls, decoder, class {}, { now: () => now },
    schedule(true), clear, schedule(false), clear);
  return { ...engine, advance, timers, urls };
}

function decode(count, options = {}) {
  const counters = { fed: 0, queued: 0, painted: [], released: 0, closed: 0, flushes: 0 };
  class Decoder {
    constructor({ output }) { counters.output = output; }
    configure() {}
    get decodeQueueSize() { return counters.queued; }
    decode() {
      counters.fed++;
      if (options.buffered) counters.queued++;
    }
    flush() { counters.flushes++; return options.flush ? options.flush() : Promise.resolve(); }
    close() { counters.closed++; if (options.failClose) throw new Error('decoder.close'); }
  }
  const env = runtime({ decoder: Decoder });
  const times = Array.from({ length: count + 1 }, (_, i) => i / 25);
  const samples = Array.from({ length: count }, (_, i) => ({
    timestamp: i * 40000, key: !i, offset: i, size: 1,
  }));
  const task = env.decodeAvc(new ArrayBuffer(count), { count, times, avc: { samples } }, (_, index) => {
    if (options.paintError) throw options.paintError;
    counters.painted.push(index);
  });
  function emit(index) {
    if (counters.queued) counters.queued--;
    counters.output({
      timestamp: samples[index].timestamp,
      close() { counters.released++; if (options.failClose) throw new Error('frame.close'); },
    });
  }
  return { ...env, counters, emit, task };
}

test('解码队列瞬间清空也至多提前提交 24 帧，持续绘制不触发总时长超时', async () => {
  const { counters, emit, advance, task, timers } = decode(229);
  assert.equal(counters.fed, 24);
  for (let i = 0; i < 229; i++) {
    advance(500);
    emit(i);
    assert.equal(counters.fed, Math.min(i + 1 + 24, 229));
  }
  await task;
  assert.deepEqual(counters.painted, Array.from({ length: 229 }, (_, i) => i));
  assert.equal(counters.released, 229);
  assert.equal(counters.flushes, 1);
  assert.equal(counters.closed, 1);
  assert.equal(timers.size, 0);
});

test('队列最多 8 个输入，无 dequeue 通知时轮询和绘制均能续喂', async () => {
  const { counters, emit, advance, task } = decode(32, { buffered: true });
  assert.equal(counters.fed, 8);
  counters.queued = 0;
  advance(100);
  assert.equal(counters.fed, 16);
  for (let i = 0; i < 32; i++) {
    emit(i);
    assert.ok(counters.queued <= 8);
    assert.equal(counters.fed, Math.min(i + 17, 32));
  }
  await task;
  assert.equal(counters.flushes, 1);
});

test('8 秒无新帧或 flush 不结束时拒绝，关闭异常和迟到帧不影响结算', async () => {
  for (const count of [1, 40]) {
    const { counters, emit, advance, task, timers } = decode(count, {
      flush: () => new Promise(() => {}), failClose: true,
    });
    advance(7900);
    advance(100);
    await assert.rejects(task, /没有进展/);
    assert.equal(counters.flushes, count === 1 ? 1 : 0);
    assert.equal(timers.size, 0);
    emit(0);
    assert.equal(counters.released, 1);
    assert.equal(counters.closed, 1);
    assert.deepEqual(counters.painted, []);
  }
});

test('绘制和 flush 的原始异常不被清理错误覆盖', async () => {
  const paintError = new Error('paint');
  const pending = decode(32, { paintError, failClose: true });
  pending.emit(0);
  await assert.rejects(pending.task, err => err === paintError);
  assert.equal(pending.timers.size, 0);
  for (const flush of [() => { throw new Error('sync flush'); }, () => Promise.reject(new Error('async flush'))]) {
    const { task, timers } = decode(1, { flush, failClose: true });
    await assert.rejects(task, /flush/);
    assert.equal(timers.size, 0);
  }
});

function seek() {
  const listeners = new Map(), drawn = [];
  const video = {
    readyState: 2, duration: 0.02, current: 0,
    addEventListener(event, fn) { listeners.set(event, fn); },
    removeEventListener(event) { listeners.delete(event); },
    load() { listeners.get('loadeddata')?.(); },
    get currentTime() { return this.current; },
    set currentTime(target) {
      if (target < 0.01) {
        this.current = target;
        listeners.get('seeked')();
      } else {
        // The previous time is within 10 ms, but outside the requested frame.
        listeners.get('timeupdate')();
      }
    },
    removeAttribute() { throw new Error('already detached'); },
    remove() { this.removed = true; },
  };
  const env = runtime({ video });
  const task = env.seekFrames(new ArrayBuffer(1), { count: 2, times: [0, 0.01, 0.02] },
    frame => drawn.push(frame.currentTime));
  return { ...env, listeners, drawn, video, task };
}

test('逐帧定位忽略上一帧的迟到事件，缺少 seeked 时轮询实际时间', async () => {
  const { task, video, timers, advance, drawn, urls, listeners } = seek();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(drawn, [0.005]);
  video.current = 0.015;
  advance(25);
  await task;
  assert.deepEqual(drawn, [0.005, 0.015]);
  assert.equal(listeners.size, 0);
  assert.equal(timers.size, 0);
  assert.ok(video.removed);
  assert.equal(urls.revoked, 'blob:fixture');
});

test('逐帧等待 6 秒失败并释放视频资源，不把旧画面写成新帧', async () => {
  const { task, advance, timers, drawn, urls } = seek();
  await new Promise(resolve => setImmediate(resolve));
  advance(6000);
  await assert.rejects(task, /无法读取视频第/);
  assert.deepEqual(drawn, [0.005]);
  assert.equal(timers.size, 0);
  assert.equal(urls.revoked, 'blob:fixture');
});

// Run the Scriptable bridge independently of WebKit's own timers. Advancing a
// fake clock lets the suite cover a stuck native call without wall-clock sleeps.
function bridge(mode) {
  let now = 0, polls = 0, cleaned = false;
  const scheduled = new Set();
  const Timer = {
    schedule(ms, repeats, callback) {
      assert.equal(repeats, false);
      const tick = setImmediate(() => {
        scheduled.delete(tick);
        now += Math.max(10000, ms);
        callback();
      });
      scheduled.add(tick);
      return { invalidate() { clearImmediate(tick); scheduled.delete(tick); } };
    },
  };
  class WebView {
    async loadHTML() {}
    async evaluateJavaScript(code, useCallback) {
      assert.ok(!useCallback);
      if (code.startsWith('delete window.xm')) cleaned = true;
      if (code === 'window.xm.status()') {
        polls++;
        if (mode === 'hung') return new Promise(() => {});
        if (mode === 'frozen') return JSON.stringify({ pending: true, frames: 4 });
        if (polls <= 7) return JSON.stringify({ pending: true, frames: polls });
        return JSON.stringify({ size: 4 });
      }
      if (code === 'window.xm.take()') {
        if (mode === 'lost-block') return new Promise(() => {});
        return String.fromCharCode(327, 329, 326, 315);
      }
      return true;
    }
  }
  const fm = { temporaryDirectory: () => '/tmp', joinPath: (root, file) => root + '/' + file, fileExists: () => false };
  const js = readFileSync(join(__dirname, '../ios/convert.js'), 'utf8').replace('/*__GIF_ENGINE__*/', '"engine"');
  const convert = new Function('WebView', 'Timer', 'Date', 'FileManager', 'UUID', 'Data', js + '\nreturn makeGif;')(
    WebView, Timer, { now: () => now }, { local: () => fm }, { string: () => 'test' },
    { fromBytes: array => ({ getBytes: () => Array.from(array) }) });
  return { run: () => convert('https://video.twimg.com/fixture.mp4'), scheduled, cleaned: () => cleaned };
}

test('页面失联、编码停止推进和传输丢失均能退出，不再等待卡死的清理动作', async () => {
  for (const mode of ['hung', 'frozen', 'lost-block']) {
    const b = bridge(mode);
    await assert.rejects(b.run(), mode === 'frozen' ? /没有进展/ : /未响应/);
    assert.equal(b.scheduled.size, 0);
    assert.equal(b.cleaned(), mode === 'frozen');
  }
});

test('只要持续生成新帧就允许长视频完成，不按累计时间强制中止', async () => {
  const b = bridge('working');
  const data = await b.run();
  assert.deepEqual(data.getBytes(), [71, 73, 70, 59]);
  assert.equal(b.scheduled.size, 0);
  assert.ok(b.cleaned());
});
