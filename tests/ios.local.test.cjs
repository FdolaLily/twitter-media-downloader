const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

// Run the shipped Scriptable entry point. The resolver and GIF engine have
// their own suites, so only their browser work is replaced here.
const template = readFileSync(join(__dirname, '../ios/x-media.js'), 'utf8');
const AsyncFunction = (async () => {}).constructor;
const run = new AsyncFunction('args', 'Script', 'FileManager', 'Request', 'UUID', 'testResolve', 'testConvert',
  template.replace('/*__RESOLVER__*/', 'return await testResolve(postId, choose, state);')
    .replace('/*__CONVERTER__*/', 'return await testConvert(url, tier, edge);'));

const id = '1900000000000000001';
const photo = { url: 'https://pbs.twimg.com/media/a_B-2?format=jpg&name=orig', ext: 'jpg', convert: false };
const video = { url: 'https://video.twimg.com/ext_tw_video/123/vid/720x720/test.mp4?tag=12', ext: 'mp4', convert: false };
const animation = { url: 'https://video.twimg.com/tweet_video/test.mp4', ext: 'gif', convert: true };
const local = '/private/var/mobile/Containers/Shared/AppGroup/fixture/File Provider Storage/XMedia';
const cacheRoot = '/private/Scriptable/Cache';
const existing = ['keep.jpg', 'xm9-0123456789abcdef0123456789abcdef-1.gif'];
const data = size => ({
  size,
  toBase64String() { throw new Error('Media must stay binary'); },
});

async function device(plan, options = {}) {
  const folder = options.folder || local;
  const storage = options.storage || {
    files: new Map(existing.map(name => [folder + '/' + name, data(90)])),
    receipts: new Map(), times: new Map(), folders: new Set([folder]),
  };
  const { files, receipts, times, folders } = storage;
  const state = { ids: [], requests: [], conversions: [], writes: [], outputs: [], storage, files, completed: 0 };
  const Script = {
    setShortcutOutput(value) { state.outputs.push(value); },
    complete() { state.completed++; },
  };
  const fm = {
    bookmarkExists: name => name === 'X-Media-v9' && !options.missing,
    bookmarkedPath: () => folder,
    isDirectory: path => folders.has(path) && !options.notDirectory,
    isFileStoredIniCloud: () => !!options.cloud,
    joinPath: (dir, name) => dir + '/' + name,
    fileExists: path => folders.has(path) || files.has(path) || receipts.has(path),
    cacheDirectory: () => cacheRoot,
    createDirectory(path) {
      folders.add(path.slice(0, path.lastIndexOf('/')));
      folders.add(path);
    },
    modificationDate: path => new Date(times.get(path) ?? Date.now()),
    listContents: dir => [...folders, ...receipts.keys()].filter(path => path.startsWith(dir + '/'))
      .map(path => path.slice(dir.length + 1)).filter(name => !name.includes('/')),
    writeString(path, text) {
      receipts.set(path, text);
      times.set(path, Date.now());
    },
    readString: path => receipts.get(path),
    read: path => files.get(path),
    write(path, value) {
      state.writes.push(path);
      files.set(path, value);
      times.set(path, Date.now());
      if (state.writes.length === options.diskFailure) throw new Error('disk full');
    },
    move(from, to) {
      assert.ok(folders.has(from) && !folders.has(to));
      folders.delete(from);
      folders.add(to);
      for (const map of [files, receipts, times]) {
        for (const [key, value] of [...map]) {
          if (!key.startsWith(from + '/')) continue;
          map.set(to + key.slice(from.length), value);
          map.delete(key);
        }
      }
    },
    remove(path) {
      folders.delete(path);
      for (const map of [files, receipts, times]) {
        for (const key of map.keys()) if (key === path || key.startsWith(path + '/')) map.delete(key);
      }
    },
  };
  class Request {
    constructor(url) { this.url = url; }
    async load() {
      assert.equal(this.onRedirect(), null);
      state.requests.push(this.url);
      const isMovie = this.url === video.url;
      const original = isMovie ? options.movie || data(1000) : data(123);
      this.response = {
        statusCode: 200, mimeType: isMovie ? 'video/mp4' : 'image/jpeg',
        headers: { 'Content-Length': String(original.size) },
        ...options.response,
      };
      if (this.url === options.networkFailure) throw new Error('offline');
      return original;
    }
  }
  await run(options.args || { shortcutParameter: id }, Script, { local: () => fm }, Request,
    { string: () => options.key || 'BA987654-3210-4FED-8CBA-0123456789AB' },
    options.resolve || (async postId => { state.ids.push(postId); return plan; }),
    options.convert || (async url => { state.conversions.push(url); return options.cancelGif ? null : data(456); }));
  assert.equal(state.completed, 1);
  assert.equal(state.outputs.length, 1);
  state.result = state.outputs[0];
  return state;
}

