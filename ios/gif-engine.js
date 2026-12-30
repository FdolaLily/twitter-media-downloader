// Runs in a local WebView alongside readMp4Timeline and the bundled gifenc.
// GIF stores delays in centiseconds. Round the boundaries, not each duration.
function gifFrameDelays(times) {
  const frames = times.length - 1;
  const end = Math.round(times[frames] * 100);
  if (end < frames) throw new Error('帧数超过 GIF 的时间精度，无法同时保留帧数和时长。');
  const delays = [];
  let last = 0;
  for (let i = 1; i <= frames; i++) {
    const next = Math.min(end - (frames - i), Math.max(last + 1, Math.round(times[i] * 100)));
    delays.push((next - last) * 10);
    last = next;
  }
  return delays;
}

// Decode AVC samples in their file order and write frames in presentation order.
function decodeAvc(buffer, info, paint) {
  return new Promise((resolve, reject) => {
    const { codec, description, samples } = info.avc;
    let decoder, queued = 0, drawn = 0, feeding = false, flushing = false, done = false;
    // Some WebViews drain the input queue without dispatching dequeue. Check
    // progress against the last painted frame, including while waiting for flush.
    let lastProgress = performance.now();
    const timer = setInterval(() => {
      if (performance.now() - lastProgress >= 8000) finish(new Error('视频解码没有进展。'));
      else feed();
    }, 100);
    function finish(error) {
      if (done) return;
      done = true;
      clearInterval(timer);
      try { if (decoder && decoder.state !== 'closed') decoder.close(); }
      catch { /* Cleanup must not hide an encoding error or leave the promise pending. */ }
      if (error) reject(error);
      else resolve();
    }
    function feed() {
      if (done || flushing || feeding) return;
      feeding = true;
      try {
        // Dequeued samples may still hold decoded surfaces. Bound both queues
        // while leaving room for AVC frame reordering.
        while (!done && queued < samples.length && queued - drawn < 24 && decoder.decodeQueueSize < 8) {
          const sample = samples[queued++];
          decoder.decode(new EncodedVideoChunk({
            type: sample.key ? 'key' : 'delta', timestamp: sample.timestamp,
            data: new Uint8Array(buffer, sample.offset, sample.size),
          }));
        }
        if (!done && queued === samples.length) {
          flushing = true;
          decoder.flush().then(() => finish(drawn === info.count ? null : new Error('解码帧数不符。')), finish);
        }
      } catch (error) { finish(error); }
      finally { feeding = false; }
    }
    try {
      decoder = new VideoDecoder({
        error: finish,
        output(frame) {
          try {
            if (done) return;
            const expected = Math.round(info.times[drawn] * 1e6);
            if (drawn >= info.count || frame.timestamp !== expected) throw new Error('视频解码顺序异常。');
            paint(frame, drawn);
            drawn++;
            lastProgress = performance.now();
          } catch (error) { finish(error); }
          finally {
            try { frame.close(); } catch (error) { finish(error); }
          }
          feed();
        },
      });
      decoder.configure({ codec, description });
      decoder.ondequeue = feed;
      feed();
    } catch (error) { finish(error); }
  });
}

