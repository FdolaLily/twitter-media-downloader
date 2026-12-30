const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const parse = new Function(readFileSync(join(__dirname, '../ios/mp4.js'), 'utf8') +
  '\nreturn readMp4Timeline;')();
const bytes = (...values) => Buffer.from(values);
const zeros = n => Buffer.alloc(n);
const u32 = (...values) => {
  const data = zeros(values.length * 4);
  values.forEach((n, i) => data.writeUInt32BE(n >>> 0, i * 4));
  return data;
};
function box(type, ...parts) {
  const data = Buffer.concat(parts);
  return Buffer.concat([u32(data.length + 8), Buffer.from(type), data]);
}
const full = (type, ...parts) => box(type, u32(0), ...parts);
const avcC = bytes(1, 0x42, 0xc0, 0x1e, 255, 225, 0, 5, 103, 66, 192, 30, 128, 1, 0, 2, 104, 128);

// 文件布局：四个样本分为三块，第一块两个样本，中间留空，验证偏移不靠简单累加。
function movie({ count = 4, scale = 1000, duration = 400, runs = [[4, 100]], offsets,
  unsigned = false, edit, rotated = false, co64 = false, badOffset = false,
  wide = false, avc = true, fragmented = false, sizes = [6, 7, 6, 8] } = {}) {
  const mdat = box('mdat', u32(2), bytes(101, 1), u32(3), bytes(65, 2, 3), zeros(5),
    u32(2), bytes(65, 4), u32(4), bytes(101, 5, 6, 7));
  const matrix = rotated ? [0, 65536, 0, -65536, 0, 0, 180 << 16] : [65536, 0, 0, 0, 65536, 0, 0];
  const tkhd = full('tkhd', zeros(36), u32(...matrix, 0, 1 << 30, 320 << 16, 180 << 16));
  const mdhd = wide ? box('mdhd', u32(1 << 24), zeros(16), u32(scale, 0, duration)) :
    full('mdhd', zeros(8), u32(scale, duration));
  const entry = box('avc1', zeros(6), bytes(0, 1), zeros(16), bytes(1, 64, 0, 180),
    zeros(50), box('avcC', avcC));
  const chunks = [8, 26, badOffset ? mdat.length : 32];
  const stbl = box('stbl',
    full('stts', u32(runs.length, ...runs.flat())),
    ...(offsets ? [box('ctts', u32(unsigned ? 0 : 1 << 24, offsets.length,
      ...offsets.flatMap(n => [1, n])))] : []),
    sizes ? full('stsz', u32(0, count, ...sizes)) : full('stsz', u32(6, count)),
    ...(avc ? [full('stsd', u32(1), entry), full('stss', u32(2, 1, 4)),
      full('stsc', u32(2, 1, 2, 1, 2, 1, 1)),
      co64 ? full('co64', u32(3, ...chunks.flatMap(n => [0, n]))) :
        full('stco', u32(3, ...chunks))] : []));
  const handler = kind => full('hdlr', u32(0), Buffer.from(kind));
  const edits = edit ? [box('edts', wide ?
    box('elst', u32(1 << 24, 1, 0, edit.span, 0, edit.start, 65536)) :
    full('elst', u32(edit.count ?? 1, edit.span, edit.start, 65536)))] : [];
  const track = box('trak', tkhd, ...edits,
    box('mdia', mdhd, handler('vide'), box('minf', stbl)));
  const moov = box('moov', full('mvhd', zeros(8), u32(1000, 400)),
    box('trak', box('mdia', handler('soun'))), track);
  return Uint8Array.from(Buffer.concat([mdat, moov, ...(fragmented ? [box('moof')] : [])])).buffer;
}

test('按媒体时基和逐帧间隔取边界，末帧以 5 秒的呈现时长收尾', () => {
  const m = parse(movie({ count: 60, scale: 100, duration: 500, sizes: null,
    runs: [[39, 8], [21, 9]], avc: false }));
  assert.equal(m.count, 60);
  assert.equal(m.duration, 5);
  assert.equal(m.fps, 12);
  assert.equal(m.times.length, 61);
  assert.deepEqual(m.times.slice(38, 41), [3.04, 3.12, 3.21]);
  assert.deepEqual(m.times.slice(-2), [4.92, 5]);
  assert.equal(m.avc, null);
});

test('负 ctts 支持 B 帧，时间表按呈现顺序，AVC 字节按解码顺序', () => {
  const source = movie({ offsets: [0, 200, -100, -100] });
  const { times, width, height, avc } = parse(source);
  assert.deepEqual([width, height], [320, 180]);
  assert.deepEqual(times, [0, 0.1, 0.2, 0.3, 0.4]);
  assert.equal(avc.codec, 'avc1.42C01E');
  assert.deepEqual(avc.description, Uint8Array.from(avcC));
  assert.deepEqual(avc.samples, [
    { offset: 8, size: 6, key: true, timestamp: 0 },
    { offset: 14, size: 7, key: false, timestamp: 300000 },
    { offset: 26, size: 6, key: false, timestamp: 100000 },
    { offset: 32, size: 8, key: true, timestamp: 200000 },
  ]);
});

test('宽时基头和 co64 的正 ctts 与单段 edit 的起点抵消', () => {
  const { times, avc } = parse(movie({ wide: true, co64: true, unsigned: true,
    edit: { start: 200, span: 400 }, offsets: [200, 400, 100, 100] }));
  assert.deepEqual(times, [0, 0.1, 0.2, 0.3, 0.4]);
  assert.deepEqual(avc.samples.map(s => s.timestamp), [0, 300000, 100000, 200000]);
  assert.deepEqual(avc.samples.map(s => s.offset), [8, 14, 26, 32]);
});

test('单段裁剪保留首尾部分帧，旋转及坏块偏移只回退系统解码', () => {
  const clip = parse(movie({ scale: 100, duration: 40, runs: [[4, 10]],
    edit: { start: 5, span: 200 } }));
  assert.deepEqual(clip.times, [0, 0.05, 0.15, 0.2]);
  assert.equal(clip.avc, null);
  const rotated = parse(movie({ rotated: true }));
  assert.deepEqual([rotated.width, rotated.height, rotated.avc], [180, 320, null]);
  assert.equal(parse(movie({ badOffset: true })).avc, null);
});

test('仅裁掉末帧的一部分或缺失 AVC 参数集时保留时间表', () => {
  const clip = parse(movie({ edit: { start: 0, span: 350 } }));
  assert.deepEqual(clip.times, [0, 0.1, 0.2, 0.3, 0.35]);
  assert.equal(clip.avc, null);
  const broken = movie();
  const data = Buffer.from(broken);
  data[data.indexOf('avcC') + 4 + 5] = 0;
  const result = parse(broken);
  assert.equal(result.avc, null);
  assert.equal(result.count, 4);
});

test('拒绝越界、样本数不一致、重复时间戳、过量帧及不支持的片段', () => {
  for (const input of [new ArrayBuffer(0), movie().slice(0, -1), movie({ scale: 0 }),
    movie({ count: 15001, sizes: null }), movie({ runs: [[0xffffffff, 1]] }),
    movie({ runs: [[3, 100]] }), movie({ offsets: [0, -100, 0, 0] }),
    movie({ offsets: [0] }), movie({ fragmented: true }), movie({ edit: { count: 2 } })]) {
    assert.throws(() => parse(input), /MP4/);
  }
});
