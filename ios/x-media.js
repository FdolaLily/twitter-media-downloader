// Entry point of the installed Scriptable script. The builder embeds both
// modules once. The caller supplies only a decimal string, never source code.
async function planFor(postId) {
  /*__RESOLVER__*/
  return resolveMedia(postId);
}

async function convertVideo(url) {
  /*__CONVERTER__*/
  return makeGif(url);
}

const folderBookmark = 'X-Media-v9';
const filePattern = /^xm9-[0-9a-f]{32}-[1-9]\d?\.(?:jpg|png|webp|gif|mp4)$/;
const videoPattern = /^https:\/\/video\.twimg\.com\/(?:[\w-]+\/)*[\w-]+\.mp4(?:\?[\w%&=.+~-]+)?$/;

function sharedFolder(fm) {
  const setup = '请先在快捷指令 App 中单独运行 X-Media-v9，完成本机文件夹设置。';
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

async function downloadPost() {
  const parameter = args.shortcutParameter ?? args.plainTexts?.[0];
  const id = Array.isArray(parameter) && parameter.length === 1 ? parameter[0] : parameter;
  if (typeof id !== 'string' || !/^[1-9]\d{0,19}$/.test(id)) {
    throw new Error('没有收到完整的帖子编号。请在 X 分享菜单中选择 X-Media-v9。');
  }
  const fm = FileManager.local();
  const folder = sharedFolder(fm);
  maintainCache(fm, folder);
  const plan = await planFor(id);
  if (plan === null) return 'CANCEL';
  if (!Array.isArray(plan) || !plan.length || plan.length > 99) throw new Error('没有可保存的媒体。');
  plan.forEach(checkItem);
  const key = UUID.string().toLowerCase().replace(/-/g, '');
  const names = [];
  let complete = false;
  try {
    for (const [index, item] of plan.entries()) {
      const name = 'xm9-' + key + '-' + (index + 1) + '.' + item.ext;
      const path = fm.joinPath(folder, name);
      if (!filePattern.test(name) || fm.fileExists(path)) throw new Error('临时文件名冲突，请重试。');
      const data = item.convert ? await convertVideo(item.url) : await originalData(item);
      if (data === null) return 'CANCEL';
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

let output;
try { output = await downloadPost(); }
catch (error) { output = 'ERROR ' + String(error?.message || '无法保存这条帖子。').replace(/[\r\n]+/g, ' '); }
Script.setShortcutOutput(output);
Script.complete();