// Scriptable may host a blank page without WebCodecs. Seek into the middle of
// every presentation interval, with the video paused (no wall-clock sampling).
async function seekFrames(buffer, info, paint) {
  const video = document.createElement('video');
  video.muted = video.playsInline = true;
  video.preload = 'auto';
  const src = URL.createObjectURL(new Blob([buffer], { type: 'video/mp4' }));
  function waitForFrame(start, target, index) {
    return new Promise((resolve, reject) => {
      // loadeddata can be suppressed on mobile and is not fired on every seek.
      const events = ['loadeddata', 'canplay', 'seeked', 'timeupdate'];
      const timer = setTimeout(failed, target == null ? 10000 : 6000);
      const poll = setInterval(ready, 25);
      function clear() {
        clearTimeout(timer);
        clearInterval(poll);
        try {
          for (const event of events) video.removeEventListener(event, ready);
          video.removeEventListener('error', failed);
        } catch { /* The video element may have been detached. */ }
      }
      function failed() {
        clear();
        reject(new Error(target == null ? '系统无法打开此 MP4。' : '无法读取视频第 ' + target.toFixed(2) + ' 秒的画面。'));
      }
      function ready() {
        if (video.seeking || video.readyState < 2) return;
        if (target != null) {
          // A delayed event from the preceding seek can be within 10 ms of
          // the target on a short frame. Require the actual frame interval.
          const time = video.currentTime;
          if (!(time >= info.times[index] && time < info.times[index + 1]) || Math.abs(time - target) > 0.01) return;
        }
        clear();
        resolve();
      }
      try {
        for (const event of events) video.addEventListener(event, ready);
        video.addEventListener('error', failed);
        start();
      } catch { failed(); }
    });
  }
  try {
    document.body.appendChild(video);
    await waitForFrame(() => { video.src = src; video.load(); });
    for (let i = 0; i < info.count; i++) {
      const time = (info.times[i] + info.times[i + 1]) / 2;
      if (time >= video.duration) throw new Error('视频时间表与可播放时长不符。');
      await waitForFrame(() => { video.currentTime = time; }, time, i);
      paint(video, i);
    }
  } finally {
    try { video.removeAttribute('src'); video.load(); } catch {}
    try { video.remove(); } catch {}
    try { URL.revokeObjectURL(src); } catch {}
  }
}

class GifOverflow extends Error {
  constructor(estimate) { super('GIF 超出所选上限。'); this.estimate = estimate; }
}

// Reuse a palette while its sampled colour error stays close to the frame
// that built it. Check before encoding so a scene change refreshes immediately.
function frameMapper(colors) {
  const grid = new Uint8Array(4096 * 4);
  for (let i = 0; i < 4096; i++) {
    grid.set([8 + (i >> 8) * 16, 8 + ((i >> 4) & 15) * 16, 8 + (i & 15) * 16, 255], i * 4);
  }
  let palette, lookup, baseline, age;
  const detail = new Array(4096);
  const bucket = (r, g, b) => ((r & 240) << 4) | (g & 240) | (b >> 4);

  function rebuild(rgba) {
    // A single RGB444 cell can contain both a solid backdrop and shadows.
    // Keep exact swatches for the most common flat colours across refreshes.
    const counts = new Map();
    const step = 4 * (Math.floor(rgba.length / (4 * 4096)) | 1);
    for (let i = 0; i < rgba.length; i += step) {
      const rgb = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
      counts.set(rgb, (counts.get(rgb) || 0) + 1);
    }
    const samples = Math.ceil(rgba.length / step);
    const common = rgb => (counts.get(rgb) || 0) * 100 >= samples;
    // Fold codec noise into a solid black or white endpoint only if that
    // endpoint is present. Other neighbouring greys may be distinct surfaces.
    const black = common(0), white = common(0xffffff);
    const flat = [...counts.keys()].filter(common)
      .sort((a, b) => counts.get(b) - counts.get(a))
      .map(rgb => [rgb >> 16, (rgb >> 8) & 255, rgb & 255])
      .filter(c => {
        const hi = Math.max(...c), lo = Math.min(...c);
        if (black && hi > 0 && hi <= 3) return false;
        if (white && lo < 255 && lo >= 252) return false;
        return true;
      })
      .slice(0, 8);
    palette = TmdGifenc.quantize(rgba, colors - flat.length, { format: 'rgb444' });
    const anchors = new Map();
    for (const [r, g, b] of flat) {
      let index = palette.findIndex(c => c[0] === r && c[1] === g && c[2] === b);
      if (index < 0) index = palette.push([r, g, b]) - 1;
      const key = bucket(r, g, b);
      if (!anchors.has(key)) anchors.set(key, []);
      anchors.get(key).push(index);
    }
    lookup = TmdGifenc.applyPalette(grid, palette, 'rgb444');
    detail.fill(null);
    for (const [key, indices] of anchors) {
      // Use the backdrop itself, not the cell centre (8,8,8 for black).
      lookup[key] = indices[0];
      if (indices.length === 1) continue;
      // Only subdivide cells shared by several flat colours. Mapping every
      // compression artefact to a different shade makes the GIF much larger.
      const fine = detail[key] = new Uint8Array(4096);
      for (let low = 0; low < fine.length; low++) {
        let best = Infinity;
        for (const index of indices) {
          const c = palette[index];
          const d = ((c[0] & 15) - (low >> 8)) ** 2 +
            ((c[1] & 15) - ((low >> 4) & 15)) ** 2 + ((c[2] & 15) - (low & 15)) ** 2;
          if (d < best) {
            best = d;
            fine[low] = index;
          }
        }
      }
    }
  }

  function colorIndex(r, g, b) {
    const key = bucket(r, g, b);
    const fine = detail[key];
    return fine ? fine[((r & 15) << 8) | ((g & 15) << 4) | (b & 15)] : lookup[key];
  }

  function score(rgba) {
    let sum = 0, samples = 0, bad = 0;
    const step = 4 * (Math.floor(rgba.length / (4 * 2048)) | 1);
    for (let i = 0; i < rgba.length; i += step) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const color = palette[colorIndex(r, g, b)];
      const d = (color[0] - r) ** 2 + (color[1] - g) ** 2 + (color[2] - b) ** 2;
      sum += d;
      if (d > 48 * 48) bad++;
      samples++;
    }
    return { error: sum / samples, bad: bad / samples };
  }
  return rgba => {
    const current = palette && score(rgba);
    if (!current || age >= 24 || current.error > baseline.error * 1.25 + 60 ||
        current.bad > baseline.bad + 0.005) {
      rebuild(rgba);
      baseline = score(rgba);
      age = 0;
    }
    age++;
    const pixels = new Uint8Array(rgba.length / 4);
    for (let i = 0, j = 0; i < rgba.length; i += 4) {
      pixels[j++] = colorIndex(rgba[i], rgba[i + 1], rgba[i + 2]);
    }
    return { palette, pixels };
  };
}

