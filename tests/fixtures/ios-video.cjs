// Run via page.evaluate(makeVideo, options) in an offline, secure Edge context.
async function makeVideo({ width = 160, height = 90, count = 60, fps = 12, noise = false, dark = false } = {}) {
    if (![width, height, count, fps].every(n => Number.isInteger(n) && n > 0)
        || width % 2 || height % 2 || count > 4096) {
        throw new Error('Use positive even dimensions, integer fps and 1–4096 frames');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    const pixels = noise && ctx.createImageData(width, height);
    let seed = 12345;
    function paint(i) {
        if (pixels) {
            // Repeatable high-detail input for size and palette tests.
            const data = new Uint32Array(pixels.data.buffer);
            for (let p = 0; p < data.length; p++) {
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                data[p] = 0xff000000 | (seed >>> 8);
            }
            ctx.putImageData(pixels, 0, 0);
        }
        ctx.fillStyle = '#101828';
        ctx.fillRect(0, 0, width, noise ? 24 : height);
        if (dark) {
            // The bottom two panels share an RGB444 cell. The moving foreground
            // changes both the palette and the relative abundance of near-black.
            const gradient = ctx.createLinearGradient(0, 24, width, height - 32);
            for (let j = 0; j <= 5; j++) {
                gradient.addColorStop(j / 5, 'hsl(' + ((i * 43 + j * 72) % 360) + ',85%,50%)');
            }
            ctx.fillStyle = gradient;
            ctx.fillRect(0, 24, width, height - 56);
            ctx.fillStyle = '#0e0e0e';
            ctx.fillRect(0, 24, i % 4 < 2 ? width * 0.65 : width * 0.05, height - 56);
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, height - 32, width / 2, 32);
            ctx.fillStyle = '#0c0c0c';
            ctx.fillRect(width / 2, height - 32, width / 2, 32);
        }
        // As in motion.js, sample (12 + 12 * bit, 12) for the zero-based index.
        ctx.fillStyle = '#ffffff';
        for (let bit = 0; bit < 12; bit++) {
            if (i & (1 << bit)) ctx.fillRect(8 + 12 * bit, 8, 8, 8);
        }
        ctx.fillStyle = ['#f97316', '#2dd4bf', '#60a5fa'][i % 3];
        ctx.fillRect(Math.floor(i * (width - 20) / count), Math.max(24, height / 2), 20, 20);
    }

    const samples = [], sync = [];
    let config, failure;
    const encoder = new VideoEncoder({
        output(chunk, metadata) {
            config ??= metadata.decoderConfig?.description;
            if (chunk.type === 'key') sync.push(samples.length + 1);
            const bytes = new Uint8Array(chunk.byteLength);
            chunk.copyTo(bytes);
            samples.push(bytes);
        },
        error(error) { failure = error; }
    });
    try {
        // Baseline AVC has no B-frames, so decode order equals presentation order.
        encoder.configure({
            codec: 'avc1.42002a', width, height, framerate: fps, avc: { format: 'avc' },
            bitrate: Math.max(400000, width * height * fps * 3), hardwareAcceleration: 'prefer-software'
        });
        for (let i = 0; i < count; i++) {
            paint(i);
            const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps) });
            try { encoder.encode(frame, { keyFrame: i % fps === 0 }); }
            finally { frame.close(); }
            if ((i + 1) % 16 === 0) await encoder.flush();
        }
        await encoder.flush();
    } finally {
        if (encoder.state !== 'closed') encoder.close();
        if (failure) throw failure;
    }
    if (!config || samples.length !== count) throw new Error('Incomplete AVC fixture');

    // A midpoint seek must not round to the following keyframe.
    const ticks = 1000, timescale = fps * ticks, duration = count * ticks;
    const zero = n => new Uint8Array(n);
    const u16 = n => Uint8Array.of(n >>> 8, n);
    function u32(...numbers) {
        const bytes = zero(numbers.length * 4);
        const view = new DataView(bytes.buffer);
        numbers.forEach((n, i) => view.setUint32(4 * i, n));
        return bytes;
    }
    function box(type, ...parts) {
        const body = new Blob(parts);
        return new Blob([u32(body.size + 8), type, body]);
    }
    const ftyp = box('ftyp', 'isom', u32(512), 'isomiso2avc1mp41');
    const matrix = u32(65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30);
    const mvhd = box('mvhd', u32(0, 0, 0, timescale, duration, 65536), u16(256), zero(10), matrix, zero(24), u32(2));
    const tkhd = box('tkhd', u32(7, 0, 0, 1, 0, duration), zero(16), matrix, u32(width << 16, height << 16));
    const mdhd = box('mdhd', u32(0, 0, 0, timescale, duration), u16(0x55c4), u16(0));
    const hdlr = box('hdlr', zero(8), 'vide', zero(12), 'VideoHandler\0');
    const dinf = box('dinf', box('dref', u32(0, 1), box('url ', u32(1))));
    const avc1 = box('avc1', zero(6), u16(1), zero(16), u16(width), u16(height),
        u32(72 << 16, 72 << 16, 0), u16(1), zero(32), u16(24), u16(0xffff), box('avcC', config));
    const stbl = box('stbl',
        box('stsd', u32(0, 1), avc1),
        box('stts', u32(0, 1, count, ticks)),
        box('stss', u32(0, sync.length, ...sync)),
        box('stsc', u32(0, 1, 1, count, 1)),
        box('stsz', u32(0, 0, count, ...samples.map(sample => sample.length))),
        box('stco', u32(0, 1, ftyp.size + 8)));
    const minf = box('minf', box('vmhd', u32(1), zero(8)), dinf, stbl);
    const moov = box('moov', mvhd, box('trak', tkhd, box('mdia', mdhd, hdlr, minf)));
    return new Uint8Array(await new Blob([ftyp, box('mdat', ...samples), moov]).arrayBuffer());
}

module.exports = { makeVideo };
