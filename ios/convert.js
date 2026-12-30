// This string is fixed at build time. All WebView calls below are constants.
const engineScript = String(/*__GIF_ENGINE__*/);
const MiB = 1024 * 1024;

async function chooseGifSize(info) {
  const edge = Math.max(info.width, info.height);
  const sheet = new Alert();
  sheet.title = '选择 GIF 大小';
  sheet.message = info.count + ' 帧 · ' + info.duration.toFixed(2) + ' 秒。各档保留全部帧和时长。';
  const sizes = [
    { name: '大', edge, limit: 20 },
    { name: '中', edge: Math.min(480, Math.round(edge * 0.75)), limit: 10 },
    { name: '小', edge: Math.min(320, Math.round(edge * 0.5)), limit: 5 },
  ];
  for (const item of sizes) {
    const scale = item.edge / edge;
    const size = Math.min(item.limit, info.size * scale * scale / MiB);
    const dims = Math.round(info.width * scale) + '×' + Math.round(info.height * scale);
    sheet.addAction(item.name + ' · ' + dims + ' · ' + (scale === 1 ? '' : '约 ') + size.toFixed(2) + ' MiB');
  }
  sheet.addCancelAction('取消');
  return sheet.presentSheet();
}

// A restrictive CORS response can still be read with Scriptable's native GET.
// Keep the MP4 in a private temporary folder alongside an inert local page.
async function stageVideo(page, url, fm, dir) {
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
  fm.writeString(html, '<!doctype html><body data-source="source.mp4"></body>');
  await page.loadFile('file://' + encodeURI(html));
}

async function takeGif(page, size) {
  // The WebView bridge transports strings only. Each code unit below holds one
  // byte. No frame, URL or encoded file data is passed back to Shortcuts.
  const bytes = new Array(size);
  let offset = 0;
  while (offset < size) {
    const block = await page.evaluateJavaScript('window.xm.take()');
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

async function makeGif(url) {
  const page = new WebView();
  const fm = FileManager.local();
  const dir = fm.joinPath(fm.temporaryDirectory(), 'xm-' + UUID.string());
  const localRoot = 'file://' + encodeURI(dir) + '/';
  const commands = [
    'window.xm.encode(0, completion); true;',
    'window.xm.encode(1, completion); true;',
    'window.xm.encode(2, completion); true;',
  ];
  async function execute(index) {
    const reply = await page.evaluateJavaScript(commands[index], true);
    const result = JSON.parse(reply);
    if (result?.error) throw new Error(result.error);
    if (!result?.retry && (!Number.isInteger(result.size) || result.size <= 0 ||
        result.size > [20, 10, 5][index] * MiB)) throw new Error('GIF 输出大小异常。');
    return result;
  }
  try {
    // The validated media URL is a DOM data attribute, never JavaScript.
    await page.loadHTML('<!doctype html><body data-source="' + url.replace(/&/g, '&amp;') + '"></body>');
    page.shouldAllowRequest = r => r.url === url || r.url === 'about:blank' ||
      r.url.startsWith('blob:') || r.url === localRoot + 'source.mp4' || r.url === localRoot + 'local.html';
    await page.evaluateJavaScript(engineScript);
    let info = await execute(0);
    if (info.retry) {
      await stageVideo(page, url, fm, dir);
      await page.evaluateJavaScript(engineScript);
      info = await execute(0);
      if (info.retry) throw new Error('无法读取本地视频。');
    }
    if (info.size > 10 * MiB) {
      const choice = await chooseGifSize(info);
      if (![0, 1, 2].includes(choice)) return null;
      if (choice) info = await execute(choice);
    }
    return await takeGif(page, info.size);
  } finally {
    try { await page.evaluateJavaScript('delete window.xm; true;'); } catch {}
    try { if (fm.fileExists(dir)) fm.remove(dir); } catch {}
  }
}
