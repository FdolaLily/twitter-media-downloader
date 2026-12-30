// 常规 MP4 的时间单位是媒体时基。只有 edit list 的片段长度使用电影时基。
function readMp4Timeline(buffer) {
  const limit = 15000;
  function check(ok, message = 'MP4 视频轨数据不完整或格式异常。') {
    if (!ok) throw new Error(message);
  }
  check(buffer instanceof ArrayBuffer);
  const view = new DataView(buffer);
  function at(box, offset, size) {
    check(offset >= 0 && box.start + offset + size <= box.end);
    return box.start + offset;
  }
  const u8 = (box, i) => view.getUint8(at(box, i, 1));
  const u16 = (box, i) => view.getUint16(at(box, i, 2));
  const u32 = (box, i) => view.getUint32(at(box, i, 4));
  const i32 = (box, i) => view.getInt32(at(box, i, 4));
  function int64(box, i, signed = false) {
    const value = (signed ? i32 : u32)(box, i) * 4294967296 + u32(box, i + 4);
    check(Number.isSafeInteger(value));
    return value;
  }
  const tag = (box, i) => String.fromCharCode(...new Uint8Array(buffer, at(box, i, 4), 4));
  let boxCount = 0;
  function children(parent, offset = 0) {
    const boxes = [];
    while (parent.start + offset < parent.end) {
      check(++boxCount <= 50000);
      const size = u32(parent, offset);
      const length = size === 1 ? int64(parent, offset + 8) : size || parent.end - parent.start - offset;
      const header = size === 1 ? 16 : 8;
      check(length >= header);
      const start = at(parent, offset, length);
      boxes.push({ type: tag(parent, offset + 4), start: start + header, end: start + length });
      offset += length;
    }
    return boxes;
  }
  function one(boxes, type, optional = false) {
    const matches = boxes.filter(box => box.type === type);
    check(matches.length === 1 || (optional && !matches.length));
    return matches[0];
  }
  function version(box) {
    const v = u8(box, 0);
    check(v <= 1);
    return v;
  }
  function rows(box, stride, start = 8) {
    const number = u32(box, start - 4);
    check(number > 0 && number <= limit, 'MP4 视频帧数无效或超过 15000 帧。');
    at(box, start, number * stride);
    return number;
  }

  const file = children({ start: 0, end: view.byteLength });
  const movie = children(one(file, 'moov'));
  check(!file.some(b => b.type === 'moof') && !movie.some(b => b.type === 'mvex'),
    '暂不支持分片 MP4 视频。');
  let track, media;
  for (const box of movie.filter(b => b.type === 'trak')) {
    const candidate = children(box);
    const mdia = children(one(candidate, 'mdia'));
    if (tag(one(mdia, 'hdlr'), 8) === 'vide') {
      track = candidate;
      media = mdia;
      break;
    }
  }
  check(track, 'MP4 中没有可读取的视频轨。');
  const mdhd = one(media, 'mdhd');
  const scale = u32(mdhd, version(mdhd) ? 20 : 12);
  const duration = version(mdhd) ? int64(mdhd, 24) : u32(mdhd, 16);
  check(scale > 0 && duration !== 0xffffffff);
  const tkhd = one(track, 'tkhd');
  const matrix = version(tkhd) ? 52 : 40;
  let width = u32(tkhd, matrix + 36) / 65536;
  let height = u32(tkhd, matrix + 40) / 65536;
  check(width > 0 && height > 0);
  if (!i32(tkhd, matrix) && !i32(tkhd, matrix + 16)) [width, height] = [height, width];
  const table = children(one(children(one(media, 'minf')), 'stbl'));
  const stsz = one(table, 'stsz');
  const fixed = u32(stsz, 4);
  const total = rows(stsz, fixed ? 0 : 4, 12);
  const stts = one(table, 'stts');
  const ctts = one(table, 'ctts', true);

  // 保留解码顺序用于 WebCodecs，另按 PTS 排序作为显示顺序（含 B 帧）。
  const frames = [];
  let dts = 0;
  function runs(box, add) {
    const n = rows(box, 8);
    const signed = version(box) === 1;
    check(!signed || box === ctts);
    const valueAt = signed ? i32 : u32;
    let index = 0;
    for (let i = 0; i < n; i++) {
      const count = u32(box, 8 + i * 8);
      const value = valueAt(box, 12 + i * 8);
      check(count && count <= total - index);
      for (let j = 0; j < count; j++) add(index++, value);
    }
    check(index === total);
  }
  runs(stts, (_, delta) => {
    check(delta > 0);
    frames.push({ pts: dts });
    dts += delta;
  });
  if (ctts) runs(ctts, (index, offset) => { frames[index].pts += offset; });
  const sorted = [...frames].sort((a, b) => a.pts - b.pts);
  for (let i = 1; i < total; i++) check(sorted[i].pts > sorted[i - 1].pts);
  // stts 的最后一个解码间隔可能因取整多出一拍，显示终点以媒体时长为准。
  let start = sorted[0].pts;
  const mediaEnd = start + (duration || dts);
  let end = mediaEnd;
  let roundedEditEnd = false;
  check(Number.isSafeInteger(end) && end > sorted[total - 1].pts);
  const edits = one(track, 'edts', true);
  const list = edits && one(children(edits), 'elst', true);
  if (list) {
    check(u32(list, 4) === 1, '暂不支持多段剪辑的 MP4 视频。');
    const wide = version(list);
    const span = wide ? int64(list, 8) : u32(list, 8);
    const offset = wide ? int64(list, 16, true) : i32(list, 12);
    check(offset >= start && offset >= 0 && u32(list, wide ? 24 : 16) === 65536,
      '暂不支持空白片段或变速的 MP4 视频。');
    const mvhd = one(movie, 'mvhd');
    const clock = u32(mvhd, version(mvhd) ? 20 : 12);
    check(clock && span > 0 && Number.isSafeInteger(span * scale));
    start = offset;
    end = Math.min(end, start + span * scale / clock);
    // 在两个时基的整数积上比较，严格小于一个电影时基单位且小于 1 ms。
    // 只影响是否可直接解码，不延长实际播放时间。
    // 部分带 B 帧的恒定帧率视频在 mdhd 多计了一个间隔。只有解码总时长、
    // 帧数和每一个显示时间戳都能相互验证时，才忽略这一个尾部填充。
    const step = dts / total;
    const padded = ctts && start > 0 && Number.isInteger(step) && duration - dts === step &&
      sorted.every((frame, i) => frame.pts === start + i * step);
    const fullSpan = (padded ? dts : mediaEnd - start) * clock;
    const gap = fullSpan - span * scale;
    roundedEditEnd = Number.isSafeInteger(fullSpan) && gap >= 0 &&
      gap * 1000 < scale * Math.min(clock, 1000);
  }
  const visible = sorted.filter((frame, i) =>
    frame.pts < end && (i + 1 === total || sorted[i + 1].pts > start));
  const count = visible.length;
  const seconds = (end - start) / scale;
  check(count && seconds > 0 && Number.isSafeInteger(Math.round(seconds * 1e6)));
  const times = visible.map(frame => {
    const time = Math.max(0, frame.pts - start) / scale;
    frame.timestamp = Math.round(time * 1e6);
    return time;
  });
  times.push(seconds);

  // 可选快速路径。仅直送未裁剪、无旋转、单一 AVC 配置的完整帧序列。
  // 其它编码或缺少可靠的定位信息时，保留上面的时间表供系统视频解码器使用。
  function avcSamples() {
    const identity = [65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824];
    if (count !== total || start !== sorted[0].pts || (end !== mediaEnd && !roundedEditEnd) ||
        sorted.some((f, i) => i && f.timestamp <= sorted[i - 1].timestamp) ||
        !identity.every((v, i) => i32(tkhd, matrix + i * 4) === v)) return null;
    const stsd = one(table, 'stsd');
    check(u32(stsd, 4) === 1);
    const entry = one(children(stsd, 8), 'avc1');
    check(u16(entry, 6) === 1 && u16(entry, 24) === width && u16(entry, 26) === height);
    const details = children(entry, 78);
    const aspect = one(details, 'pasp', true);
    check(!one(details, 'clap', true) && (!aspect || u32(aspect, 0) === u32(aspect, 4)));
    const config = one(details, 'avcC');
    check(u8(config, 0) === 1 && (u8(config, 4) & 3) !== 2);
    // avc1 必须在配置中提供 SPS 和 PPS。缺失、截断时不尝试直接解码。
    let pos = 6;
    function parameters(n, type) {
      check(n);
      for (let i = 0; i < n; i++) {
        const length = u16(config, pos);
        check(length && (u8(config, pos + 2) & 31) === type);
        pos += 2 + length;
        at(config, pos, 0);
      }
    }
    parameters(u8(config, 5) & 31, 7);
    parameters(u8(config, pos++), 8);
    const description = new Uint8Array(buffer, config.start, config.end - config.start);
    const codec = 'avc1.' + Array.from(description.subarray(1, 4),
      b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    const stss = one(table, 'stss', true);
    const keys = new Set();
    if (stss) {
      const n = rows(stss, 4);
      for (let i = 0; i < n; i++) {
        const key = u32(stss, 8 + i * 4);
        check(key && key <= total && !keys.has(key));
        keys.add(key);
      }
      check(keys.has(1));
    }
    const stsc = one(table, 'stsc');
    const offsets = one(table, 'stco', true) || one(table, 'co64');
    const wide = offsets.type === 'co64';
    check(wide || !one(table, 'co64', true));
    const chunks = rows(offsets, wide ? 8 : 4);
    const groups = rows(stsc, 12);
    check(u32(stsc, 8) === 1);
    const data = one(file, 'mdat');
    const samples = [];
    let lastEnd = data.start;
    for (let i = 0; i < groups; i++) {
      const first = u32(stsc, 8 + i * 12);
      const perChunk = u32(stsc, 12 + i * 12);
      const next = i + 1 === groups ? chunks + 1 : u32(stsc, 20 + i * 12);
      check(first < next && next <= chunks + 1 && perChunk && u32(stsc, 16 + i * 12) === 1);
      for (let c = first - 1; c < next - 1; c++) {
        let offset = wide ? int64(offsets, 8 + c * 8) : u32(offsets, 8 + c * 4);
        check(offset >= lastEnd && perChunk <= total - samples.length);
        for (let j = 0; j < perChunk; j++) {
          const index = samples.length;
          const size = fixed || u32(stsz, 12 + index * 4);
          check(size && offset + size <= data.end);
          samples.push({ offset, size, key: !stss || keys.has(index + 1), timestamp: frames[index].timestamp });
          offset += size;
        }
        lastEnd = offset;
      }
    }
    check(samples.length === total);
    return { codec, description, samples };
  }
  let avc = null;
  try { avc = avcSamples(); } catch { /* 未满足快速解码条件。 */ }
  return { times, count, duration: seconds, fps: count / seconds, width, height, avc };
}
