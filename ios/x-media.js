// The initial request is a decimal post ID. Only native menu choices resume
// a private, short-lived job. Neither JavaScript nor URLs cross this bridge.
async function planFor(postId, choose, state) {
  /*__RESOLVER__*/
  return resolveMedia(postId, choose, state);
}

async function convertVideo(url, tier, edge) {
  /*__CONVERTER__*/
  return makeGif(url, tier, edge);
}

const folderBookmark = 'X-Media-v9';
const filePattern = /^xm9-[0-9a-f]{32}-[1-9]\d?\.(?:jpg|png|webp|gif|mp4)$/;
const videoPattern = /^https:\/\/video\.twimg\.com\/(?:[\w-]+\/)*[\w-]+\.mp4(?:\?[\w%&=.+~-]+)?$/;

function sharedFolder(fm) {
  const setup = '请先在快捷指令 App 中单独运行 X-Media-v9.3，完成本机文件夹设置。';
  let path;
  try {
    if (fm.bookmarkExists(folderBookmark)) path = fm.bookmarkedPath(folderBookmark);
    if (!path || !fm.fileExists(path) || !fm.isDirectory(path)) throw new Error();
  } catch { throw new Error(setup); }
  if (fm.isFileStoredIniCloud(path)) throw new Error('请将 X-Media-v9 文件夹设在「我的 iPhone」中。');
  return path;
}

// Keep a private receipt per completed run. Never enumerate the user's
// directory for deletion, or remove a file that has been changed since export.
function maintainCache(fm, folder, names) {
  try {
    const root = fm.joinPath(fm.cacheDirectory(), folderBookmark);
    if (!fm.fileExists(root)) fm.createDirectory(root, true);
    if (names) {
      const files = names.map(name => ({
        name, modified: fm.modificationDate(fm.joinPath(folder, name)).getTime(),
      }));
      fm.writeString(fm.joinPath(root, names[0] + '.json'), JSON.stringify({ folder, files }));
      return;
    }
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const item of fm.listContents(root)) {
      if (!item.endsWith('.json') || !filePattern.test(item.slice(0, -5))) continue;
      const receipt = fm.joinPath(root, item);
      if (fm.modificationDate(receipt).getTime() >= cutoff) continue;
      const batch = JSON.parse(fm.readString(receipt));
      if (batch.folder !== folder) continue;
      for (const file of batch.files) {
        if (!filePattern.test(file.name)) continue;
        const path = fm.joinPath(folder, file.name);
        if (fm.fileExists(path) && !fm.isDirectory(path) &&
            fm.modificationDate(path).getTime() === file.modified) fm.remove(path);
      }
      fm.remove(receipt);
    }
  } catch { /* An unavailable cache must not block a download. */ }
}

function checkItem({ url, ext, convert }) {
  const photo = /^https:\/\/pbs\.twimg\.com\/media\/[\w-]+\?format=(jpe?g|png|webp|gif)&name=orig$/.exec(url);
  const valid = convert ? ext === 'gif' && videoPattern.test(url)
    : ext === 'mp4' ? videoPattern.test(url) : photo && photo[1].replace('jpeg', 'jpg') === ext;
  if (!valid) throw new Error('X 返回的媒体地址或文件类型不正确。');
}

async function originalData({ url, ext }) {
  const request = new Request(url);
  request.timeoutInterval = 90;
  request.onRedirect = () => null;
  const data = await request.load();
  const { statusCode, mimeType } = request.response;
  const expected = ext === 'mp4' ? 'video/mp4' : 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
  if (!data || statusCode !== 200 || String(mimeType).split(';')[0].trim().toLowerCase() !== expected) {
    throw new Error('X 未返回预期的媒体文件（HTTP ' + statusCode + '）。');
  }
  return data;
}

const menuLifetime = 30 * 60 * 1000;
const expired = '选择已过期或缓存已被清理，请在 X 中重新分享。';

// Cancelling a native list stops Shortcuts immediately. Only prune our own
// expired private job directories, never anything in the shared folder.
function pruneMenus(fm, root) {
  try {
    if (!fm.fileExists(root)) return;
    for (const name of fm.listContents(root)) {
      if (!/^[0-9a-f]{32}$/.test(name)) continue;
      const dir = fm.joinPath(root, name);
      const path = fm.joinPath(dir, 'state.json');
      const stamp = fm.modificationDate(fm.fileExists(path) ? path : dir);
      if (stamp && Date.now() - stamp.getTime() > menuLifetime) fm.remove(dir);
    }
  } catch { /* A stale cache must not block a new share. */ }
}

// Write to the shared folder only once all choices have been made.
async function exportFiles(fm, folder, plan, key, gifData) {
  const names = [];
  let complete = false;
  try {
    for (const [index, item] of plan.entries()) {
      const name = 'xm9-' + key + '-' + (index + 1) + '.' + item.ext;
      const path = fm.joinPath(folder, name);
      if (!filePattern.test(name) || fm.fileExists(path)) throw new Error('临时文件名冲突，请重试。');
      const data = item.convert ? gifData(index) : await originalData(item);
      if (!data) throw new Error(expired);
      names.push(name);
      fm.write(path, data);
      if (!fm.fileExists(path) || fm.isDirectory(path)) throw new Error('本地文件写入失败，请检查目录权限和剩余空间。');
    }
    maintainCache(fm, folder, names);
    complete = true;
    return names.join('\n');
  } finally {
    if (!complete) {
      for (const name of names) {
        const path = fm.joinPath(folder, name);
        try { if (fm.fileExists(path) && !fm.isDirectory(path)) fm.remove(path); } catch {}
      }
    }
  }
}

