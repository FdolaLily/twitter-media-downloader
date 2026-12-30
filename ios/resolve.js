// X-Media · 以文本保留完整帖子 ID，避免 64 位整数丢失精度。
function validPostID(id) {
  return typeof id === 'string' && /^[1-9][0-9]{0,19}$/.test(id);
}

// 在 X 的公开嵌入页内运行。由页面生成本次请求，只读取与当前帖子匹配的结果。
const embedReader = String.raw`(function readEmbed() {
  let done = false;
  function finish(value) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    completion(JSON.stringify(value));
  }
  const timer = setTimeout(() => finish({ error: 'X 加载超时，请稍后重试。' }), 15000);
  async function read() {
    if (done) return;
    try {
      if (location.origin !== 'https://platform.twitter.com') {
        return finish({ error: '未能打开 X 嵌入页面。' });
      }
      const ids = new URL(location.href).searchParams.getAll('id');
      if (ids.length !== 1 || !/^[1-9][0-9]{0,19}$/.test(ids[0])) {
        return finish({ error: 'X 嵌入页的帖子 ID 无效。' });
      }
      const id = ids[0];
      const entry = performance.getEntriesByType('resource').find(({ name }) =>
        name.startsWith('https://cdn.syndication.twimg.com/tweet-result?') &&
        new URL(name).searchParams.get('id') === id);
      if (!entry) return setTimeout(read, 200);
      const response = await fetch(entry.name, { credentials: 'omit', redirect: 'error' });
      if (!response.ok) return finish({ error: 'X 无法提供此帖（HTTP ' + response.status + '）。' });
      finish({ post: await response.json() });
    } catch {
      finish({ error: '读取 X 公开帖子失败，请检查网络或稍后重试。' });
    }
  }
  read();
})()`;

async function loadPost(id) {
  const page = new WebView();
  page.shouldAllowRequest = request =>
    /^https:\/\/(?:platform\.twitter\.com|cdn\.syndication\.twimg\.com)\//.test(request.url);
  const request = new Request('https://platform.twitter.com/embed/Tweet.html?dnt=true&lang=en&id=' + id);
  request.timeoutInterval = 20;
  let result;
  try {
    await page.loadRequest(request);
    result = JSON.parse(await page.evaluateJavaScript(embedReader, true));
  } catch {
    throw new Error('无法加载 X 嵌入页面，请检查网络后重试。');
  }
  if (result.error) throw new Error(result.error);
  if (result.post?.id_str !== id || result.post.__typename === 'TweetTombstone') {
    throw new Error('X 未公开提供此帖，帖子可能已删除或需要登录。');
  }
  return result.post;
}

