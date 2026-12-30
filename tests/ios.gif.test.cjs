// Run the installed script with a local file store and intercepted media.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright-core');
const { makeVideo } = require('./fixtures/ios-video.cjs');

const source = JSON.parse(readFileSync(join(process.argv[2], 'X-Media-v9.scriptable'), 'utf8')).script;
const AsyncFunction = (async () => {}).constructor;
const run = new AsyncFunction('args', 'WebView', 'Request', 'Script', 'FileManager', 'UUID', 'Data', 'Timer', source);
const url = 'https://video.twimg.com/fixture/numbered.mp4';
const id = '1900000000000000001';

// Playwright automatically awaits promises. Check the immediate value first
// so a WebView command cannot accidentally return a promise across the bridge.
function evaluateInWebView(page, js) {
  return page.evaluate(js => {
    const immediate = eval(js);
    if (immediate != null && !['boolean', 'string', 'number'].includes(typeof immediate)) {
      throw new Error('Unsupported immediate WebView result: ' + Object.prototype.toString.call(immediate));
    }
    return immediate;
  }, js);
}

// Decode the output independently. Reading just the header misses stale or reordered frames.
async function inspect({ dark, fps }) {
  const data = new Uint8Array(await (await fetch('/result.gif')).arrayBuffer());
  const decoder = new ImageDecoder({ type: 'image/gif', data });
  await decoder.tracks.ready;
  await decoder.completed;
  const count = decoder.tracks.selectedTrack.frameCount;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const ids = [], times = [], markers = [], backgrounds = [];
  const video = document.createElement('video');
  if (dark) {
    video.muted = video.playsInline = true;
    video.src = URL.createObjectURL(await (await fetch('/reference.mp4')).blob());
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(video.error);
      video.load();
    });
  }
  const probe = () => [0.25, 0.75].map(x =>
    [...ctx.getImageData(x * canvas.width, canvas.height - 16, 1, 1).data]);
  let elapsed = 0;
  for (let i = 0; i < count; i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    canvas.width = image.displayWidth;
    canvas.height = image.displayHeight;
    ctx.drawImage(image, 0, 0);
    elapsed += image.duration / 1000;
    times.push(elapsed);
    image.close();
    let n = 0;
    for (let bit = 0; bit < 8; bit++) {
      const x = (12 + bit * 12) * canvas.width / window.fixtureWidth;
      const y = 12 * canvas.height / window.fixtureHeight;
      if (ctx.getImageData(x, y, 1, 1).data[0] > 128) n |= 1 << bit;
    }
    ids.push(n);
    const x = (Math.floor(i * (window.fixtureWidth - 20) / count) + 10) * canvas.width / window.fixtureWidth;
    const y = (Math.max(24, window.fixtureHeight / 2) + 10) * canvas.height / window.fixtureHeight;
    markers.push([...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)]);
    if (dark) {
      // Compare to decoded AVC, not the pre-compression canvas colours.
      const gif = probe();
      await new Promise((resolve, reject) => {
        video.onseeked = resolve;
        video.onerror = () => reject(video.error);
        video.currentTime = (i + 0.5) / fps;
      });
      ctx.drawImage(video, 0, 0);
      backgrounds.push({ gif, source: probe() });
    }
  }
  if (dark) URL.revokeObjectURL(video.src);
  decoder.close();
  return { ids, times, markers, backgrounds, width: canvas.width, size: data.byteLength };
}

function checkBackground(frames) {
  const levels = type => [0, 1].map(panel => [...new Set(frames.map(frame => frame[type][panel][0]))]);
  console.log('Black / dark grey levels', { source: levels('source'), gif: levels('gif') });
  for (const [i, { gif, source }] of frames.entries()) {
    assert.ok(source[0][0] <= 2 && source[1][0] >= 9 && source[1][0] <= 15, 'Invalid dark fixture');
    assert.notDeepEqual(gif[0], gif[1], 'Black and dark grey merged at frame ' + i);
    for (const panel of [0, 1]) {
      assert.equal(gif[panel][3], 255);
      for (let channel = 0; channel < 3; channel++) {
        const expected = source[panel][channel];
        const tolerance = expected === 0 ? 0 : 2;
        assert.ok(Math.abs(gif[panel][channel] - expected) <= tolerance,
          'Dark panel at frame ' + i + ': ' + gif[panel] + ' vs source ' + source[panel]);
        const baseline = frames[0];
        if (expected === baseline.source[panel][channel]) {
          assert.ok(Math.abs(gif[panel][channel] - baseline.gif[panel][channel]) <= 1,
            'Static background flickered at frame ' + i);
        }
      }
    }
  }
}