async function downloadPost() {
  const parameter = args.shortcutParameter ?? args.plainTexts?.[0];
  const input = Array.isArray(parameter) && parameter.length === 1 ? parameter[0] : parameter;
  const reply = typeof input === 'string' && /^([0-9a-f]{32}):([1-3])$/.exec(input);
  if (!reply && (typeof input !== 'string' || !/^[1-9]\d{0,19}$/.test(input))) {
    throw new Error('没有收到完整的帖子编号。请在 X 分享菜单中选择 X-Media-v9.3。');
  }
  const fm = FileManager.local();
  const folder = sharedFolder(fm);
  maintainCache(fm, folder);
  const root = fm.joinPath(fm.cacheDirectory(), folderBookmark + '-menus');
  pruneMenus(fm, root);
  const key = UUID.string().toLowerCase().replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/.test(key)) throw new Error('无法创建本地任务。');
  let dir, paused = false, job = { id: input, answers: [], source: {} };
  const choice = reply ? Number(reply[2]) - 1 : -1;
  if (reply) {
    const previous = fm.joinPath(root, reply[1]);
    const path = fm.joinPath(previous, 'state.json');
    if (!fm.fileExists(path)) throw new Error(expired);
    try { job = JSON.parse(fm.readString(path)); } catch { throw new Error(expired); }
    if (!job || job.folder !== folder || !Number.isFinite(job.time) ||
        Date.now() - job.time > menuLifetime || !Number.isInteger(job.count) ||
        choice >= job.count || !/^[1-9]\d{0,19}$/.test(job.id)) throw new Error(expired);
    dir = previous;
    if (!job.plan) job.answers.push(choice);
  }

  function workspace() {
    const next = fm.joinPath(root, key);
    if (dir === next) return next;
    if (fm.fileExists(next)) throw new Error('任务编号冲突，请重新分享。');
    if (dir) fm.move(dir, next);
    else fm.createDirectory(next, true);
    dir = next;
    return dir;
  }
  function menu(labels) {
    if (!labels.length || labels.length > 3 || labels.some(s => !s || /[\r\n]|:\/\//.test(s))) {
      throw new Error('无法生成选择列表。');
    }
    const path = fm.joinPath(workspace(), 'state.json');
    fm.writeString(path, JSON.stringify({ ...job, folder, count: labels.length, time: Date.now() }));
    if (!fm.fileExists(path)) throw new Error('无法暂存选项，请检查本机空间。');
    paused = true;
    return ['MENU ' + key, ...labels.map((label, i) => (i + 1) + ' · ' + label)].join('\n');
  }
  const gifPath = i => fm.joinPath(dir, (i + 1) + '.gif');
  try {
    if (!job.plan) {
      // Replay only decisions, using the cached X metadata and measurements.
      let cursor = 0, pending;
      function choose(title, labels) {
        if (cursor < job.answers.length) return job.answers[cursor++];
        pending = labels.map(label => title + ' · ' + label);
        throw new Error('MENU');
      }
      try { job.plan = await planFor(job.id, choose, job.source); }
      catch (error) {
        if (pending) return menu(pending);
        throw error;
      }
      delete job.source;
      delete job.answers;
    }
    const plan = job.plan;
    if (plan === null) return 'CANCEL';
    if (!Array.isArray(plan) || !plan.length || plan.length > 99) throw new Error('没有可保存的媒体。');
    plan.forEach(checkItem);
    const many = plan.filter(item => item.convert).length > 1;
    let single;
    for (const [i, item] of plan.entries()) {
      if (!item.convert || i < (job.waiting ?? 0)) continue;
      const resume = i === job.waiting;
      // A menu holds only the suggested maximum edge. Render the chosen tier once.
      if (resume && !job.edges?.[choice]) throw new Error(expired);
      const gif = await convertVideo(item.url, resume ? choice : 0, resume ? job.edges[choice] : 0);
      if (gif === null) return 'CANCEL';
      if (gif.choices) {
        if (resume) throw new Error('GIF 选档未生效，请更新脚本后重新分享。');
        job.waiting = i;
        job.edges = gif.edges;
        return menu(gif.choices.map(label => '第 ' + (i + 1) + ' 项 · ' + label));
      }
      if (many) {
        workspace();
        fm.write(gifPath(i), gif);
        if (!fm.fileExists(gifPath(i))) throw new Error('无法暂存 GIF。');
      } else single = gif;
    }
    return await exportFiles(fm, folder, plan, key, i => single || fm.read(gifPath(i)));
  } finally {
    if (dir && !paused) {
      try { if (fm.fileExists(dir)) fm.remove(dir); } catch { /* Expiry handles interrupted cleanup. */ }
    }
  }
}

let output;
try { output = await downloadPost(); }
catch (error) { output = 'ERROR ' + String(error?.message || '无法保存这条帖子。').replace(/[\r\n]+/g, ' '); }
Script.setShortcutOutput(output);
Script.complete();
