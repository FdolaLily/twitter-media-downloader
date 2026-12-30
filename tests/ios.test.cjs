const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const source = readFileSync(join(__dirname, '../ios/resolve.js'), 'utf8');
const createResolver = new Function('WebView', 'Request', source + '\nreturn resolveMedia;');
const MiB = 1024 * 1024;
const length = bytes => ({ headers: { 'Content-Length': String(bytes) } });
const id = '1900000000000000001';
const mp4File = name => ({ url: mp4(name).url, ext: 'mp4', convert: false });
const gifFile = name => ({ url: mp4(name).url, ext: 'gif', convert: true });
const photo = { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/a_B-2.jpg?name=small' };
const mp4 = (name, bitrate) => ({
  url: 'https://video.twimg.com/ext_tw_video/123/vid/720x720/' + name + '.mp4?tag=12',
  content_type: 'video/mp4', bitrate,
});
const video = {
  type: 'video',
  video_info: {
    duration_millis: 15000,
    variants: [
      { url: 'https://video.twimg.com/video.m3u8', content_type: 'application/x-mpegURL' },
      mp4('low', 1234), mp4('best', 9876), mp4('middle', 4567),
    ],
  },
};
const animated = { type: 'animated_gif', video_info: { variants: [mp4('gif', 0)] } };
const post = (...mediaDetails) => ({ id_str: id, mediaDetails });
const movie = (...variants) => ({ type: 'video', video_info: { duration_millis: 10000, variants } });

// Simulate the Scriptable bridge while running the real code on both sides.
function device(posts, options = {}) {
  const state = { pages: [], heads: [], menus: [], scripts: [] };
  async function pick(title, actions) {
    const index = state.menus.push({ title, actions }) - 1;
    return options.selections?.[index] ?? 0;
  }
  class Request {
    constructor(url) { this.url = url; }
    async load() {
      assert.equal(this.method, 'HEAD');
      assert.equal(this.onRedirect(), null);
      state.heads.push(this.url);
      assert.equal(new URL(this.url).origin, 'https://video.twimg.com');
      const head = typeof options.head === 'function' ? options.head(this.url) : options.head;
      this.response = { statusCode: 200, mimeType: 'video/mp4', ...head };
    }
  }
  class WebView {
    async loadRequest(request) {
      assert.ok(this.shouldAllowRequest(request));
      for (const blocked of ['http://platform.twitter.com/', 'https://platform.twitter.com.evil.test/',
        'https://cdn.syndication.twimg.com@evil.test/', 'https://example.org/']) {
        assert.equal(this.shouldAllowRequest({ url: blocked }), false);
      }
      const embedded = new URL(request.url);
      assert.equal(embedded.origin + embedded.pathname, 'https://platform.twitter.com/embed/Tweet.html');
      this.location = options.location || embedded;
      this.id = embedded.searchParams.get('id');
      state.pages.push(this.id);
    }
    evaluateJavaScript(code, callback) {
      assert.equal(callback, true);
      state.scripts.push(code);
      const entry = 'https://cdn.syndication.twimg.com/tweet-result?id=' + this.id + '&lang=en';
      const performance = { getEntriesByType: () => [
        { name: 'https://example.org/tweet-result?id=' + this.id },
        { name: 'https://cdn.syndication.twimg.com/tweet-result?id=12' },
        { name: entry },
      ] };
      const fetch = async (address, settings) => {
        assert.equal(address, entry);
        assert.equal(settings.credentials, 'omit');
        assert.equal(settings.redirect, 'error');
        return { ok: !options.error, status: options.error, json: () => posts[this.id] };
      };
      const evaluate = new Function('completion', 'location', 'performance', 'fetch', code);
      return new Promise(resolve => evaluate(resolve, this.location, performance, fetch));
    }
  }
  const resolveMedia = createResolver(WebView, Request);
  state.resolve = (id, choose = pick, cache) => resolveMedia(id, choose, cache);
  return state;
}

test('X 分享保留长 ID，按帖内顺序返回原图、最高码率 MP4、零码率动图', async () => {
  const phone = device({ [id]: { ...post(photo, video, animated), quoted_tweet: post(photo) } });
  const output = await phone.resolve(id);
  assert.deepEqual(phone.pages, [id]);
  assert.deepEqual(output, [
    { url: 'https://pbs.twimg.com/media/a_B-2?format=jpg&name=orig', ext: 'jpg', convert: false },
    mp4File('best'), gifFile('gif'),
  ]);
  assert.deepEqual(phone.heads, ['best', 'middle', 'low'].map(name => mp4(name).url));
  assert.equal(phone.menus.length, 1);
  assert.match(phone.menus[0].actions[0], /MP4/);
  assert.match(phone.menus[0].actions[1], /GIF/);
});

test('原图按白名单格式直下，不重复请求响应头', async () => {
  for (const format of ['jpg', 'jpeg', 'png', 'webp', 'gif']) {
    const root = 'https://pbs.twimg.com/media/photo?format=' + format;
    const data = { [id]: post({ ...photo, media_url_https: root + '&name=small' }) };
    const phone = device(data);
    assert.deepEqual(await phone.resolve(id), [
      { url: root + '&name=orig', ext: format.replace('jpeg', 'jpg'), convert: false },
    ]);
    assert.deepEqual(phone.heads, []);
    assert.deepEqual(phone.menus, []);
  }
});

test('MP4 等于 10 MiB 直下，超过一字节只列真实版本，按实测大小排序', async () => {
  const low = mp4('low', 1000000);
  const high = mp4('high', 3000000);
  const data = { [id]: post(movie(low, high, high)) };
  for (const extra of [0, 1]) {
    const phone = device(data, {
      head: address => length(address === low.url ? 10 * MiB + extra : 9 * MiB),
      selections: [0, 1],
    });
    assert.deepEqual(await phone.resolve(id), [mp4File(extra ? 'high' : 'low')]);
    assert.equal(phone.menus.length, 1 + extra);
    assert.deepEqual(phone.heads, [high.url, low.url]);
    if (extra) {
      const labels = phone.menus[1].actions;
      assert.equal(labels.length, 2);
      assert.match(labels[0], /^大 · 10.00 MiB · 720 × 720/);
      assert.match(labels[1], /^小 · 9.00 MiB/);
    }
  }
});

test('五档 MP4 只探测高、中、低，每个 URL 一次，同帖只问一次视频格式', async () => {
  const variants = [5, 4, 3, 2, 1].map(n => mp4('v' + n, n * 1e6));
  const phone = device({ [id]: post(movie(...variants), movie(...variants)) }, {
    head: address => length((5 - variants.findIndex(v => v.url === address)) * 5 * MiB),
    selections: [0, 0, 1],
  });
  assert.deepEqual(await phone.resolve(id), [mp4File('v5'), mp4File('v3')]);
  assert.equal(phone.menus.length, 3);
  assert.deepEqual(phone.heads, [0, 2, 4].map(i => variants[i].url));
  assert.deepEqual(phone.menus[1].actions.map(line => line[0]), ['大', '中', '小']);
});

test('MP4 长度缺失或 HEAD 超时时可估算，未知多档提示，未知单档不虚构选项', async () => {
  const high = mp4('high', 9000000);
  const low = mp4('low', 0);
  const phone = device({ [id]: post(movie(high, low)) }, {
    head: address => { if (address === high.url) throw new Error('timeout'); },
  });
  assert.deepEqual(await phone.resolve(id), [mp4File('high')]);
  assert.match(phone.menus[1].actions[0], /约 11.27 MiB/);
  assert.match(phone.menus[1].actions[1], /大小未知/);
  const unknown = device({ [id]: post(movie(low)) });
  assert.deepEqual(await unknown.resolve(id), [mp4File('low')]);
  assert.equal(unknown.menus.length, 1);
  const only = device({ [id]: post(movie(high)) });
  assert.deepEqual(await only.resolve(id), [mp4File('high')]);
  assert.equal(only.menus[1].actions.length, 1);
  const small = device({ [id]: post(movie(mp4('high', 1000), low)) });
  await small.resolve(id);
  assert.equal(small.menus.length, 2);
});

test('X 动图直接转 GIF，单源视频转 GIF 不重复探测', async () => {
  for (const item of [animated, movie(mp4('gif', 100))]) {
    const phone = device({ [id]: post(item) }, { selections: [1] });
    assert.deepEqual(await phone.resolve(id), [gifFile('gif')]);
    assert.equal(phone.menus.length, item === animated ? 0 : 1);
    assert.deepEqual(phone.heads, []);
  }
});

test('同帖只对普通视频选格式，动图始终转 GIF，过大时只换较低码率来源', async () => {
  const phone = device({ [id]: post(video, animated) }, {
    selections: [1],
    head: address => length(address === mp4('best').url ? 101 * MiB : 12 * MiB),
  });
  assert.deepEqual(await phone.resolve(id), [gifFile('middle'), gifFile('gif')]);
  assert.equal(phone.menus.length, 1);
  assert.deepEqual(phone.heads, [mp4('best').url, mp4('middle').url]);
});

test('普通视频 15 秒以上到 120 秒可完整转 GIF，超限仍可保存 MP4', async () => {
  for (const duration of [15001, 18000, 120000, 120001]) {
    const clip = { ...video, video_info: { ...video.video_info, duration_millis: duration } };
    const over = duration > 120000;
    const phone = device({ [id]: post(clip) }, { selections: [over ? 0 : 1], head: length(12345) });
    assert.deepEqual(await phone.resolve(id), [over ? mp4File('best') : gifFile('best')]);
    assert.equal(phone.menus[0].actions.length, over ? 1 : 2);
    if (over) assert.match(phone.menus[0].title, /120 秒/);
  }
});

test('取消格式或清晰度选择时丢弃整份下载清单', async () => {
  for (const [item, selections] of [[video, [-1]], [video, [0, -1]]]) {
    const phone = device({ [id]: post(photo, item) }, { head: length(11 * MiB), selections });
    assert.equal(await phone.resolve(id), null);
    assert.equal(phone.menus.length, selections.length);
    if (item === video && selections.length === 1) assert.deepEqual(phone.heads, []);
  }
});

test('原生菜单暂停后只重放选择，JSON 恢复不重读引用帖、不重复测量', async () => {
  const posts = {
    [id]: { ...post(), quoted_tweet: { id_str: '123' }, text: '不应缓存的帖子正文' },
    123: { ...post(video, animated, video), id_str: '123', user: { name: '无关作者' } },
  };
  const pause = new Error('等待快捷指令选择');
  const menus = [], answers = [];
  let cache = {};
  async function resume() {
    const phone = device(posts, { head: length(12 * MiB) });
    let cursor = 0;
    const files = phone.resolve(id, async (title, labels) => {
      const index = cursor++;
      if (index < answers.length) {
        assert.deepEqual({ title, labels }, menus[index]);
        return answers[index];
      }
      menus.push({ title, labels });
      throw pause;
    }, cache);
    if (answers.length < 3) await assert.rejects(files, error => error === pause);
    else assert.deepEqual(await files, [mp4File('middle'), gifFile('gif'), mp4File('low')]);
    assert.deepEqual(phone.pages, answers.length === 0 ? [id, '123'] : []);
    assert.deepEqual(phone.heads, answers.length === 1 ? ['best', 'middle', 'low'].map(n => mp4(n).url) : []);
    const saved = JSON.stringify(cache);
    assert.doesNotMatch(saved, /不应缓存的帖子正文|无关作者|quoted_tweet|mediaDetails/);
    assert.deepEqual(JSON.parse(saved), cache);
    cache = JSON.parse(saved);
  }
  await resume();
  assert.equal(cache.items.length, 3);
  assert.equal(cache.prepared, undefined);
  for (const answer of [0, 1, 2]) {
    answers.push(answer);
    await resume();
  }
  assert.deepEqual(menus.map(m => m.title), ['视频保存为', '第 1 项 · 选择 MP4 清晰度', '第 3 项 · 选择 MP4 清晰度']);
  const cancel = device({});
  assert.equal(await cancel.resolve(id, async title => title.includes('第 3 项') ? -1 : 0, cache), null);
  assert.deepEqual(cancel.pages, []);
  assert.deepEqual(cancel.heads, []);
});

test('原生 GIF 直接保存，不探测、不弹格式或大小菜单', async () => {
  const native = { ...animated, video_info: { variants: [
    { content_type: 'image/gif', url: 'https://pbs.twimg.com/media/original.gif' }, mp4('fallback', 600),
  ] } };
  const data = { [id]: post(native) };
  const phone = device(data);
  assert.deepEqual(await phone.resolve(id), [
    { url: 'https://pbs.twimg.com/media/original?format=gif&name=orig', ext: 'gif', convert: false },
  ]);
  assert.deepEqual(phone.menus, []);
  assert.deepEqual(phone.heads, []);
});

test('不同 ID 在 WebView 内运行完全相同的代码，由嵌入页面提供 ID', async () => {
  const next = '12345678901234567890';
  const phone = device({ [id]: post(animated), [next]: { ...post(animated), id_str: next } });
  for (const value of [id, next]) assert.deepEqual(await phone.resolve(value), [gifFile('gif')]);
  assert.deepEqual(phone.pages, [id, next]);
  assert.equal(phone.scripts[0], phone.scripts[1]);
  assert.ok(!phone.scripts[0].includes(id));
  for (const query of ['', '?id=123&id=4', '?id=12x']) {
    const location = new URL('https://platform.twitter.com/embed/Tweet.html' + query);
    await assert.rejects(device({ [id]: post(photo) }, { location }).resolve(id), /帖子 ID/);
  }
});

test('仅接受 1 至 20 位无前导零的十进制文本，拒绝整条链接、空白或非文本输入', async () => {
  const phone = device({});
  for (const input of ['', '0', '01', '１２３', '123456789012345678901', ' 123', id + '\n', '12.5',
    'https://x.com/example/status/' + id, id + '?a=1', 'X-Media/GIF\n' + id, 123, null, undefined, [id], { id }]) {
    await assert.rejects(phone.resolve(input), /帖子 ID/);
  }
  assert.deepEqual(phone.pages, []);
});

test('本帖无媒体才处理直接引用，保留原生 GIF 且不跨到第二层或回复', async () => {
  const quote = { id_str: '123', mediaDetails: [{ type: 'animated_gif',
    media_url_https: 'https://pbs.twimg.com/media/raw?format=gif&name=small' }] };
  const primary = { ...post(), quoted_tweet: quote };
  const phone = device({ [id]: primary });
  assert.deepEqual(await phone.resolve(id), [
    { url: 'https://pbs.twimg.com/media/raw?format=gif&name=orig', ext: 'gif', convert: false },
  ]);
  assert.deepEqual(phone.pages, [id]);
  const nested = device({
    [id]: { ...post(), parent: post(photo), quoted_tweet: { id_str: '123' } },
    123: { id_str: '123', quoted_tweet: quote },
  });
  await assert.rejects(nested.resolve(id), /没有可下载/);
  assert.deepEqual(nested.pages, [id, '123']);
});

test('无效媒体阻止整帖处理，不探测、不误用引用帖', async () => {
  for (const item of [
    { ...photo, media_url_https: 'https://pbs.twimg.com.evil.test/media/A.jpg' },
    { ...photo, media_url_https: 'https://pbs.twimg.com/media/raw.svg' },
    { ...photo, media_url_https: ['https://pbs.twimg.com/media/raw.jpg'] },
    { ...video, video_info: { variants: [{ ...mp4('x'), url: 'https://video.twimg.com@bad.test/a.mp4' }] } },
    { ...animated, video_info: { variants: [{ ...mp4('x'), url: 'https://video.twimg.com/a.mp4#b' }] } },
    { ...animated, video_info: { variants: [video.video_info.variants[0]] } },
  ]) {
    const phone = device({ [id]: { ...post(photo, item), quoted_tweet: { id_str: '123' } } });
    await assert.rejects(phone.resolve(id), /第 2 项/);
    assert.deepEqual(phone.heads, []);
    assert.deepEqual(phone.pages, [id]);
    assert.deepEqual(phone.menus, []);
  }
});

test('接口报错、帖子不匹配、文件消失或返回 HTML 均停止', async () => {
  for (const [data, options, error] of [
    [post(video), { error: 403 }, /403/],
    [{ ...post(photo), id_str: '1' }, {}, /未公开/],
    [{ __typename: 'TweetTombstone', id_str: id }, {}, /未公开/],
    [post(video), { head: { statusCode: 404 } }, /404/],
    [post(video), { head: { statusCode: 302 } }, /302/],
    [post(video), { head: { statusCode: 403 } }, /403/],
    [post(movie(mp4('unknown', 0))), { head: () => { throw new Error('timeout'); } }, /无法连接/],
    [post(video), { head: { mimeType: 'video/mp4-fake' } }, /非预期/],
    [post(video), { head: { mimeType: 'text/html' } }, /非预期/],
  ]) {
    const phone = device({ [id]: data }, options);
    await assert.rejects(phone.resolve(id), error);
  }
});

test('转 GIF 超出时长或所有来源过大时不回退 MP4', async () => {
  const long = { ...animated, video_info: { ...animated.video_info, duration_millis: 120001 } };
  await assert.rejects(device({ [id]: post(long) }).resolve(id), /120 秒/);
  const phone = device({ [id]: post(video) }, { selections: [1], head: length(100 * MiB + 1) });
  await assert.rejects(phone.resolve(id), /100 MiB/);
  assert.equal(phone.heads.length, 3);
});
