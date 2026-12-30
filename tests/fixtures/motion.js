// Synthetic 320×180, 10 fps WebM. No files, network or real-time recording.
function createMotionWebM(seconds = 20) {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d', { alpha: false });
    const bytes = (...values) => Uint8Array.of(...values);
    const uint = n => {
        const parts = [];
        do { parts.unshift(n & 255); n >>>= 8; } while (n);
        return bytes(...parts);
    };
    // EBML element with a three-byte size field, sufficient for this fixture.
    function element(id, ...parts) {
        const body = new Blob(parts);
        const n = body.size;
        if (n >= 0x1fffff) throw new Error('Fixture exceeds EBML size field');
        return new Blob([uint(id), bytes(0x20 | (n >> 16), n >> 8, n), body]);
    }

    function frame(i) {
        ctx.fillStyle = '#101828';
        ctx.fillRect(0, 0, 320, 180);
        // Sample (12 + 12 * bit, 12) to recover the zero-based frame number.
        ctx.fillStyle = '#ffffff';
        for (let bit = 0; bit < 8; bit++) {
            if (i & (1 << bit)) ctx.fillRect(8 + 12 * bit, 8, 8, 8);
        }
        ctx.fillStyle = '#ffc141';
        ctx.fillRect(8 + Math.abs((i * 8) % 544 - 272), 32 + Math.abs((i * 4) % 208 - 104), 32, 32);
        ctx.fillStyle = '#24d6c4';
        ctx.fillRect(0, 174, Math.round((i + 1) * 320 / (seconds * 10)), 6);

        // An opaque, lossy WebP carries a stand-alone VP8 keyframe in its RIFF payload.
        const riff = atob(canvas.toDataURL('image/webp', 0.65).split(',')[1]);
        const data = Uint8Array.from(riff, c => c.charCodeAt(0));
        const view = new DataView(data.buffer);
        for (let p = 12; p + 8 <= data.length;) {
            const length = view.getUint32(p + 4, true);
            if (riff.slice(p, p + 4) === 'VP8 ') {
                const time = (i % 10) * 100;
                return element(0xa3, bytes(0x81, time >> 8, time, 0x80), data.subarray(p + 8, p + 8 + length));
            }
            p += 8 + length + (length & 1); // Skip optional metadata and RIFF padding.
        }
        throw new Error('Expected a VP8 WebP frame');
    }

    const header = element(0x1a45dfa3, element(0x4282, 'webm'), element(0x4287, bytes(4)), element(0x4285, bytes(2)));
    const duration = new DataView(new ArrayBuffer(8));
    duration.setFloat64(0, seconds * 1000);
    const info = element(0x1549a966, element(0x2ad7b1, uint(1000000)), element(0x4489, duration),
        element(0x4d80, 'fixture'), element(0x5741, 'fixture'));
    const tracks = element(0x1654ae6b, element(0xae, element(0xd7, bytes(1)), element(0x73c5, bytes(1)),
        element(0x83, bytes(1)), element(0x86, 'V_VP8'), element(0x23e383, uint(100000000)),
        element(0xe0, element(0xb0, uint(canvas.width)), element(0xba, uint(canvas.height)))));
    const clusters = Array.from({ length: seconds }, (_, s) => element(0x1f43b675, element(0xe7, uint(s * 1000)),
        ...Array.from({ length: 10 }, (_, i) => frame(s * 10 + i))));

    // One seek point per second. Fixed-width offsets keep the index size stable.
    function cues(offset) {
        return element(0x1c53bb6b, ...clusters.map((cluster, s) => {
            const position = bytes(offset >> 24, offset >> 16, offset >> 8, offset);
            offset += cluster.size;
            return element(0xbb, element(0xb3, uint(s * 1000)),
                element(0xb7, element(0xf7, bytes(1)), element(0xf1, position)));
        }));
    }
    const index = cues(info.size + tracks.size + cues(0).size);
    return new Blob([header, element(0x18538067, info, tracks, index, ...clusters)], { type: 'video/webm' });
}