test('一帖仅解析一次，原件按 Data 直写，本地清单只返回有序文件名', async () => {
  const movie = data(23 * 1024 * 1024);
  const state = await device([photo, video, animation], { movie });
  assert.deepEqual(state.ids, [id]);
  assert.deepEqual(state.requests, [photo.url, video.url]);
  assert.deepEqual(state.conversions, [animation.url]);
  assert.match(state.result, /^xm9-([0-9a-f]{32})-1\.jpg\nxm9-\1-2\.mp4\nxm9-\1-3\.gif$/);
  const paths = state.result.split('\n').map(name => local + '/' + name);
  assert.deepEqual(state.writes, paths);
  assert.equal(state.files.get(paths[1]), movie);
  assert.equal(state.files.get(paths[2]).size, 456);
});

test('文本参数保留完整帖子 ID，缺失或非数字输入不解析也不写入', async () => {
  const state = await device([photo], { args: { plainTexts: [id] } });
  assert.deepEqual(state.ids, [id]);
  for (const input of ['', 'https://x.com/i/status/' + id, id + '\n123', Number(id)]) {
    const bad = await device([photo], { args: { shortcutParameter: input } });
    assert.match(bad.result, /^ERROR .+/);
    assert.deepEqual(bad.ids, []);
    assert.deepEqual(bad.writes, []);
  }
});

test('格式与清晰度从原生菜单恢复，只下载所选文件，旧编号不能复用', async () => {
  const a = 'a'.repeat(32), b = 'b'.repeat(32), c = 'c'.repeat(32);
  const resolve = async (postId, choose, source) => {
    assert.equal(postId, id);
    source.items ??= [video, photo];
    assert.equal(await choose('视频保存为', ['MP4', 'GIF']), 0);
    assert.equal(await choose('清晰度', ['大', '中', '小']), 2);
    return source.items;
  };
  const first = await device(null, { key: a, resolve });
  assert.equal(first.result, 'MENU ' + a + '\n1 · 视频保存为 · MP4\n2 · 视频保存为 · GIF');
  const resume = (input, key) => device(null, { storage: first.storage, key, resolve, args: { shortcutParameter: input } });
  assert.match((await resume(a + ':3', b)).result, /^ERROR /);
  const second = await resume(a + ':1', b);
  assert.equal(second.result, 'MENU ' + b + '\n1 · 清晰度 · 大\n2 · 清晰度 · 中\n3 · 清晰度 · 小');
  assert.deepEqual([...first.requests, ...second.requests], []);
  assert.deepEqual([...first.writes, ...second.writes], []);
  assert.match((await resume(a + ':1', c)).result, /^ERROR /);
  const done = await resume(b + ':3', c);
  assert.deepEqual(done.requests, [video.url, photo.url]);
  assert.equal(done.result, 'xm9-' + c + '-1.mp4\nxm9-' + c + '-2.jpg');
  assert.match((await resume(b + ':3', c)).result, /^ERROR /);
});

test('多动图只完整编码所选档位，待选时本机共享目录为空', async () => {
  const a = 'a'.repeat(32), b = 'b'.repeat(32), c = 'c'.repeat(32);
  const calls = [];
  const convert = async (url, tier, edge) => {
    calls.push([tier, edge]);
    return edge ? data(tier ? 210 : 900) : { choices: ['GIF 大', 'GIF 中', 'GIF 小'], edges: [800, 480, 320] };
  };
  const first = await device([animation, photo, animation], { key: a, convert });
  const storage = first.storage;
  assert.ok(first.result.startsWith('MENU ' + a + '\n1 · 第 1 项'));
  const second = await device(null, { key: b, storage, convert, args: { shortcutParameter: a + ':1' } });
  assert.ok(second.result.startsWith('MENU ' + b + '\n1 · 第 3 项'));
  assert.deepEqual([...first.writes, ...second.writes].filter(p => p.startsWith(local + '/')), []);
  const done = await device(null, { key: c, storage, convert, args: { shortcutParameter: b + ':2' } });
  assert.deepEqual(calls, [[0, 0], [0, 800], [0, 0], [1, 480]]);
  assert.deepEqual(done.result.split('\n').map(name => done.files.get(local + '/' + name).size), [900, 123, 210]);
  assert.ok(![...done.files.keys()].some(p => p.includes('-menus/')));
});