async function encodeXGif(buffer, limitMiB, maxEdge, preview, progress) {
  if (!buffer.byteLength || buffer.byteLength > 100 * 1024 * 1024) throw new Error('源视频为空或超过 100 MiB。');
  const info = readMp4Timeline(buffer);
  if (info.duration > 120) throw new Error('源视频超过 120 秒，无法完整转为 GIF。');
  const delays = gifFrameDelays(info.times);
  const limit = limitMiB * 1024 * 1024;
  const threshold = 10 * 1024 * 1024;
  const longest = Math.max(info.width, info.height);
  // Bound the initial work for long, high resolution clips without dropping frames.
  const scale = Math.sqrt(8 * limit / (info.width * info.height * info.count));
  let edge = Math.min(maxEdge, longest, Math.max(64, Math.round(longest * scale)));
  let fast = !!info.avc && typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined';
  for (;;) {
    const canvas = document.createElement('canvas');
    const width = canvas.width = Math.max(1, Math.round(info.width * edge / longest));
    const height = canvas.height = Math.max(1, Math.round(info.height * edge / longest));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const encoder = TmdGifenc.GIFEncoder();
    const colors = limit / info.count < 1200 ? 64 : 256;
    const mapFrame = frameMapper(colors);
    let written = 0, paintError;
    function writeFrame(frame, index) {
      ctx.drawImage(frame, 0, 0, width, height);
      const rgba = ctx.getImageData(0, 0, width, height).data;
      const { pixels, palette } = mapFrame(rgba);
      encoder.writeFrame(pixels, width, height, { palette, delay: delays[index], repeat: 0 });
      written++;
      progress();
      const bytes = encoder.bytesView().byteLength;
      if (preview && bytes > threshold) throw new GifOverflow(bytes * info.count / written);
      if (bytes >= limit) throw new GifOverflow(bytes * info.count / written);
    }
    function paint(frame, index) {
      try { writeFrame(frame, index); }
      catch (error) { paintError = error; throw error; }
    }
    try {
      if (fast) await decodeAvc(buffer, info, paint);
      else await seekFrames(buffer, info, paint);
      if (written !== info.count) throw new Error('输出帧数与源视频不符。');
      encoder.finish();
      const bytes = encoder.bytesView();
      if (preview && bytes.byteLength > threshold) throw new GifOverflow(bytes.byteLength);
      if (bytes.byteLength > limit) throw new GifOverflow(bytes.byteLength);
      return { bytes, count: written, duration: info.duration, fps: info.fps, width, height };
    } catch (error) {
      if (error instanceof GifOverflow) {
        // At 10 MiB the size menu is inevitable. Do not finish, resize or
        // transfer a large file before the user has chosen a tier.
        if (preview) {
          const cap = error.estimate > limit
            ? Math.max(48, Math.floor(edge * 0.82 * Math.sqrt(limit / error.estimate))) : edge;
          return { menu: true, constrained: error.estimate > limit,
            width: Math.max(1, Math.round(info.width * cap / longest)),
            height: Math.max(1, Math.round(info.height * cap / longest)),
            count: info.count, duration: info.duration };
        }
        if (edge <= 48) throw new Error('保留全部帧后仍超过上限，请选择更大的文件档位。');
        edge = Math.max(48, Math.floor(edge * 0.92 * Math.sqrt(limit / error.estimate)));
      } else if (fast && !paintError) {
        fast = false;
      } else {
        throw error;
      }
    } finally {
      canvas.width = canvas.height = 0;
    }
  }
}