async function exercise(browser, { fps, count, width, height, noise, dark, seek, native, choice, invalid }) {
  const page = await browser.newPage();
  let mp4, output, temp, requested = false, lookups = 0, fetches = 0, sequence = 0;
  let starts = 0, polls = 0, takes = 0;
  const local = new Map([['/album', true], ['/scratch', true], ['/cache', true]]);
  const times = new Map();
  const albumWrites = [];
  const gifWrites = [];
  function store(path, value) {
    if (path.startsWith('/album/')) albumWrites.push(path);
    if (path.endsWith('.gif')) gifWrites.push(path);
    local.set(path, value);
    times.set(path, new Date());
  }
  const fm = {
    joinPath: (dir, name) => dir + '/' + name,
    bookmarkExists: () => true, bookmarkedPath: () => '/album',
    isDirectory: p => local.get(p) === true,
    fileExists: p => local.has(p),
    isFileStoredIniCloud: () => false, temporaryDirectory: () => '/scratch', cacheDirectory: () => '/cache',
    createDirectory(p) { store(p, true); },
    write: store, writeString: store,
    read: p => local.get(p), readString: p => local.get(p),
    modificationDate: p => times.get(p),
    listContents(p) {
      return [...local.keys()].filter(file => file.startsWith(p + '/'))
        .map(file => file.slice(p.length + 1)).filter(name => !name.includes('/'));
    },
    remove(p) {
      for (const file of local.keys()) {
        if (file === p || file.startsWith(p + '/')) {
          local.delete(file);
          times.delete(file);
        }
      }
    },
  };
  try {
    await page.route('**/*', route => {
      const target = route.request().url();
      if (target === 'https://fixture.test/') return route.fulfill({ contentType: 'text/html', body: '<body></body>' });
      if (target === 'https://fixture.test/reference.mp4') return route.fulfill({ contentType: 'video/mp4', body: mp4 });
      if (target === 'https://fixture.test/source.mp4') return route.fulfill({
        contentType: 'video/mp4', body: local.get(temp + '/source.mp4'),
      });
      if (target === 'https://fixture.test/result.gif') return route.fulfill({
        contentType: 'image/gif', body: local.get('/album/' + output),
      });
      if (target === url) fetches++;
      if (target === url && !native) return route.fulfill({
        contentType: 'video/mp4', body: mp4, headers: { 'Access-Control-Allow-Origin': '*' },
      });
      return route.abort();
    });
    await page.goto('https://fixture.test/');
    mp4 = invalid ? Buffer.from('invalid MP4') :
      Buffer.from(await page.evaluate(makeVideo, { fps, count, width, height, noise, dark }));
    await page.evaluate(([w, h, forceSeek]) => {
      window.fixtureWidth = w;
      window.fixtureHeight = h;
      if (forceSeek) window.VideoDecoder = undefined;
    }, [width, height, seek]);
    class WebView {
      async loadRequest(req) {
        assert.equal(new URL(req.url).searchParams.get('id'), id);
        lookups++;
        this.embed = true;
      }
      async loadHTML(html) {
        await page.setContent(html);
      }
      async loadFile(path) {
        assert.match(path, /^file:\/\/\/scratch\/xm-[a-f0-9-]+\/local\.html$/i);
        temp = path.slice('file://'.length, -'/local.html'.length);
        assert.ok(this.shouldAllowRequest({ url: 'file://' + temp + '/source.mp4' }));
        assert.ok(!this.shouldAllowRequest({ url: 'file:///private/file.mp4' }));
        await page.setContent(local.get(temp + '/local.html'));
      }
      async evaluateJavaScript(js, callback) {
        if (this.embed) {
          return JSON.stringify({ post: { id_str: id, mediaDetails: [{
            type: 'animated_gif', video_info: { variants: [{ url, content_type: 'video/mp4' }] },
          }] } });
        }
        assert.ok(this.shouldAllowRequest({ url }));
        assert.ok(!this.shouldAllowRequest({ url: 'https://other.test/' }));
        assert.ok(!js.includes(url), 'Code must not contain media addresses');
        assert.ok(!callback, 'GIF conversion must not wait for WebView completion callbacks');
        if (js.startsWith('window.xm.start(')) starts++;
        if (js === 'window.xm.status()') polls++;
        if (js === 'window.xm.take()') takes++;
        const response = await evaluateInWebView(page, js);
        if (typeof response === 'string') assert.ok(response.length <= 256 * 1024);
        return response;
      }
    }
    class Request {
      constructor(address) { this.url = address; }
      async load() {
        assert.equal(this.url, url);
        requested = true;
        assert.equal(this.onRedirect(), null);
        this.response = { statusCode: 200, mimeType: 'video/mp4' };
        return mp4;
      }
    }
    const uuid = { string: () => '0123456789abcdef01234567' + (++sequence).toString(16).padStart(8, '0') };
    async function invoke(shortcutParameter) {
      const outputs = [];
      let completed = 0;
      const script = { setShortcutOutput(value) { outputs.push(value); }, complete() { completed++; } };
      const timers = new Set();
      const Timer = {
        schedule(ms, repeats, callback) {
          assert.equal(repeats, false);
          const handle = setTimeout(() => {
            timers.delete(handle);
            callback();
          }, ms);
          timers.add(handle);
          return { invalidate() { clearTimeout(handle); timers.delete(handle); } };
        },
      };
      // Enforce a test deadline outside the page, even if its event loop stalls.
      let deadline;
      try {
        await Promise.race([
          run({ shortcutParameter }, WebView, Request, script, { local: () => fm }, uuid,
            { fromBytes: bytes => Buffer.from(bytes) }, Timer),
          new Promise((_, reject) => {
            deadline = setTimeout(() => reject(new Error('GIF script did not finish')), 90000);
          }),
        ]);
        assert.equal(timers.size, 0, 'Script left timers running');
      } finally {
        clearTimeout(deadline);
        for (const timer of timers) clearTimeout(timer);
      }
      assert.equal(outputs.length, 1);
      assert.equal(completed, 1);
      assert.equal(lookups, 1, 'A menu reply should not resolve the post again');
      assert.deepEqual(fm.listContents('/scratch'), [], 'Temporary source should have been cleaned up');
      return outputs[0];
    }
    output = await invoke(id);
    if (invalid) {
      assert.match(output, /^ERROR .*MP4/);
      return;
    }
    if (count / fps > 120) {
      assert.match(output, /^ERROR .*120 秒/);
      return;
    }
    assert.equal(fetches, 1);
    if (choice !== undefined) {
      const [header, ...labels] = output.split('\n');
      assert.match(header, /^MENU [0-9a-f]{32}$/);
      assert.equal(labels.length, 3);
      for (const [i, tier] of ['大', '中', '小'].entries()) {
        assert.ok(labels[i].startsWith((i + 1) + ' · 第 1 项 · GIF ' + tier + ' · '), labels[i]);
        assert.match(labels[i], /[≤约]\s*\d+(?:\.\d+)?\s*MiB/);
      }
      assert.ok(!output.includes(url));
      const token = header.slice(5);
      const cache = '/cache/X-Media-v9-menus/' + token;
      assert.deepEqual(fm.listContents(cache), ['state.json']);
      assert.equal(starts, 1);
      assert.ok(polls > 0);
      assert.equal(takes, 0, 'No GIF bytes should cross the bridge before selection');
      assert.deepEqual(gifWrites, [], 'No GIF should be staged before selection');
      assert.deepEqual(albumWrites, []);
      // Native menu cancellation ends the shortcut without resuming the script.
      if (choice === -1) return;
      output = await invoke(token + ':' + (choice + 1));
      assert.equal(fetches, 2, 'Each tier needs one new fetch of the source video');
      assert.equal(starts, 2, 'The selected tier should encode directly');
      assert.equal(fm.fileExists(cache), false, 'Consumed menu should be removed');
    }
    assert.match(output, /^xm9-[0-9a-f]{32}-1\.gif$/);
    assert.ok(takes > 0, 'Expected a GIF transfer after conversion');
    assert.deepEqual(albumWrites, ['/album/' + output]);
    assert.equal(requested, !!native);
    const result = await page.evaluate(inspect, { dark, fps });
    assert.deepEqual(result.ids, Array.from({ length: count }, (_, i) => i));
    if (dark) checkBackground(result.backgrounds);
    const colors = [[249, 115, 22], [45, 212, 191], [96, 165, 250]];
    if (!noise) result.markers.forEach((color, index) => {
      assert.ok(color.every((value, channel) => Math.abs(value - colors[index % 3][channel]) < 48),
        'Moving marker lost its colour at frame ' + index + ': ' + color);
    });
    assert.equal(result.times.at(-1), Math.round(count * 100 / fps) * 10);
    assert.ok(result.size <= ([20, 10, 5][choice] || 10) * 1024 ** 2);
    if (choice === 0) assert.ok(result.size > 10 * 1024 ** 2);
    if (choice > 0) assert.ok(result.width < width);
    else assert.equal(result.width, width);
    console.log('GIF verified', { fps, count, ms: result.times.at(-1), width: result.width, bytes: result.size });
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.TMD_BROWSER || 'msedge' });
  try {
    await exercise(browser, { fps: 12, count: 32, width: 192, height: 128, dark: true });
    if (process.argv.includes('--dark-only')) return;
    await exercise(browser, { fps: 12, count: 60, width: 160, height: 90 });
    await exercise(browser, { fps: 12, count: 216, width: 160, height: 90 });
    await exercise(browser, { fps: 1, count: 120, width: 160, height: 90 });
    await exercise(browser, { fps: 1, count: 121, width: 160, height: 90 });
    await exercise(browser, { fps: 30, count: 61, width: 160, height: 90, seek: true });
    await exercise(browser, { fps: 24, count: 48, width: 320, height: 180, native: true, noise: true });
    for (const choice of [0, 1, 2, -1]) {
      await exercise(browser, { fps: 24, count: 64, width: 640, height: 360, noise: true, choice });
    }
    await exercise(browser, { invalid: true });
  } finally { await browser.close(); }
})();
