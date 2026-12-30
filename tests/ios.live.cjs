// Opt in explicitly. Tests public X embeds without using a signed-in browser or saving media.
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { webkit } = require('playwright-core');

const source = readFileSync(join(__dirname, '../ios/resolve.js'), 'utf8');
const createResolver = new Function('WebView', 'Request', 'Alert', source + '\nreturn resolveMedia;');
const config = join(__dirname, 'ios.live.local.json');
if (!existsSync(config)) {
  throw new Error('Create tests/ios.live.local.json with public X samples as described in README.md.');
}
const samples = Object.entries(JSON.parse(readFileSync(config, 'utf8')));
for (const [id, expected] of samples) {
  assert.match(id, /^[1-9][0-9]{0,19}$/, 'Use decimal post IDs as keys');
  assert.ok(Array.isArray(expected) && expected.length > 0 &&
    expected.every(item => typeof item === 'string' && /^(jpg|png|webp|gif|mp4)( \S+)?$/.test(item)),
    'Expected an ordered list of file extensions with optional URL fragments');
}

async function check(browser, [id, expected]) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    class Request {
      constructor(url) { this.url = url; }
      async load() {
        assert.equal(this.method, 'HEAD');
        assert.equal(this.onRedirect(), null);
        assert.equal(new URL(this.url).origin, 'https://video.twimg.com');
        const result = await context.request.head(this.url, {
          maxRedirects: 0, timeout: this.timeoutInterval * 1000,
        });
        const headers = result.headers();
        this.response = { statusCode: result.status(), mimeType: headers['content-type'], headers };
      }
    }
    class WebView {
      async loadRequest(request) {
        this.page = await context.newPage();
        await this.page.route('**/*', route => this.shouldAllowRequest({ url: route.request().url() })
          ? route.continue() : route.abort());
        await this.page.goto(request.url, { timeout: 45000 });
      }
      async evaluateJavaScript(script, callback) {
        assert.equal(callback, true);
        return this.page.evaluate('new Promise(completion => { ' + script + ' })');
      }
    }
    // 选择 MP4 和最高档；仅检查清单，不下载视频或图片。
    class Alert {
      actions = [];
      addAction(label) { this.actions.push(label); }
      addCancelAction(label) { assert.equal(label, '取消'); }
      async presentSheet() {
        assert.ok(this.actions.length > 0);
        return 0;
      }
    }
    const resolveMedia = createResolver(WebView, Request, Alert);
    const files = await resolveMedia(id);
    assert.equal(files.length, expected.length);
    for (const [index, { url, ext, convert }] of files.entries()) {
      const [want, fragment] = expected[index].split(' ');
      assert.equal(ext, want);
      assert.equal(convert, want === 'gif');
      if (fragment) assert.ok(url.includes(fragment), 'Unexpected media at position ' + (index + 1));
    }
    console.log('OK', files.map(file => file.ext).join(', '));
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await webkit.launch();
  try {
    const ids = process.argv.slice(2);
    const selected = samples.filter(([id]) => !ids.length || ids.includes(id));
    assert.ok(selected.length, 'No known public samples selected');
    for (const [index, sample] of selected.entries()) {
      try { await check(browser, sample); }
      catch (error) { console.error('Sample', index + 1, error.message); process.exitCode = 1; }
    }
  } finally {
    await browser.close();
  }
})();