// HTTPS is used for the primary read. If WebKit denies that fetch, the app
// reloads a local HTML file next to the MP4 and reads the sibling file here.
async function readVideoBytes() {
  const src = document.body.dataset.source;
  if (src === 'source.mp4') {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', 'source.mp4');
      xhr.responseType = 'arraybuffer';
      xhr.timeout = 30000;
      xhr.onerror = xhr.onabort = xhr.ontimeout = () => reject(new Error('无法读取临时视频文件。'));
      xhr.onload = () => xhr.response?.byteLength ? resolve(xhr.response) : xhr.onerror();
      xhr.send();
    });
  }
  if (!/^https:\/\/video\.twimg\.com\//.test(src)) throw new Error('视频来源不正确。');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(src, { credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: controller.signal });
    if (!response.ok || !/^video\/mp4(?:;|$)/i.test(response.headers.get('content-type'))) {
      throw new Error('X 未返回有效的 MP4。');
    }
    if (Number(response.headers.get('content-length')) > 100 * 1024 * 1024) {
      throw new Error('源视频超过 100 MiB。');
    }
    return await response.arrayBuffer();
  } catch (error) {
    if (error.name === 'TypeError') return null;
    if (error.name === 'AbortError') throw new Error('读取 X 视频超时。');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

window.xm = (() => {
  let bytes, offset, status;
  // A native Shortcuts size selection resumes in a new WebView.
  const longest = Number(document.body.dataset.edge);
  async function encode(index) {
    const buffer = await readVideoBytes();
    if (!buffer) return { retry: true };
    status = { pending: true, frames: 0 };
    const result = await encodeXGif(buffer, [20, 10, 5][index], longest || 960, !longest, () => status.frames++);
    if (result.menu) return result;
    const { width, height, count, duration, fps } = result;
    bytes = result.bytes;
    offset = 0;
    return { width, height, count, duration, fps, size: bytes.length };
  }
  return {
    start(index) {
      status = { pending: true, frames: -1 };
      encode(index).then(info => { status = info; },
        e => { status = { error: String(e?.message || 'GIF 转换失败。') }; });
    },
    status() { return JSON.stringify(status); },
    take() {
      const stop = Math.min(offset + 128 * 1024, bytes.length);
      let text = '';
      // Use non-control UTF-16 code units for a lossless local WebView bridge.
      while (offset < stop) {
        const run = new Uint16Array(Math.min(8192, stop - offset));
        for (let i = 0; i < run.length; i++) run[i] = bytes[offset++] + 256;
        text += String.fromCharCode(...run);
      }
      if (offset === bytes.length) bytes = null;
      return text;
    },
  };
})();
true;
