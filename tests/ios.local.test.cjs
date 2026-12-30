const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

// Run the shipped Scriptable entry point. The resolver and GIF engine have
// their own suites, so only their browser work is replaced here.
const template = readFileSync(join(__dirname, '../ios/x-media.js'), 'utf8');
const AsyncFunction = (async () => {}).constructor;
const run = new AsyncFunction('args', 'Script', 'FileManager', 'Request', 'UUID', 'testResolve', 'testConvert',
  template.replace('/*__RESOLVER__*/', 'return await testResolve(postId);')
    .replace('/*__CONVERTER__*/', 'return await testConvert(url);'));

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
    createDirectory: path => folders.add(path),
    modificationDate: path => new Date(times.get(path) ?? Date.now()),
    listContents: dir => [...receipts.keys()].filter(path => path.startsWith(dir + '/'))
      .map(path => path.slice(dir.length + 1)),
    writeString(path, text) {
      receipts.set(path, text);
      times.set(path, Date.now());
    },
    readString: path => receipts.get(path),
    write(path, value) {
      state.writes.push(path);
      files.set(path, value);
      times.set(path, Date.now());
      if (state.writes.length === options.diskFailure) throw new Error('disk full');
    },
    remove(path) { files.delete(path); receipts.delete(path); },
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
    { string: () => 'BA987654-3210-4FED-8CBA-0123456789AB' },
    async postId => { state.ids.push(postId); return plan; },
    async url => { state.conversions.push(url); return options.cancelGif ? null : data(456); });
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