function photoURL(url) {
  if (typeof url !== 'string') return null;
  const photo = /^https:\/\/pbs\.twimg\.com\/media\/([\w-]+)(?:\.(jpe?g|png|webp|gif))?(?:\?([^#\s]*))?$/i.exec(url);
  if (!photo) return null;
  const ext = photo[2] || /(?:^|&)format=(jpe?g|png|webp|gif)(?:&|$)/i.exec(photo[3])?.[1];
  if (!ext) return null;
  return 'https://pbs.twimg.com/media/' + photo[1] + '?format=' + ext.toLowerCase() + '&name=orig';
}

const MiB = 1024 * 1024;
const sizeThreshold = 10 * MiB;
const videoAddress = /^https:\/\/video\.twimg\.com\/(?:[\w-]+\/)*[\w-]+\.mp4(?:\?[\w%&=.+~-]+)?$/;

function mp4Variants(variants) {
  const unique = new Map();
  for (const variant of variants) {
    if (variant?.content_type !== 'video/mp4' || typeof variant.url !== 'string') continue;
    if (!videoAddress.test(variant.url)) continue;
    const bitrate = Number(variant.bitrate);
    unique.set(variant.url, { url: variant.url, bitrate: Number.isFinite(bitrate) && bitrate > 0 ? bitrate : 0 });
  }
  return [...unique.values()].sort((a, b) => b.bitrate - a.bitrate);
}

function mediaOf(post) {
  if (Array.isArray(post.mediaDetails) && post.mediaDetails.length) return post.mediaDetails;
  // 若 X 仅提供视频封面，不将其作为照片，也不误下引用帖。
  if (post.video) throw new Error('X 未提供完整的视频信息。');
  if (Array.isArray(post.photos)) return post.photos.map(photo => ({ type: 'photo', media_url_https: photo.url }));
  return [];
}

function planItem(item, index) {
  const number = index + 1;
  if (item?.type === 'photo') {
    const url = photoURL(item.media_url_https);
    if (url) return { number, url };
  } else if (item?.type === 'video' || item?.type === 'animated_gif') {
    const animated = item.type === 'animated_gif';
    const variants = Array.isArray(item.video_info?.variants) ? item.video_info.variants : [];
    if (animated) {
      const native = variants.find(v => v?.content_type === 'image/gif');
      const url = [native?.url, item.media_url_https].map(photoURL).find(u => u?.includes('format=gif&'));
      if (url) return { number, url };
    }
    const videos = mp4Variants(variants);
    const duration = Number(item.video_info?.duration_millis) / 1000;
    if (videos.length) return { number, videos, animated, duration: Number.isFinite(duration) ? duration : null };
  }
  throw new Error('第 ' + number + ' 项没有可用的 X 原图或 MP4 直链。');
}

// 只探测需比较版本或限制转码源大小的视频。原始文件在实际下载时校验。
async function readHead(url) {
  if (typeof url !== 'string' || !videoAddress.test(url)) throw new Error('视频地址无效。');
  const request = new Request(url);
  request.method = 'HEAD';
  request.timeoutInterval = 8;
  request.onRedirect = () => null;
  try {
    await request.load();
  } catch {
    if (!request.response) return null;
  }
  return request.response;
}

async function measure(head, number, url, estimate = null) {
  const response = await head(url);
  if (!response) {
    if (estimate) return { bytes: estimate, estimated: true };
    throw new Error('无法连接 X 媒体服务器，请稍后重试。');
  }
  const { statusCode, mimeType, headers } = response;
  if (statusCode !== 200 || String(mimeType).split(';')[0].trim().toLowerCase() !== 'video/mp4') {
    throw new Error('第 ' + number + ' 项已失效或非预期媒体（HTTP ' + statusCode + '）。');
  }
  const bytes = Number(headers?.['Content-Length'] || headers?.['content-length']);
  return Number.isSafeInteger(bytes) && bytes > 0 ? { bytes, estimated: false } : { bytes: estimate, estimated: true };
}

function sizeLabel({ bytes, estimated }) {
  return bytes == null ? '大小未知' : (estimated ? '约 ' : '') + (bytes / MiB).toFixed(2) + ' MiB';
}

function videoFile(url, convert) {
  return { url, ext: convert ? 'gif' : 'mp4', convert };
}

function videoLabel(choice, index, choices) {
  const tier = choices.length === 1 ? '原视频' : index === 0 ? '大' : index === choices.length - 1 ? '小' : '中';
  const resolution = choice.url.match(/\/(\d{2,5})x(\d{2,5})\//);
  return [tier, sizeLabel(choice), resolution && resolution[1] + ' × ' + resolution[2],
    choice.bitrate && (choice.bitrate / 1e6).toFixed(2) + ' Mbps'].filter(Boolean).join(' · ');
}

async function prepare(item, head, convertVideo) {
  const { number, url, videos, duration } = item;
  if (url) {
    const ext = url.match(/\?format=(jpe?g|png|webp|gif)&/)[1].replace('jpeg', 'jpg');
    return { url, ext, convert: false };
  }
  if (item.animated || convertVideo) {
    if (videos.length === 1) return videoFile(videos[0].url, true);
    for (const source of videos) {
      const { bytes } = await measure(head, number, source.url);
      if (bytes == null || bytes <= 100 * MiB) return videoFile(source.url, true);
    }
    throw new Error('源视频超过 100 MiB，无法制作 GIF。');
  }
  // 与桌面端一致：只在 X 实际提供的版本中选高、中、低码率，再按可知的大小排序。
  const candidates = videos.length <= 3 ? videos : [videos[0], videos[Math.floor(videos.length / 2)], videos[videos.length - 1]];
  const choices = await Promise.all(candidates.map(async video => {
    const size = Math.ceil(video.bitrate * duration / 8 * 1.05);
    const estimate = Number.isSafeInteger(size) && size > 0 ? size : null;
    return { ...video, ...await measure(head, number, video.url, estimate) };
  }));
  const unknown = choices.some(c => c.bytes == null);
  if (!unknown) choices.sort((a, b) => b.bytes - a.bytes);
  if (choices.some(c => c.bytes > sizeThreshold) || (choices.length > 1 && unknown)) {
    return { title: '第 ' + number + ' 项 · 选择 MP4 清晰度', choices };
  }
  return videoFile(choices[0].url, false);
}

async function loadItems(id) {
  const post = await loadPost(id);
  let items = mediaOf(post);
  if (!items.length && post.quoted_tweet) {
    const quote = post.quoted_tweet;
    if (!validPostID(quote.id_str) || quote.id_str === id) {
      throw new Error('X 未提供可用的直接引用帖。');
    }
    // 引用卡片可能只包含缩略图。缺少媒体详情时只再取一次，不跟随更深的引用。
    items = mediaOf(quote.mediaDetails?.length ? quote : await loadPost(quote.id_str));
  }
  if (!items.length) throw new Error('此帖及其直接引用中没有可下载的图片或视频。');
  return items.map(planItem);
}

// 快捷指令可能在任一菜单暂停。仅暂存当前帖的媒体规格和测量结果，按原顺序重放选择。
async function resolveMedia(id, choose, state = {}) {
  if (!validPostID(id)) throw new Error('帖子 ID 无效，请从 X 重新分享。');
  if (!state.items) state.items = await loadItems(id);
  const hasVideo = state.items.some(item => item.videos && !item.animated);
  let convert = false;
  if (hasVideo) {
    const overLimit = state.items.some(item => item.videos && !item.animated && item.duration > 120);
    const labels = overLimit ? ['保存原视频（MP4）'] : ['原视频（MP4）', 'GIF 动图（最多 120 秒）'];
    const mode = await choose(overLimit ? '视频超过 120 秒，无法完整转为 GIF' : '视频保存为', labels);
    if (!Number.isInteger(mode) || mode < 0 || mode >= labels.length) return null;
    convert = mode === 1;
  }
  if (!state.prepared) {
    if (state.items.some(item => (item.animated || convert) && item.duration > 120)) {
      throw new Error('视频超过 120 秒，无法完整转为 GIF。');
    }
    const cache = new Map();
    function head(url) {
      if (!cache.has(url)) cache.set(url, readHead(url));
      return cache.get(url);
    }
    state.prepared = await Promise.all(state.items.map(item => prepare(item, head, convert)));
  }
  const files = [];
  for (const item of state.prepared) {
    if (!item.choices) files.push(item);
    else {
      const selected = await choose(item.title, item.choices.map(videoLabel));
      if (!Number.isInteger(selected) || !item.choices[selected]) return null;
      files.push(videoFile(item.choices[selected].url, false));
    }
  }
  return files;
}