test('取消后仅清理过期的私有暂存，拒绝过期选择和伪造路径', async () => {
  const key = 'd'.repeat(32);
  const convert = async () => ({ choices: ['大', '中', '小'], edges: [960, 480, 320] });
  const { storage } = await device([animation], { key, convert });
  const path = [...storage.receipts.keys()].find(p => p.endsWith('/state.json'));
  assert.ok(path);
  storage.times.set(path, Date.now() - 31 * 60 * 1000);
  for (const input of [key + ':1', '../' + key + ':1', key + ':0', key + ':4']) {
    const bad = await device(null, { storage, args: { shortcutParameter: input } });
    assert.match(bad.result, /^ERROR /);
    assert.deepEqual(bad.requests, []);
  }
  assert.deepEqual([...storage.files.keys()], existing.map(name => local + '/' + name));
  assert.equal(storage.receipts.size, 0);
});

test('解析或转码取消均不返回部分成功清单，不清除已有文件', async () => {
  for (const plan of [null, [photo, animation]]) {
    const state = await device(plan, { cancelGif: true });
    assert.equal(state.result, 'CANCEL');
    assert.deepEqual([...state.files.keys()], existing.map(name => local + '/' + name));
    assert.equal(state.storage.receipts.size, 0);
  }
});

test('网络、响应类型或落盘失败会清除本次生成的所有临时件', async () => {
  for (const options of [{ networkFailure: video.url }, { response: { statusCode: 403 } },
    { response: { mimeType: 'text/html' } }, { diskFailure: 2 }]) {
    const state = await device([photo, video], options);
    assert.match(state.result, /^ERROR .+/);
    assert.deepEqual([...state.files.keys()], existing.map(name => local + '/' + name));
    assert.equal(state.storage.receipts.size, 0);
  }
});

test('同名冲突时不覆盖已有导出，也不发起下载', async () => {
  const { storage, result } = await device([photo]);
  const original = storage.files.get(local + '/' + result);
  // The mock UUID intentionally gives this run the same target name.
  const second = await device([photo], { storage });
  assert.match(second.result, /^ERROR .+/);
  assert.deepEqual(second.requests, []);
  assert.equal(storage.files.get(local + '/' + result), original);
});

test('不向非白名单地址发请求，也不将其交给 GIF 引擎', async () => {
  for (const item of [
    { ...photo, url: 'https://pbs.twimg.com.evil.test/media/a?format=jpg&name=orig' },
    { ...video, url: 'https://video.twimg.com@bad.test/x.mp4' },
    { ...animation, url: 'https://other.test/x.mp4' },
  ]) {
    const state = await device([item]);
    assert.match(state.result, /^ERROR .+/);
    assert.deepEqual(state.requests, []);
    assert.deepEqual(state.conversions, []);
    assert.deepEqual(state.writes, []);
  }
});

test('书签失效、非目录或 iCloud 目录拒绝写入', async () => {
  for (const options of [{ missing: true }, { notDirectory: true }, { cloud: true }]) {
    const state = await device([photo], options);
    assert.match(state.result, /^ERROR .+/);
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.ids, []);
  }
});

test('满 24 小时后仅清理私有收据记录的原文件，保留后来被编辑或没有记录的文件', async () => {
  const { storage, result } = await device([photo, video]);
  const [original, edited] = result.split('\n').map(name => local + '/' + name);
  assert.equal(storage.receipts.size, 1);
  const [receipt] = storage.receipts.keys();
  assert.ok(receipt.startsWith(cacheRoot + '/'));
  const hour = 60 * 60 * 1000;
  storage.times.set(receipt, Date.now() - 23 * hour);
  await device(null, { storage });
  assert.ok(storage.files.has(original));
  assert.ok(storage.receipts.has(receipt));
  storage.times.set(edited, storage.times.get(edited) + 10000);
  storage.times.set(receipt, Date.now() - 25 * hour);
  await device(null, { storage });
  assert.ok(!storage.files.has(original));
  assert.ok(storage.files.has(edited));
  assert.ok(!storage.receipts.has(receipt));
  for (const name of existing) assert.ok(storage.files.has(local + '/' + name));
});
