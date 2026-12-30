// This string is fixed at build time. All WebView calls below are constants.
const engineScript = String(/*__GIF_ENGINE__*/);
const MiB = 1024 * 1024;

function gifSizes(info) {
  const edge = Math.max(info.width, info.height);
  // When even the large tier needs resizing, leave headroom at each halving
  // of the byte budget. Otherwise keep the usual 75% and 50% dimensions.
  const ratio = info.constrained ? 0.64 : 0.75;
  const sizes = [
    { name: '大', edge, limit: 20 },
    { name: '中', edge: Math.min(480, Math.round(edge * ratio)), limit: 10 },
    { name: '小', edge: Math.min(320, Math.round(edge * (info.constrained ? ratio ** 2 : 0.5))), limit: 5 },
  ];
  const choices = sizes.map(item => {
    return 'GIF ' + item.name + ' · 长边 ≤' + item.edge + ' px · ≤' +
      item.limit + ' MiB · ' + info.count + ' 帧 · ' + info.duration.toFixed(2) + ' 秒';
  });
  return { choices, edges: sizes.map(item => item.edge) };
}

// A restrictive CORS response can still be read with Scriptable's native GET.
// Keep the MP4 in a private temporary folder alongside an inert local page.
async function stageVideo(page, url, fm, dir, edge) {
  const request = new Request(url);
  request.timeoutInterval = 45;
  request.onRedirect = () => null;
  const data = await request.load();
  const { statusCode, mimeType } = request.response;
  if (statusCode !== 200 || !/^video\/mp4(?:;|$)/i.test(mimeType)) throw new Error('未收到有效的 X 视频。');
  fm.createDirectory(dir, true);
  const clip = fm.joinPath(dir, 'source.mp4');
  const html = fm.joinPath(dir, 'local.html');
  fm.write(clip, data);
  fm.writeString(html, '<!doctype html><body data-edge="' + edge + '" data-source="source.mp4"></body>');
  await page.loadFile('file://' + encodeURI(html));
}

async function takeGif(evaluate, size) {
  // The WebView bridge transports strings only. Each code unit below holds one
  // byte. No frame, URL or encoded file data is passed back to Shortcuts.
  // Scriptable versions differ in whether the native byte bridge accepts
  // typed arrays. Check a tiny round trip before allocating the output.
  let compact = false;
  try {
    const probe = Data.fromBytes(new Uint8Array([0, 71, 128, 255]));
    compact = probe.getBytes().join(',') === '0,71,128,255';
  } catch { /* Use the documented number array. */ }
  const bytes = compact ? new Uint8Array(size) : new Array(size);
  let offset = 0;
  while (offset < size) {
    const block = await evaluate('window.xm.take()');
    if (typeof block !== 'string' || !block.length || offset + block.length > size) {
      throw new Error('GIF 写入不完整，已停止保存。');
    }
    for (let i = 0; i < block.length; i++) {
      const byte = block.charCodeAt(i) - 256;
      if (byte < 0 || byte > 255) throw new Error('GIF 数据异常。');
      bytes[offset++] = byte;
    }
  }
  if (bytes[0] !== 71 || bytes[1] !== 73 || bytes[2] !== 70 || bytes[size - 1] !== 59) {
    throw new Error('未生成完整的 GIF 文件。');
  }
  const file = Data.fromBytes(bytes);
  if (!file) throw new Error('无法创建本地 GIF 文件。');
  return file;
}

async function makeGif(url, tier = 0, edge = 0) {
  if (![0, 1, 2].includes(tier) || !Number.isInteger(edge) || edge > 960 ||
      edge < 0 || (tier !== 0 && !edge)) throw new Error('GIF 选档已失效，请重新分享。');
  const page = new WebView();
  const fm = FileManager.local();
  const dir = fm.joinPath(fm.temporaryDirectory(), 'xm-' + UUID.string());
  const localRoot = 'file://' + encodeURI(dir) + '/';
  const commands = [
    'window.xm.start(0); true;',
    'window.xm.start(1); true;',
    'window.xm.start(2); true;',
  ];
  let responsive = true;
  async function timed(task, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = Timer.schedule(ms, false, () => {
        responsive = false;
        reject(new Error('视频处理页面未响应，请重试或选择较小档位。'));
      });
    });
    try { return await Promise.race([task, timeout]); }
    finally { timer.invalidate(); }
  }
  const evaluate = (code, ms = 15000) => timed(page.evaluateJavaScript(code), ms);
  async function execute(index) {
    // Never depend on a single completion callback surviving a long encode.
    await evaluate(commands[index]);
    let last, changed = Date.now();
    for (;;) {
      const result = JSON.parse(await evaluate('window.xm.status()'));
      if (result?.error) throw new Error(result.error);
      if (!result?.pending) {
        if (result?.retry) return result;
        if (result?.menu && edge === 0 && result.width > 0 && result.height > 0 &&
            Math.max(result.width, result.height) <= 960 && result.count > 0 && result.duration > 0) return result;
        if (!Number.isInteger(result?.size) || result.size <= 0 ||
            result.size > [20, 10, 5][index] * MiB) throw new Error('GIF 输出大小异常。');
        return result;
      }
      if (last !== result.frames) {
        last = result.frames;
        changed = Date.now();
      } else if (Date.now() - changed > (last === -1 ? 50000 : 18000)) {
        throw new Error(last === -1 ? '读取视频超时，请重试。' : 'GIF 编码长时间没有进展，请重试或选择较小档位。');
      }
      await new Promise(resolve => Timer.schedule(150, false, resolve));
    }
  }
  try {
    // The validated media URL is a DOM data attribute, never JavaScript.
    await timed(page.loadHTML('<!doctype html><body data-edge="' + edge + '" data-source="' +
      url.replace(/&/g, '&amp;') + '"></body>'), 15000);
    page.shouldAllowRequest = r => r.url === url || r.url === 'about:blank' ||
      r.url.startsWith('blob:') || r.url === localRoot + 'source.mp4' || r.url === localRoot + 'local.html';
    await evaluate(engineScript);
    let info = await execute(tier);
    if (info.retry) {
      await timed(stageVideo(page, url, fm, dir, edge), 55000);
      await evaluate(engineScript);
      info = await execute(tier);
      if (info.retry) throw new Error('无法读取本地视频。');
    }
    if (info.menu) return gifSizes(info);
    return await takeGif(evaluate, info.size);
  } finally {
    try { if (responsive) await evaluate('delete window.xm; true;', 1500); } catch {}
    try { if (fm.fileExists(dir)) fm.remove(dir); } catch {}
  }
}
