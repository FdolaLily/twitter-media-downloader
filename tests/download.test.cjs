const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const script = fs.readFileSync(require('node:path').join(__dirname, '..', 'script.js'), 'utf8');
const sandbox = {
    console, Blob, URL, AbortController, AbortSignal, setTimeout, clearTimeout,
    document: { documentElement: { lang: 'en' } }, location: { hostname: 'x.com' },
    fetch: async () => new Response(null, { headers: { 'content-length': '1024' } }),
    GM_download: () => {},
};
vm.createContext(sandbox);
vm.runInContext(script.replace('new TwitterMediaDownloaderApp().init();', '') + '\nthis.test = { MediaSize, GifPreferences, GifConverter, GifRunner, FrameGrabber, FrameDiff, GifWriter, Config, Utils, createGifCore, GifTrimRange, DownloadQueue, TwitterAPI, TwitterMediaDownloaderApp, UIManager, TmdGifenc };', sandbox);
const { MediaSize, GifPreferences, GifConverter, GifRunner, FrameGrabber, FrameDiff, GifWriter, Config, Utils, createGifCore, GifTrimRange, DownloadQueue, TwitterAPI, TwitterMediaDownloaderApp, UIManager, TmdGifenc } = sandbox.test;
let passed = 0;
async function check(name, run) { await run(); passed++; console.log('PASS', name); }
const media = (type, id) => ({ type, media_url_https: `https://pbs.twimg.com/media/${id}.jpg`, video_info: { variants: [
    { content_type: 'application/x-mpegURL', url: `https://video.twimg.com/${id}.m3u8` },
    { content_type: 'video/mp4', bitrate: 100, url: `https://video.twimg.com/${id}-low.mp4` },
    { content_type: 'video/mp4', bitrate: 500, url: `https://video.twimg.com/${id}-high.mp4` },
] } });
const tweet = (medias, id = '123', author = 'Tester') => ({
    rest_id: id,
    legacy: { created_at: '2026-09-17T00:00:00Z', extended_entities: medias && { media: medias } },
    core: { user_results: { result: { legacy: { name: author, screen_name: author.toLowerCase() } } } }
});
function plan(medias, options = {}, gifSettings) {
    return planTweet(tweet(medias), { options, gifSettings });
}
async function planTweet(post, { options, gifSettings, quoted, pattern = '{file-type}-{index}.{file-ext}' } = {}) {
    const tasks = [], statuses = [], history = [], notices = [], requests = [];
    TwitterAPI.fetchTweetJson = async id => {
        requests.push(id);
        if (requests.length === 1) return post;
        return id === quoted?.rest_id ? quoted : null;
    };
    const app = new TwitterMediaDownloaderApp();
    app.storage.filenamePattern = pattern;
    app.storage.addHistory = async item => history.push(item);
    if (gifSettings) app.storage.gifSettings = GifPreferences.normalize(gifSettings);
    app.ui = { setButtonStatus: (btn, status) => statuses.push(status), showNotice: text => notices.push(text), updateHistoryCount() {}, errorText: UIManager.prototype.errorText, t: UIManager.prototype.t, getLang: () => Config.language.en, lang: Config.language.en };
    app.queue = { add: task => tasks.push(task) };
    await app.handleDownloadClick({ classList: { contains: () => false }, dataset: {} }, post.rest_id, false, null, 'unknown', 'unknown', options);
    return { tasks, statuses, history, notices, requests, app };
}

// Walk GIF blocks independently of the encoder to verify frames and timing.
function assertGifAnimation(bytes, expectedFrames, expectedDuration) {
    let offset = 13;
    if (bytes[10] & 0x80) offset += 3 * (1 << ((bytes[10] & 7) + 1));
    let frames = 0, duration = 0, loop = null, trailer = false;
    const skipBlocks = () => {
        while (offset < bytes.length) {
            const size = bytes[offset++];
            if (!size) return;
            offset += size;
            assert.ok(offset <= bytes.length, 'GIF subblock fits in file');
        }
        assert.fail('Missing GIF subblock terminator');
    };
    while (offset < bytes.length) {
        const marker = bytes[offset++];
        if (marker === 0x3b) { trailer = true; break; }
        if (marker === 0x21) {
            const label = bytes[offset++];
            if (label === 0xf9) {
                assert.equal(bytes[offset++], 4);
                duration += bytes.readUInt16LE(offset + 1) * 10;
                offset += 4;
                assert.equal(bytes[offset++], 0);
            } else if (label === 0xff) {
                const length = bytes[offset++];
                const identifier = bytes.subarray(offset, offset + length).toString();
                offset += length;
                if (identifier === 'NETSCAPE2.0') loop = bytes.readUInt16LE(offset + 2);
                skipBlocks();
            } else { skipBlocks(); }
        } else if (marker === 0x2c) {
            frames++;
            const packed = bytes[offset + 8];
            offset += 9;
            if (packed & 0x80) offset += 3 * (1 << ((packed & 7) + 1));
            offset++; // LZW minimum code size
            skipBlocks();
        } else { assert.fail('Unexpected GIF block: ' + marker); }
    }
    assert.equal(trailer, true);
    assert.equal(offset, bytes.length);
    assert.ok(frames >= 1 && frames <= expectedFrames, 'encoded frames may merge but cannot exceed the source plan');
    assert.equal(duration, expectedDuration);
    assert.equal(loop, 0);
    return { frames, duration };
}

(async () => {
    await check('trim boundaries follow the configured duration and reject invalid preferences', async () => {
        for (const [raw, limit] of [['', 15], [NaN, 15], [0, 1], [26.8, 27], [999, 120]]) {
            const { maxSeconds } = GifPreferences.normalize({ maxSeconds: raw });
            assert.equal(maxSeconds, limit);
            const range = GifTrimRange.adjust({ start: 5, end: 6 }, 'end', 150, 180, maxSeconds);
            assert.equal(range.end, 5 + limit);
            assert.equal(range.limited, true);
            GifConverter.validateRange(range, 180, maxSeconds);
            assert.throws(() => GifConverter.validateRange({ start: 5, end: range.end + .01 }, 180, maxSeconds), e => e.code === 'TOO_LONG');
        }
    });
    await check('GIF defaults preserve source dimensions and disable dithering and tolerant differences', async () => {
        sandbox.GM_getValue = async (key, fallback) => fallback;
        const store = new TwitterMediaDownloaderApp().storage;
        await store.init();
        for (const settings of [GifPreferences.normalize(), store.gifSettings]) {
            assert.equal(settings.maxSide, 'original');
            assert.equal(settings.fps, 20);
            assert.equal(settings.sourceQuality, 'highest');
            assert.equal(settings.compression, 'off');
            assert.equal(settings.dither, false);
            assert.equal(settings.gifAlwaysShowSettings, false);
        }
    });
    await check('all 256 nearby colours survive palette mapping exactly without dithering', async () => {
        const core = createGifCore(TmdGifenc);
        const width = 16, height = 16;
        // Many distinct colours here share the same RGB565 cell.
        const rgba = new Uint8Array(width * height * 4);
        for (let i = 0; i < width * height; i++) {
            rgba.set([112 + (i % width), 96 + Math.floor(i / width), 128, 255], i * 4);
        }
        const config = core.buildPalette({ frames: [rgba.buffer], width, height, spread: 0 });
        core.configure(config);
        const { indices, local } = core.mapFrame({ width, height, rgba: rgba.buffer });
        const palette = local || config.palette;
        assert.equal(indices.length, width * height);
        for (let i = 0; i < indices.length; i++) {
            assert.deepEqual([...palette[indices[i]]], [...rgba.subarray(i * 4, i * 4 + 3)], 'pixel ' + i);
        }
    });
    await check('automatic dithering targets smooth gradients while explicit choices override detection', async () => {
        assert.equal(GifPreferences.normalize({ dither: 'auto' }).dither, 'auto');
        const core = createGifCore(TmdGifenc);
        const rgba = new Uint8Array(256 * 256 * 4).fill(255);
        const spreadFor = spread => core.buildPalette({ frames: [rgba.buffer], width: 256, height: 256, spread }).spread;
        assert.equal(spreadFor('auto'), 0, 'a solid color already fits the palette');
        assert.equal(spreadFor(GifConverter.ditherSpread), GifConverter.ditherSpread);
        for (let y = 0, i = 0; y < 256; y++) {
            for (let x = 0; x < 256; x++, i += 4) {
                rgba[i] = x;
                rgba[i + 1] = y;
                rgba[i + 2] = 128;
            }
        }
        assert.equal(spreadFor('auto'), 8, 'a smooth two-axis gradient exceeds the palette');
        assert.equal(spreadFor(0), 0);
    });
    await check('GIF preferences migrate old toggles and persist independently of earlier defaults', async () => {
        const values = new Map([['gif_dither', true], ['gif_tolerance', true]]);
        sandbox.GM_getValue = async (key, fallback) => values.has(key) ? values.get(key) : fallback;
        sandbox.GM_setValue = async (key, value) => values.set(key, value);
        const store = new TwitterMediaDownloaderApp().storage;
        await store.init();
        assert.equal(store.gifSettings.dither, true);
        assert.equal(store.gifSettings.compression, 'strong');
        assert.equal(store.gifSettings.downloadAll, false);
        const settings = { maxSeconds: 28, maxSide: 960, fps: 30, targetBytes: 5 * 1024 * 1024,
            sourceQuality: 'quality', compression: 'light', dither: 'auto', alwaysEdit: true, downloadAll: true,
            gifAlwaysShowSettings: true };
        await store.saveGifSettings(settings);
        const reloaded = new TwitterMediaDownloaderApp().storage;
        await reloaded.init();
        assert.deepEqual({ ...reloaded.gifSettings }, settings);
    });
    await check('timeline endpoints stop expansion at 15s and allow immediate inward movement', async () => {
        const range = { start: 10, end: 20 };
        const right = GifTrimRange.adjust(range, 'end', 29, 60, 15);
        assert.equal(right.start, 10); assert.equal(right.end, 25); assert.equal(right.limited, true);
        const left = GifTrimRange.adjust(range, 'start', 0, 60, 15);
        assert.equal(left.start, 5); assert.equal(left.end, 20); assert.equal(left.limited, true);
        assert.equal(GifTrimRange.adjust(range, 'end', 25, 60, 15).limited, false);
        const inward = GifTrimRange.adjust(right, 'end', 24.9, 60, 15);
        assert.equal(inward.end, 24.9); assert.equal(inward.limited, false);
        const inwardLeft = GifTrimRange.adjust(left, 'start', 5.1, 60, 15);
        assert.equal(inwardLeft.start, 5.1); assert.equal(inwardLeft.limited, false);
    });
    await check('the playhead follows the current trim after shrinking, reversing a drag, and extending', async () => {
        let range = { start: 5.25, end: 17.75 };
        let time = 16.375;
        const seek = value => GifTrimRange.clampPlayhead(range, value);
        const drag = (part, value) => {
            range = GifTrimRange.adjust(range, part, value, 45, 15);
            time = seek(time);
        };
        drag('end', 11.75);
        assert.equal(time, 11.75);
        drag('move', 20.125);
        assert.equal(time, 20.125);
        drag('move', 4);
        assert.equal(time, 10.5);
        drag('start', 1.125);
        drag('end', 14.875);
        assert.equal(time, 10.5, 'extending the selection keeps a valid preview position');
        assert.equal(seek(13 + 1 / 30), 13 + 1 / 30, 'newly exposed frames remain seekable without rounding');
        assert.equal(seek(range.end + 1 / 30), 14.875);
        assert.equal(seek(range.start - 1 / 30), 1.125);
        for (const missing of [NaN, Infinity, -Infinity]) assert.equal(seek(missing), 1.125);
    });
    await check('moving a 15s selection preserves length and stops at source boundaries', async () => {
        const range = { start: 0, end: 15 };
        for (const target of [-8, 1, 12.5, 45, 90]) {
            const result = GifTrimRange.adjust(range, 'move', target, 60, 15);
            assert.equal(result.end - result.start, 15);
            assert.ok(result.start >= 0 && result.end <= 60);
            assert.equal(result.limited, false);
        }
        assert.equal(GifTrimRange.adjust(range, 'move', 90, 60, 15).start, 45);
    });
    await check('timeline never crosses endpoints or permits empty, negative or overlong output', async () => {
        const range = { start: 10, end: 12 };
        for (const part of ['start', 'end', 'move']) {
            for (const value of [-100, 0, 10, 11.99, 12, 12.01, 23, 45, 99, NaN]) {
                const result = GifTrimRange.adjust(range, part, value, 45, 15);
                GifConverter.validateRange(result, 45, 15);
            }
        }
        assert.equal(GifTrimRange.adjust(range, 'start', 20, 45, 15).start, 11.99);
        assert.equal(GifTrimRange.adjust(range, 'end', 5, 45, 15).end, 10.01);
    });
    await check('direct download and GIF conversion use the quoted video when the clicked post has no media', async () => {
        const post = tweet(null, '2134877488446890280', 'Theo');
        const video = media('video', 'quoted');
        const quoted = tweet([video], '2134283701404192900');
        quoted.core.user_results.result = { core: { name: 'interjc', screen_name: 'interjc' } };
        post.legacy.quoted_status_id_str = quoted.rest_id;
        post.quoted_status_result = { result: { __typename: 'TweetWithVisibilityResults', tweet: quoted } };
        const p = await planTweet(post, { pattern: '{user-id}-{status-id}.{file-ext}' });
        assert.deepEqual(p.tasks.map(task => task.url), ['https://video.twimg.com/quoted-high.mp4']);
        assert.deepEqual(p.requests, [post.rest_id]);
        assert.equal(p.tasks[0].name, 'interjc-2134283701404192900.mp4');
        assert.equal(p.tasks[0].gif, false);
        await p.tasks[0].onload(1024);
        assert.equal(p.history[0].id, post.rest_id);
        assert.equal(p.history[0].thumb, video.media_url_https + ':small');
        post.quoted_status_result = { result: quoted };
        const gif = await planTweet(post, { options: { videoGif: true } });
        assert.equal(gif.tasks[0].name, 'gif-1.gif');
        assert.equal(gif.tasks[0].gif, true);
        const preview = { type: 'video', media_url_https: video.media_url_https };
        post.quoted_status_result = { result: tweet([preview], quoted.rest_id) };
        const full = await planTweet(post, { quoted });
        assert.deepEqual(full.requests, [post.rest_id, quoted.rest_id]);
        assert.equal(full.tasks[0].url, p.tasks[0].url);
    });
    await check('direct download prioritizes attached media and fetches a missing quote by ID only when needed', async () => {
        const post = tweet([media('photo', 'own')]);
        const quoted = tweet([media('photo', 'quoted')], '456');
        post.legacy.quoted_status_id_str = quoted.rest_id;
        post.quoted_status_result = { result: quoted };
        const own = await planTweet(post);
        assert.deepEqual(own.tasks.map(task => task.url), ['https://pbs.twimg.com/media/own.jpg:orig']);
        assert.deepEqual(own.requests, [post.rest_id]);
        delete post.legacy.extended_entities;
        delete post.quoted_status_result;
        const fallback = await planTweet(post, { quoted });
        assert.deepEqual(fallback.requests, [post.rest_id, quoted.rest_id]);
        assert.deepEqual(fallback.tasks.map(task => task.url), ['https://pbs.twimg.com/media/quoted.jpg:orig']);
        delete quoted.legacy.extended_entities;
        quoted.legacy.quoted_status_id_str = '789';
        const nested = await planTweet(post, { quoted });
        assert.deepEqual(nested.requests, [post.rest_id, quoted.rest_id]);
        assert.equal(nested.tasks.length, 0);
    });
    await check('an unavailable quote never downloads a reply parent or records success', async () => {
        const post = tweet(null);
        post.legacy.quoted_status_id_str = '456';
        post.legacy.in_reply_to_status_id_str = '789';
        post.quoted_status_result = { result: { __typename: 'TweetUnavailable' } };
        const p = await planTweet(post, { quoted: tweet([media('photo', 'other')], '789') });
        assert.equal(p.tasks.length, 0);
        assert.equal(p.history.length, 0);
        assert.equal(p.statuses.at(-1), 'failed');
        assert.deepEqual(p.requests, [post.rest_id]);
    });
    await check('explicit short-video action converts videos only, preserves original indexes and GIF history', async () => {
        const video = media('video', 'v'); video.video_info.duration_millis = 15000;
        const p = await plan([media('photo', 'p'), video], { videoGif: true });
        assert.equal(p.tasks.length, 1);
        assert.equal(p.tasks[0].name, 'gif-2.gif');
        assert.equal(p.tasks[0].gif, true);
        assert.equal(p.tasks[0].gifOptions.maxSeconds, 15);
        assert.equal(p.tasks[0].gifOptions.requireVideo, true);
        await p.tasks[0].onload(1048576);
        assert.equal(p.history[0].type, 'gif');
        assert.equal(p.history[0].size, '1.00 MB');
        assert.equal((await plan([video])).tasks[0].name, 'video-1.mp4');
    });
    await check('long videos reach the trim workflow; photo-only posts show a notice', async () => {
        const video = media('video', 'v'); video.video_info.duration_millis = 60000;
        const p = await plan([video], { videoGif: true });
        assert.equal(p.tasks.length, 1); assert.equal(p.statuses.at(-1), 'loading');
        assert.equal(typeof p.tasks[0].gifOptions.editRange, 'function');
        assert.equal(p.notices.length, 0);
        const photo = await plan([media('photo', 'p')], { videoGif: true });
        assert.equal(photo.tasks.length, 0); assert.match(photo.notices[0], /no video/i);
    });
    await check('missing API duration still requires decoding and enforcing the 15-second limit', async () => {
        const p = await plan([media('video', 'v')], { videoGif: true });
        assert.equal(p.tasks.length, 1); assert.equal(p.tasks[0].gifOptions.maxSeconds, 15);
        GifConverter.validateDuration(15, 15);
        assert.throws(() => GifConverter.validateDuration(15.001, 15), error => error.code === 'TOO_LONG');
        assert.throws(() => GifConverter.validateDuration(NaN, 15), error => error.code === 'INVALID_DURATION');
        await p.tasks[0].onerror(new Error('over limit'));
        assert.equal(p.history.length, 0); assert.equal(p.notices[0], 'over limit');
    });
    await check('single GIF selection keeps its original gallery number, thumbnail and actual size', async () => {
        const gallery = [media('photo', 'p'), media('animated_gif', 'a'), media('animated_gif', 'b')];
        const unclear = await plan(gallery);
        assert.equal(unclear.tasks.length, 0);
        assert.equal(unclear.notices.length, 1);
        const videos = await plan([media('video', 'a'), media('video', 'b')], { videoGif: true });
        assert.equal(videos.tasks.length, 0);
        assert.equal(videos.notices.length, 1);
        sandbox.location.pathname = '/tester/status/123/video/3';
        try {
            const p = await plan(gallery);
            assert.deepEqual(p.tasks.map(task => task.name), ['gif-3.gif']);
            await p.tasks[0].onload(524288);
            assert.equal(p.history[0].thumb, gallery[2].media_url_https + ':small');
            assert.equal(p.history[0].type, 'gif');
            assert.equal(p.history[0].size, '0.50 MB');
            sandbox.location.pathname = '/tester/status/999/photo/1';
            assert.equal((await plan(gallery)).tasks.length, 0);
            assert.deepEqual((await plan(gallery.slice(0, 2))).tasks.map(task => task.name), ['gif-2.gif']);
        } finally { delete sandbox.location.pathname; }
    });
    await check('opt-in mixed gallery: GIF extension, highest MP4 source, independent filenames and actual GIF size', async () => {
        const p = await plan([media('animated_gif', 'a'), media('photo', 'b'), media('video', 'c')], {}, { downloadAll: true });
        assert.deepEqual(Array.from(p.tasks, x => x.name), ['gif-1.gif', 'photo-2.jpg', 'video-3.mp4']);
        assert.equal(p.tasks[0].url, 'https://video.twimg.com/a-high.mp4');
        assert.equal(p.tasks[1].url, 'https://pbs.twimg.com/media/b.jpg:orig');
        assert.equal(p.tasks[2].gif, false);
        await p.tasks[1].onload(); await p.tasks[0].onload(1048576); await p.tasks[2].onload();
        assert.equal(p.statuses.at(-1), 'completed');
        assert.equal(p.history[0].size, '1.00 MB');
        assert.equal(p.history[0].type, 'Gallery');
    });
    await check('missing GIF source cannot turn into success when a sibling completes', async () => {
        const missing = media('animated_gif', 'a'); missing.video_info.variants = [];
        const p = await plan([missing, media('photo', 'b')], {}, { downloadAll: true });
        await p.tasks[0].onload();
        assert.equal(p.statuses.at(-1), 'failed'); assert.equal(p.history.length, 0);
    });
    await check('native GIF variant preferred', async () => {
        const gif = media('animated_gif', 'a');
        gif.video_info.variants.push({ content_type: 'image/gif', url: 'https://video.twimg.com/original.gif' });
        assert.equal((await plan([gif])).tasks[0].url, 'https://video.twimg.com/original.gif');
    });
    const enc = TmdGifenc.GIFEncoder();
    enc.writeFrame(new Uint8Array([0,1,1,0]), 2, 2, { palette: [[255,0,0], [0,0,255]], delay: 100, repeat: 0 });
    enc.finish();
    const originalGif = new Blob([enc.bytesView()], { type: 'image/gif' });
    await check('real GIF sources preserved byte for byte', async () => {
        sandbox.fetch = async () => new Response(originalGif);
        const result = await GifConverter.convert('mock-native-gif');
        assert.deepEqual(Buffer.from(await result.arrayBuffer()), Buffer.from(await originalGif.arrayBuffer()));
    });
    let removed = false;
    class FakeVideo extends EventTarget {
        constructor() { super(); this.style = {}; this._time = 0; this.duration = 1; this.videoWidth = 4; this.videoHeight = 2; }
        load() { if (this.src) queueMicrotask(() => this.dispatchEvent(new Event('loadeddata'))); }
        get currentTime() { return this._time; }
        set currentTime(value) { this._time = value; queueMicrotask(() => this.dispatchEvent(new Event('seeked'))); }
        pause() {} removeAttribute() { this.src = ''; } remove() { removed = true; }
    }
    const fakeVideo = new FakeVideo();
    const sampledTimes = [];
    const context = { drawImage() { sampledTimes.push(fakeVideo.currentTime); }, getImageData(x, y, width, height) {
        const rgba = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < rgba.length; i += 4) { rgba[i] = Math.round(fakeVideo.currentTime * 127) % 256; rgba[i+2] = 255-rgba[i]; rgba[i+3] = 255; }
        return { data: rgba };
    } };
    sandbox.document.body = { appendChild() {} };
    sandbox.document.createElement = tag => tag === 'video' ? fakeVideo : { getContext: () => context };
    await check('frame sampling produces an actual animated GIF, complete duration and cleanup', async () => {
        sandbox.fetch = async () => new Response(new Blob(['mock-mp4'], { type: 'video/mp4' }));
        const progress = [];
        const blob = await GifConverter.convert('mock-mp4', p => progress.push(p));
        const result = Buffer.from(await blob.arrayBuffer());
        assert.equal(result.subarray(0, 6).toString(), 'GIF89a');
        assert.equal(blob.type, 'image/gif'); assert.equal(removed, true);
        assert.equal(progress.at(-1), 'GIF 100%');
        assertGifAnimation(result, 15, 1000);
    });
    await check('overlong animations fail instead of silently truncating', async () => {
        fakeVideo.duration = 121;
        await assert.rejects(GifConverter.convert('too-long'), error => error.code === 'TOO_LONG');
        fakeVideo.duration = 1;
    });
    await check('decoded duration is authoritative; the video cap does not affect animated GIFs', async () => {
        fakeVideo.duration = 15.001;
        await assert.rejects(GifConverter.convert('short-video', undefined, { maxSeconds: 15, requireVideo: true }), error => error.code === 'TOO_LONG');
        fakeVideo.duration = 15;
        const blob = await GifConverter.convert('fifteen-second-video', undefined, { maxSeconds: 15, requireVideo: true, editRange: () => assert.fail('No editor at 15s') });
        assertGifAnimation(Buffer.from(await blob.arrayBuffer()), 225, 15000);
        fakeVideo.duration = 16;
        const animation = await GifConverter.convert('animated-gif');
        assertGifAnimation(Buffer.from(await animation.arrayBuffer()), 240, 16000);
        fakeVideo.duration = 1;
    });
    await check('short-video editing can be cancelled, then saved settings apply to that same clip', async () => {
        const settings = GifPreferences.normalize({ maxSeconds: 25, alwaysEdit: true, downloadAll: true, gifAlwaysShowSettings: true });
        const writes = [];
        sandbox.GM_setValue = async (key, value) => writes.push([key, value]);
        const { app, tasks } = await plan([media('video', 'v')], { videoGif: true }, settings);
        const options = tasks[0].gifOptions;
        const getImageData = context.getImageData;
        fakeVideo.duration = 22;
        try {
            app.ui.editGifRange = () => null;
            await assert.rejects(GifConverter.convert('cancel-edit', undefined, options), e => e.code === 'GIF_CANCELLED');
            assert.equal(writes.length, 0);
            assert.deepEqual({ ...app.storage.gifSettings }, { ...settings });

            const selected = { ...settings, maxSeconds: 18, fps: 30, compression: 'off' };
            app.ui.editGifRange = source => {
                assert.equal(source.maxSeconds, 25);
                assert.equal(source.settings.fps, 20);
                return { start: 2, end: 20, settings: { ...selected, downloadAll: false, gifAlwaysShowSettings: false } };
            };
            // Alternate black and white so every sampled frame must remain distinct.
            const frames = [0, 255].map(v => new Uint8ClampedArray(Array(8).fill([v, v, v, 255]).flat()));
            context.getImageData = () => ({ data: frames[Math.round(fakeVideo.currentTime * 30) % 2].slice() });
            sampledTimes.length = 0;
            const gif = await GifConverter.convert('edit', undefined, options);
            assert.equal(assertGifAnimation(Buffer.from(await gif.arrayBuffer()), 540, 18000).frames, 540);
            assert.ok(sampledTimes.every(time => time >= 2 && time < 20));
            assert.deepEqual({ ...app.storage.gifSettings }, selected);
            assert.ok(writes.some(([key]) => key === 'gif_settings'));
            await assert.rejects(GifConverter.convert('over-limit', undefined, {
                ...options, editRange: () => ({ start: 2, end: 20.01, settings: selected })
            }), e => e.code === 'TOO_LONG');
        } finally { fakeVideo.duration = 1; context.getImageData = getImageData; }
    });
    await check('trim uses selected source offset, output duration, and the already fetched source', async () => {
        fakeVideo.duration = 45;
        sampledTimes.length = 0;
        let previewUrl, fetches = 0;
        sandbox.fetch = async () => { fetches++; return new Response(new Blob(['mock-mp4'])); };
        const blob = await GifConverter.convert('long-video', undefined, {
            maxSeconds: 15, requireVideo: true,
            editRange: async source => {
                assert.equal(source.duration, 45); assert.equal(source.maxSeconds, 15);
                previewUrl = source.url;
                assert.equal(await (await fetch(previewUrl)).text(), 'mock-mp4');
                return { start: 22, end: 24.5 };
            }
        });
        assert.equal(fetches, 1);
        assert.equal(sampledTimes[0], 22);
        assert.ok(sampledTimes.every(time => time >= 22 && time < 24.5));
        assertGifAnimation(Buffer.from(await blob.arrayBuffer()), 38, 2500);
        await assert.rejects(fetch(previewUrl));
        fakeVideo.duration = 1;
    });
    await check('invalid, reversed, out-of-source and over-limit ranges cannot encode', async () => {
        fakeVideo.duration = 30;
        for (const range of [{ start: NaN, end: 2 }, { start: 0, end: 0 }, { start: 5, end: 4 }, { start: -1, end: 2 }, { start: 20, end: 31 }, { start: 0, end: 15.01 }]) {
            await assert.rejects(GifConverter.convert('bad-range', undefined, { maxSeconds: 15, editRange: () => range }), error => ['INVALID_RANGE', 'TOO_LONG'].includes(error.code));
        }
        GifConverter.validateRange({ start: 0.01, end: 15.01 }, 30, 15);
        fakeVideo.duration = 1;
    });
    await check('cancelling releases preview source, queue and post state without history', async () => {
        fakeVideo.duration = 30;
        let previewUrl;
        await assert.rejects(GifConverter.convert('cancel', undefined, { maxSeconds: 15, editRange: source => { previewUrl = source.url; return null; } }), error => error.code === 'GIF_CANCELLED');
        await assert.rejects(fetch(previewUrl));
        fakeVideo.duration = 1;
        assert.equal((await GifConverter.convert('after-cancel')).type, 'image/gif');
        const p = await plan([media('video', 'a'), media('video', 'b')], { videoGif: true }, { downloadAll: true });
        p.tasks[0].oncancel();
        await p.tasks[1].onload(100);
        assert.equal(p.statuses.at(-1), 'download'); assert.equal(p.history.length, 0);
        assert.equal(p.notices.length, 0);
        const single = await plan([media('video', 'c')], { videoGif: true });
        single.tasks[0].oncancel();
        assert.equal(single.statuses.at(-1), 'download');
    });
    await check('GIF size choice produces the selected frame rate and complete duration', async () => {
        const savedThreshold = MediaSize.threshold;
        MediaSize.threshold = 1;
        try {
            let dialogs = 0;
            const blob = await GifConverter.convert('size-choice', undefined, { chooseSize: ({ kind, choices }) => {
                dialogs++;
                assert.equal(kind, 'GIF'); assert.equal(choices.length, 3);
                assert.equal(choices[0].id, 'large'); assert.ok(choices.every(choice => Number.isFinite(choice.bytes) && choice.bytes > 0));
                assert.equal(choices[2].fps, 10);
                assert.equal(choices[0].estimated, true);
                return 'small';
            } });
            assert.equal(dialogs, 1);
            assertGifAnimation(Buffer.from(await blob.arrayBuffer()), 10, 1000);
            const source = { videoWidth: 1920, videoHeight: 1080 };
            const [original] = GifConverter.profiles(source);
            assert.deepEqual([original.width, original.height, original.fps], [1920, 1080, 15]);
            const dimensions = GifConverter.profiles(source, { maxSide: 640 });
            assert.deepEqual(Array.from(dimensions, p => [p.width, p.height, p.fps]), [[640,360,15],[480,270,12],[320,180,10]]);
            const [portrait] = GifConverter.profiles({ videoWidth: 1080, videoHeight: 1920 }, { maxSide: 960, fps: 30 });
            assert.deepEqual([portrait.width, portrait.height, portrait.fps], [540, 960, 30]);
            const [small] = GifConverter.profiles({ videoWidth: 320, videoHeight: 180 }, { maxSide: 960, fps: 25 });
            assert.deepEqual([small.width, small.height, small.fps], [320, 180, 25]);
        } finally { MediaSize.threshold = savedThreshold; }
    });
    await check('target size uses actual GIF bytes, retains duration, and rejects impossible budgets', async () => {
        const options = { requireVideo: true, fps: 30, compression: 'off' };
        const source = { videoWidth: 1280, videoHeight: 720 };
        const [large] = GifConverter.profiles(source, options);
        const reduced = GifConverter.smallerProfile(source, large, 0.5);
        assert.ok(reduced.width < large.width);
        assert.equal(reduced.fps, 30, 'reduce spatial resolution before frame rate');
        const original = await GifConverter.convert('budget', undefined, options);
        const targetBytes = original.size - 1;
        const smaller = await GifConverter.convert('budget', undefined, { ...options, targetBytes });
        assert.ok(smaller.size <= targetBytes);
        assertGifAnimation(Buffer.from(await smaller.arrayBuffer()), 30, 1000);
        await assert.rejects(GifConverter.convert('budget', undefined, {
            ...options, alwaysEdit: true, editRange: () => ({ start: 0, end: 1, settings: { targetBytes: 2 } })
        }), e => e.code === 'GIF_TARGET_TOO_SMALL');
    });
    await check('small GIFs skip the picker; cancelling a large estimate releases resources', async () => {
        await GifConverter.convert('small-gif', undefined, { chooseSize: () => assert.fail('No dialog under 10 MiB') });
        const savedThreshold = MediaSize.threshold;
        MediaSize.threshold = 1;
        removed = false;
        try {
            await assert.rejects(GifConverter.convert('cancel-size', undefined, { chooseSize: () => null }), error => error.code === 'GIF_CANCELLED');
            assert.equal(removed, true);
        } finally { MediaSize.threshold = savedThreshold; }
    });
    await check('identical frames merge while preserving the full animation duration', async () => {
        const getImageData = context.getImageData;
        context.getImageData = () => ({ data: new Uint8ClampedArray(Array.from({length: 8}, () => [255, 0, 0, 255]).flat()) });
        try {
            const blob = await GifConverter.convert('static-video');
            const metadata = assertGifAnimation(Buffer.from(await blob.arrayBuffer()), 1, 1000);
            assert.equal(metadata.frames, 1);
        } finally { context.getImageData = getImageData; }
    });
    await check('frame differencing crops changes and tolerance compares the displayed colour', async () => {
        const colors = GifWriter.pack([[0,0,0], [5,5,5], [10,10,10], [15,15,15], [255,0,0]]);
        const diff = new FrameDiff(3, 2, 0);
        const first = diff.apply(new Uint8Array(6), colors, 5);
        assert.equal(first.transparent, false); assert.equal(first.width, 3);
        const changed = diff.apply(new Uint8Array([0,0,0,0,4,0]), colors, 5);
        assert.deepEqual([changed.x, changed.y, changed.width, changed.height], [1,1,1,1]);
        assert.equal(changed.pixels[0], 4); assert.equal(changed.transparent, true);
        assert.equal(diff.apply(new Uint8Array([0,0,0,0,4,0]), colors, 5).empty, true);
        const tolerant = new FrameDiff(1, 1, 12);
        tolerant.apply(new Uint8Array([0]), colors, 5);
        assert.equal(tolerant.apply(new Uint8Array([1]), colors, 5).empty, true);
        assert.equal(tolerant.apply(new Uint8Array([2]), colors, 5).empty, true);
        assert.equal(tolerant.apply(new Uint8Array([3]), colors, 5).empty, false);
    });
    await check('adaptive compression suppresses flat noise while retaining subtle changes near an edge', async () => {
        const colors = GifWriter.pack([[0,0,0], [5,5,5], [255,255,255]]);
        const adaptive = new FrameDiff(11, 1, 10, true);
        const row = color => Uint8Array.from([...Array(10).fill(color), 2]);
        adaptive.apply(row(0), colors, 3);
        const changed = adaptive.apply(row(1), colors, 3);
        assert.deepEqual([changed.x, changed.width], [8, 2]);
        assert.deepEqual(Array.from(changed.pixels), [1, 1]);
    });
    await check('frame plans preserve selected offsets and centisecond timing', async () => {
        const {times, delays} = GifConverter.plan({start: 12, end: 14.5}, 2.5, 15);
        assert.equal(times.length, 38); assert.equal(times[0], 12);
        assert.ok(times.every(time => time >= 12 && time < 14.5));
        assert.equal(delays.reduce((sum, delay) => sum + delay, 0), 250);
        assert.ok(delays.every(delay => delay >= 2));
    });
    async function captureFrames(times, sourceFps, presented, lastFrame) {
        const video = Object.assign(new EventTarget(), {
            currentTime: times[0],
            requestVideoFrameCallback(callback) { this.callback = callback; return 1; },
            pause() { this.paused = true; },
            async play() {
                this.paused = false;
                queueMicrotask(() => {
                    for (const frame of presented) {
                        if (this.paused) return;
                        this.currentTime = frame / sourceFps;
                        this.callback(0, { mediaTime: this.currentTime });
                    }
                    this.currentTime = lastFrame / sourceFps;
                    this.dispatchEvent(new Event('ended'));
                });
            },
        });
        const grabber = new FrameGrabber(video, {});
        const frames = [], seeks = [];
        // A source frame is visible from its own timestamp until the following one.
        grabber.draw = () => Uint8Array.of(Math.floor(video.currentTime * sourceFps + 1e-6));
        grabber.seek = async time => { seeks.push(time); video.currentTime = time; return grabber.draw(); };
        for await (const { rgba } of grabber.frames(times)) frames.push(rgba[0]);
        return { frames, seeks };
    }
    await check('interrupted playback seeks the missing tail instead of repeating the last frame', async () => {
        const { times } = GifConverter.plan({ start: 0 }, 1, 15);
        const { frames, seeks } = await captureFrames(times, 30, [2], 29);
        assert.deepEqual(frames, Array.from({ length: 15 }, (_, i) => i * 2));
        assert.ok(seeks.includes(times.at(-1)));
    });
    await check('off-grid 10 fps trims sample the visible frame without skipping ahead', async () => {
        for (const start of [1.05, 1.09]) {
            const { times } = GifConverter.plan({ start }, 0.5, 10);
            const { frames } = await captureFrames(times, 10, [11, 12, 13, 14, 15], 15);
            assert.deepEqual(frames, [10, 11, 12, 13, 14], `clip starting at ${start}s`);
        }
    });
    await check('HTTP failure propagates and subsequent conversion still works', async () => {
        sandbox.fetch = async () => new Response('', { status: 403 });
        await assert.rejects(GifConverter.convert('bad'), /403/);
        sandbox.fetch = async () => new Response(originalGif);
        assert.equal((await GifConverter.convert('good')).type, 'image/gif');
    });
    await check('worker pipeline preserves exact GIF bytes and frame order with bounded parallelism', async () => {
        sandbox.fetch = async () => new Response(new Blob(['mock-mp4']));
        const baseline = Buffer.from(await (await GifConverter.convert('serial')).arrayBuffer());
        const workers = [];
        let active = 0, peak = 0, sequence = 0;
        sandbox.navigator = { hardwareConcurrency: 8 };
        sandbox.Worker = class {
            constructor() { workers.push(this); queueMicrotask(() => this.onmessage?.({data:{ready:true}})); }
            core = createGifCore(TmdGifenc);
            postMessage({op, args}) {
                active++; peak = Math.max(peak, active);
                const result = this.core[op](args);
                setTimeout(() => { active--; if (!this.terminated) this.onmessage({data:{result}}); }, sequence++ % 2 ? 1 : 12);
            }
            terminate() { this.terminated = true; }
        };
        try {
            const result = Buffer.from(await (await GifConverter.convert('parallel')).arrayBuffer());
            assert.deepEqual(result, baseline);
            assert.ok(peak > 1 && peak <= 4); assert.equal(workers.length, 4);
            assert.ok(workers.every(worker => worker.terminated));
        } finally { delete sandbox.Worker; }
    });
    await check('blocked or failed workers fall back to serial encoding without corrupting output', async () => {
        const baseline = Buffer.from(await (await GifConverter.convert('serial')).arrayBuffer());
        sandbox.Worker = class { constructor() { throw new Error('CSP blocked'); } };
        try {
            assert.deepEqual(Buffer.from(await (await GifConverter.convert('blocked')).arrayBuffer()), baseline);
            sandbox.Worker = class {
                constructor() { queueMicrotask(() => this.onmessage?.({data:{ready:true}})); }
                postMessage() { queueMicrotask(() => this.onerror({message:'worker failed',preventDefault(){}})); }
                terminate() {}
            };
            assert.deepEqual(Buffer.from(await (await GifConverter.convert('failed')).arrayBuffer()), baseline);
        } finally { delete sandbox.Worker; }
    });
    const savedConvert = GifConverter.convert;
    let onSave = () => {};
    const anchors = new Set(), cleanupJobs = [];
    const createElement = sandbox.document.createElement;
    sandbox.document.documentElement.appendChild = link => anchors.add(link);
    sandbox.document.createElement = tag => tag === 'a' ? {
        style: {},
        click() { assert.ok(anchors.has(this)); onSave({ url: this.href, name: this.download }); },
        remove() { anchors.delete(this); }
    } : createElement(tag);
    sandbox.setTimeout = (callback, ms, ...args) => ms === 60000
        ? cleanupJobs.push(callback) : setTimeout(callback, ms, ...args);
    sandbox.GM_download = () => assert.fail('Downloads must use Blob URLs');
    await check('always showing settings lets small animations and short videos export a lower resolution', async () => {
        const { videoWidth, videoHeight, duration } = fakeVideo;
        const previousFetch = sandbox.fetch;
        Object.assign(fakeVideo, { videoWidth: 320, videoHeight: 180, duration: 0.2 });
        sandbox.fetch = async () => new Response(new Blob(['mock-mp4'], { type: 'video/mp4' }));
        try {
            for (const type of ['animated_gif', 'video']) {
                const videoGif = type === 'video';
                const { app, tasks } = await plan([media(type, 'clip')], { videoGif }, {
                    gifAlwaysShowSettings: true, targetBytes: 5 * 1024 * 1024
                });
                const prompts = [], saves = [];
                onSave = task => saves.push(task.url);
                app.ui.chooseMediaSize = ({ kind, choices }) => {
                    prompts.push(kind);
                    assert.ok(choices[0].bytes < MediaSize.threshold);
                    assert.equal(choices[0].fps, videoGif ? 20 : 15);
                    assert.deepEqual(Array.from(choices, p => [p.width, p.height]), [[320, 180], [240, 135], [160, 90]]);
                    return choices[2].id;
                };
                await new DownloadQueue().start(tasks[0]);
                assert.deepEqual(prompts, ['GIF']);
                assert.equal(saves.length, 1);
                const bytes = Buffer.from(await (await fetch(saves[0])).arrayBuffer());
                assert.deepEqual([bytes.readUInt16LE(6), bytes.readUInt16LE(8)], [160, 90]);
                assertGifAnimation(bytes, videoGif ? 4 : 3, 200);
            }
        } finally {
            Object.assign(fakeVideo, { videoWidth, videoHeight, duration });
            sandbox.fetch = previousFetch;
        }
    });
    await check('small native GIFs preserve original bytes with or without the picker, and cancellation saves nothing', async () => {
        const source = media('animated_gif', 'native');
        source.video_info.variants.push({ content_type: 'image/gif', url: 'https://video.twimg.com/native.gif' });
        const previousFetch = sandbox.fetch;
        sandbox.fetch = async () => new Response(originalGif);
        try {
            for (const [enabled, selection] of [[false, 'original'], [true, 'original'], [true, null]]) {
                const { app, tasks, history, statuses } = await plan([source], {}, { gifAlwaysShowSettings: enabled });
                const prompts = [], saves = [];
                onSave = task => saves.push(task.url);
                app.ui.chooseMediaSize = ({ kind, choices }) => {
                    prompts.push(kind);
                    assert.equal(choices[0].id, 'original');
                    assert.equal(choices[0].bytes, originalGif.size);
                    return selection;
                };
                await new DownloadQueue().start(tasks[0]);
                assert.deepEqual(prompts, enabled ? ['GIF'] : []);
                if (selection === null) {
                    assert.equal(statuses.at(-1), 'download');
                    assert.equal(history.length, 0);
                    assert.equal(saves.length, 0);
                } else {
                    assert.equal(saves.length, 1);
                    const saved = Buffer.from(await (await fetch(saves[0])).arrayBuffer());
                    assert.deepEqual(saved, Buffer.from(await originalGif.arrayBuffer()));
                }
            }
        } finally { sandbox.fetch = previousFetch; }
    });
    await check('confirmed edits skip estimated and actual size prompts through download; direct conversions still ask', async () => {
        const threshold = MediaSize.threshold, getImageData = context.getImageData;
        const colors = [0, 255].map(v => new Uint8ClampedArray(Array(8).fill([v, v, v, 255]).flat()));
        fakeVideo.duration = 4;
        // The eight sampled pairs are static, while most intervening frames change.
        context.getImageData = () => {
            const frame = Math.round(fakeVideo.currentTime * 30);
            return { data: colors[(frame % 17 === 1 ? frame - 1 : frame) % 2].slice() };
        };
        try {
            for (const limit of [1, 2048]) {
                MediaSize.threshold = limit;
                const prompts = [], saves = [];
                const chooseSize = ({ choices }) => { prompts.push(choices[0].estimated); return choices[0].id; };
                const direct = await GifConverter.convert('direct', undefined, {
                    requireVideo: true, fps: 30, chooseSize, editRange: () => assert.fail('short clip should not open an editor')
                });
                assert.deepEqual(prompts, [limit === 1], 'direct conversion asks once, at estimate or after rendering');
                assert.ok(direct.size > limit);

                onSave = task => saves.push(task.url);
                await new DownloadQueue(chooseSize).start({
                    gif: true, url: 'edited', name: 'edited.gif',
                    gifOptions: { requireVideo: true, alwaysEdit: true, gifAlwaysShowSettings: true, fps: 10, chooseSize,
                        editRange: () => ({ start: 0, end: 4, settings: { fps: 30 } }) },
                    onload() {}, onerror: error => assert.fail(error.message)
                });
                assert.equal(prompts.length, 1, 'neither the encoder nor the final download gate asks again');
                assert.equal(saves.length, 1);
                const saved = Buffer.from(await (await fetch(saves[0])).arrayBuffer());
                assert.deepEqual(saved, Buffer.from(await direct.arrayBuffer()), 'editor-selected 30 fps output is saved intact');
            }
        } finally {
            context.getImageData = getImageData;
            fakeVideo.duration = 1;
            MediaSize.threshold = threshold;
        }
    });
    await check('download retries encode once and report success only once', async () => {
        let conversions = 0, attempts = 0, success = 0, failed = 0, downloadUrl;
        GifConverter.convert = async (url, progress, options) => { conversions++; assert.equal(options.maxSeconds, 15); return originalGif; };
        onSave = o => { downloadUrl = o.url; attempts++; if (attempts < 3) throw new Error('temporary'); };
        await new DownloadQueue().start({ gif: true, gifOptions: { maxSeconds: 15 }, url: 'source.mp4', name: 'output.gif', onload: n => { success++; assert.equal(n, originalGif.size); }, onerror: () => failed++ });
        assert.equal(conversions, 1); assert.equal(attempts, 3); assert.equal(success, 1); assert.equal(failed, 0);
        assert.deepEqual(Buffer.from(await (await fetch(downloadUrl)).arrayBuffer()), Buffer.from(await originalGif.arrayBuffer()));
        assert.equal(anchors.size, 0);
        cleanupJobs.splice(0).forEach(cleanup => cleanup());
        await assert.rejects(fetch(downloadUrl)); // Released after allowing the browser to consume it.
    });
    await check('conversion failure never falls back to an MP4 download', async () => {
        let downloads = 0, failures = 0, conversions = 0;
        GifConverter.convert = async () => { conversions++; throw new Error('decode failure'); };
        onSave = () => downloads++;
        await new DownloadQueue().start({ gif: true, gifFallbacks: ['smaller.mp4'], url: 'source.mp4', name: 'output.gif', onload: () => assert.fail(), onerror: () => failures++ });
        assert.equal(downloads, 0); assert.equal(failures, 1); assert.equal(conversions, 1);
    });
    await check('ordinary source fetch preserves URL; synchronous errors release the queue', async () => {
        let attempts = 0, failures = 0;
        sandbox.GM_xmlhttpRequest = o => { assert.equal(o.url, 'plain.mp4'); attempts++; throw new Error('disabled'); };
        const q = new DownloadQueue();
        await q.start({ url: 'plain.mp4', name: 'plain.mp4', onerror: () => failures++ });
        assert.equal(attempts, 3); assert.equal(failures, 1);
    });
    await check('HTTP errors, invalid blobs, timeout and abort fail once after three attempts', async () => {
        for (const respond of [
            o => o.onload({ status: 403, response: new Blob(['denied']) }),
            o => o.onload({ status: 200, response: 'not a blob' }),
            o => o.ontimeout(new Error('timeout')),
            o => o.onabort(new Error('aborted'))
        ]) {
            let requests = 0, failures = 0, saves = 0, successes = 0;
            sandbox.GM_xmlhttpRequest = o => { requests++; queueMicrotask(() => respond(o)); };
            onSave = () => saves++;
            await new DownloadQueue().start({ url: 'broken.jpg', name: 'broken.jpg', onerror: () => failures++, onload: () => successes++ });
            assert.equal(requests, 3); assert.equal(failures, 1); assert.equal(saves, 0); assert.equal(successes, 0);
        }
    });
    await check('a transient fetch failure recovers with original bytes and actual history size', async () => {
        let requests = 0, successes = 0, failures = 0, saved;
        const original = new Blob(['original photo bytes'], { type: 'image/jpeg' });
        sandbox.GM_xmlhttpRequest = o => {
            assert.equal(o.method, 'GET'); assert.equal(o.responseType, 'blob');
            assert.equal(o.url, 'photo.jpg');
            if (++requests === 1) queueMicrotask(() => o.onerror(new Error('network')));
            else queueMicrotask(() => o.onload({ status: 200, response: original }));
        };
        onSave = task => { saved = task; };
        await new DownloadQueue().start({ url: 'photo.jpg', name: 'original.jpg',
            onerror: () => failures++, onload: (bytes, estimated) => {
                successes++; assert.equal(bytes, original.size); assert.equal(estimated, false);
            }
        });
        assert.equal(requests, 2); assert.equal(successes, 1); assert.equal(failures, 0);
        assert.equal(saved.name, 'original.jpg'); assert.match(saved.url, /^blob:/);
        assert.equal(await (await fetch(saved.url)).text(), await original.text());
    });
    await check('failed browser saves remove anchors and release the prepared Blob immediately', async () => {
        let requests = 0, failures = 0, saves = 0, savedUrl;
        sandbox.GM_xmlhttpRequest = o => { requests++; o.onload({ status: 200, response: new Blob(['mp4']) }); };
        onSave = task => { savedUrl = task.url; saves++; throw new Error('save blocked'); };
        await new DownloadQueue().start({ url: 'video.mp4', name: 'video.mp4', onerror: () => failures++ });
        assert.equal(requests, 1); assert.equal(failures, 1); assert.equal(saves, 3); assert.equal(anchors.size, 0);
        await assert.rejects(fetch(savedUrl));
    });
    await check('cancelled encoding invokes cancellation once and never downloads', async () => {
        let cancelled = 0;
        GifConverter.convert = async () => { throw Object.assign(new Error('cancelled'), { code: 'GIF_CANCELLED' }); };
        onSave = () => assert.fail('Must not download after cancellation');
        await new DownloadQueue().start({ gif: true, oncancel: () => cancelled++, onerror: () => assert.fail('Cancellation is not an error'), onload: () => assert.fail() });
        assert.equal(cancelled, 1);
    });
    GifConverter.convert = savedConvert;
    await check('final download gate catches an oversized GIF even if converter skipped its picker', async () => {
        let downloaded = 0, decisions = 0;
        const actual = new Blob([new Uint8Array(MediaSize.threshold + 1234)], {type:'image/gif'});
        GifConverter.convert = async () => actual;
        onSave = () => { assert.equal(decisions, 1); downloaded++; };
        try {
            await new DownloadQueue(({choices}) => {
                decisions++;
                assert.equal(choices[0].bytes, actual.size); assert.equal(choices[0].estimated, false);
                return choices[0].id;
            }).start({gif:true,url:'source',name:'actual.gif',onload: bytes=>assert.equal(bytes, actual.size),onerror:error=>assert.fail(error.message)});
            assert.equal(downloaded, 1); assert.equal(decisions, 1);
        } finally { GifConverter.convert = savedConvert; }
    });
    await check('large unapproved GIF cannot download when its final picker is missing or cancelled', async () => {
        let failures = 0, cancelled = 0;
        GifConverter.convert = async () => new Blob([new Uint8Array(MediaSize.threshold + 1)], {type:'image/gif'});
        onSave = () => assert.fail('Unapproved file must not download');
        try {
            await new DownloadQueue().start({gif:true,onload:()=>assert.fail(),onerror:error=>{ failures++; assert.equal(error.code, 'SIZE_PICKER_UNAVAILABLE'); }});
            await new DownloadQueue(()=>null).start({gif:true,onload:()=>assert.fail(),onerror:()=>assert.fail(),oncancel:()=>cancelled++});
            assert.equal(failures, 1); assert.equal(cancelled, 1);
        } finally { GifConverter.convert = savedConvert; }
    });
    await check('an already reviewed result skips duplicate dialogs; fallback resizing preserves trim', async () => {
        const approved = new Blob([new Uint8Array(MediaSize.threshold + 2)], {type:'image/gif'});
        MediaSize.approvedGifs.add(approved);
        GifConverter.convert = async () => approved;
        onSave = () => {};
        try {
            await new DownloadQueue(()=>assert.fail('Duplicate picker')).start({gif:true,onload(){},onerror:error=>assert.fail(error.message)});
            const unapproved = new Blob([new Uint8Array(MediaSize.threshold + 3)], {type:'image/gif'});
            const profiles = GifConverter.profiles({videoWidth:640,videoHeight:360});
            GifConverter.outputs.set(unapproved, {range:{start:5,end:7.5},profiles});
            let conversions = 0;
            GifConverter.convert = async (url, progress, options) => {
                if (++conversions === 1) return unapproved;
                assert.equal(options.profileId, 'small'); assert.equal(options.sizeApproved, true);
                assert.equal(options.range.start, 5); assert.equal(options.range.end, 7.5);
                return originalGif;
            };
            await new DownloadQueue(()=> 'small').start({gif:true,url:'source.mp4',onload:bytes=>assert.equal(bytes,originalGif.size),onerror:error=>assert.fail(error.message)});
            assert.equal(conversions, 2);
        } finally { GifConverter.convert = savedConvert; }
    });
    await check('GIFs default to the highest bitrate and can retry oversized sources without changing MP4 downloads', async () => {
        const variants = [
            {url:'https://video.twimg.com/1080x1920/large.mp4',bitrate:8000},
            {url:'https://video.twimg.com/720x1280/quality.mp4',bitrate:4000},
            {url:'https://video.twimg.com/360x640/fit-low.mp4',bitrate:1000},
            {url:'https://video.twimg.com/360x640/fit-high.mp4',bitrate:2000},
            {url:'https://video.twimg.com/180x320/small.mp4',bitrate:500}
        ];
        assert.match(MediaSize.gifVariant(variants, 640).url, /fit-high/);
        assert.match(MediaSize.gifVariant(variants, 960).url, /quality/);
        assert.equal(MediaSize.gifVariant([{url:'unknown.mp4',bitrate:3}],640).url,'unknown.mp4');
        const video = media('video', 'v');
        video.video_info.variants = variants.map(v => ({ ...v, content_type: 'video/mp4' }));
        for (const [sourceQuality, expected] of [['economy', /fit-high/], ['quality', /quality/], ['highest', /large/]]) {
            const { tasks } = await plan([video], { videoGif: true }, { sourceQuality, maxSide: 640 });
            assert.match(tasks[0].url, expected);
        }
        const planned = await plan([video], { videoGif: true });
        const attempts = [];
        let saved = 0;
        onSave = () => saved++;
        GifConverter.convert = async url => {
            attempts.push(url.split('/').pop());
            if (attempts.length === 1) throw Utils.fail('SOURCE_TOO_LARGE');
            return originalGif;
        };
        try {
            await new DownloadQueue().start(planned.tasks[0]);
            assert.deepEqual(attempts, ['large.mp4', 'quality.mp4']);
            assert.equal(saved, 1);
        } finally { GifConverter.convert = savedConvert; }
        const animated = { ...video, type: 'animated_gif' };
        const { tasks } = await plan([video, animated], {}, { sourceQuality: 'highest', maxSeconds: 1, targetBytes: 5242880, downloadAll: true });
        assert.match(tasks[0].url, /large/);
        assert.equal(tasks[0].gif, false);
        assert.match(tasks[1].url, /large/);
        assert.match(tasks[1].gifFallbacks[0], /quality/);
        assert.equal(tasks[1].gifOptions.maxSeconds, undefined);
        assert.ok(!tasks[1].gifOptions.targetBytes);
    });
    await check('MP4 choices deduplicate URLs, keep up to three sizes and use exact HEAD lengths', async () => {
        const variants = [1,2,3,4,5].map(n => ({ content_type: 'video/mp4', bitrate: n * 1000000, url: `v${n}.mp4` }));
        variants.push(variants[0], { content_type: 'application/x-mpegURL', url: 'ignored.m3u8' });
        const probed = [];
        sandbox.fetch = async (url, options) => {
            assert.equal(options.method, 'HEAD'); probed.push(url);
            return new Response(null, { headers: { 'content-length': String(Number(url[1]) * 10485760) } });
        };
        const choices = await MediaSize.videoChoices(variants, 60);
        assert.equal(probed.length, 3);
        assert.deepEqual(Array.from(choices, c => c.url), ['v5.mp4', 'v3.mp4', 'v1.mp4']);
        assert.equal(choices[0].bytes, 52428800); assert.equal(choices[0].estimated, false);
    });
    await check('MP4 size estimation falls back to bitrate and handles missing metadata honestly', async () => {
        sandbox.fetch = async () => { throw new Error('HEAD blocked'); };
        const variants = [{ content_type: 'video/mp4', bitrate: 8000000, url: 'video.mp4' }];
        const [choice] = await MediaSize.videoChoices(variants, 20);
        assert.equal(choice.bytes, 21000000); assert.equal(choice.estimated, true);
        assert.match(MediaSize.format(choice.bytes), /≈/);
        const [unknown] = await MediaSize.videoChoices(variants, NaN);
        assert.equal(unknown.bytes, null);
        assert.equal(MediaSize.format(unknown.bytes), '—');
    });
    await check('selected MP4 URL, filename and size are retained across download retries', async () => {
        let dialogs = 0, attempts = 0, successes = 0, fetches = 0, savedUrl;
        sandbox.fetch = async url => new Response(null, { headers: { 'content-length': url === 'large.mp4' ? '20971520' : '5242880' } });
        sandbox.GM_xmlhttpRequest = task => {
            fetches++;
            assert.equal(task.url, 'small.mp4');
            task.onload({ status: 200, response: new Blob([new Uint8Array(5242880)]) });
        };
        onSave = task => {
            assert.match(task.url, /^blob:/); assert.equal(task.name, 'chosen-small.mp4');
            if (savedUrl) assert.equal(task.url, savedUrl);
            savedUrl = task.url;
            if (++attempts === 1) throw new Error('Retry');
        };
        await new DownloadQueue().start({ url: 'large.mp4', name: 'large.mp4', videoOptions: {
            variants: [ { content_type: 'video/mp4', bitrate: 2, url: 'large.mp4' }, { content_type: 'video/mp4', bitrate: 1, url: 'small.mp4' } ],
            duration: 30, nameForUrl: url => 'chosen-' + url,
            chooseSize: ({ choices, kind }) => { dialogs++; assert.equal(kind, 'MP4'); assert.equal(choices.length, 2); return choices[1].id; }
        }, onload: (bytes, estimated) => { successes++; assert.equal(bytes, 5242880); assert.equal(estimated, false); }, onerror: error => assert.fail(error.message) });
        assert.equal(dialogs, 1); assert.equal(attempts, 2); assert.equal(successes, 1); assert.equal(fetches, 1);
    });
    await check('10 MiB MP4 skips picker; over-limit cancellation prevents download', async () => {
        let downloads = 0, cancelled = 0;
        const videoOptions = { variants: [{ content_type: 'video/mp4', url: 'video.mp4', bitrate: 1 }], duration: 1, chooseSize: () => assert.fail('No picker at threshold') };
        sandbox.fetch = async () => new Response(null, { headers: { 'content-length': String(MediaSize.threshold) } });
        sandbox.GM_xmlhttpRequest = task => task.onload({ status: 200, response: new Blob(['mp4']) });
        onSave = () => { downloads++; };
        await new DownloadQueue().start({ videoOptions, onload() {}, onerror: error => assert.fail(error.message) });
        assert.equal(downloads, 1);
        sandbox.fetch = async () => new Response(null, { headers: { 'content-length': String(MediaSize.threshold + 1) } });
        videoOptions.chooseSize = () => null;
        await new DownloadQueue().start({ videoOptions, oncancel: () => cancelled++, onerror: () => assert.fail(), onload: () => assert.fail() });
        assert.equal(downloads, 1); assert.equal(cancelled, 1);
    });
    await check('video history records the selected size and marks bitrate estimates', async () => {
        const p = await plan([media('video', 'v')]);
        assert.equal(typeof p.tasks[0].videoOptions.chooseSize, 'function');
        await p.tasks[0].onload(5242880, true);
        assert.equal(p.history[0].size, '≈ 5.00 MB');
    });
    await check('size pickers and trim editors never overlap; cancellation releases the next dialog', async () => {
        const ui = new UIManager({});
        const opened = [];
        let finishSize;
        ui.renderMediaSize = () => { opened.push('size'); return new Promise(resolve => { finishSize = resolve; }); };
        ui.renderGifRange = () => { opened.push('trim'); return { start: 1, end: 2 }; };
        const size = ui.chooseMediaSize({});
        const trim = ui.editGifRange({});
        await Promise.resolve();
        assert.deepEqual(opened, ['size']);
        finishSize(null);
        assert.equal(await size, null);
        assert.equal((await trim).start, 1);
        assert.deepEqual(opened, ['size', 'trim']);
    });
    await check('video controls survive X hydration and target the post, not the credited source', async () => {
        const oldDocument = sandbox.document;
        const app = new TwitterMediaDownloaderApp();
        const clicks = [];
        app.storage.init = async () => {};
        app.ui.injectCSS = app.ui.renderHistoryUI = () => {};
        app.storage.isDownloaded = () => false;
        app.handleDownloadClick = (button, id, exists, index, name, user, options) => {
            clicks.push([id, !!options?.videoGif]);
        };

        // X puts a linked credit inside the player before the post's own permalink.
        const player = { closest: () => article, appendChild: () => assert.fail('download controls inside the player') };
        const controls = [];
        const bar = {
            closest: () => article,
            appendChild(button) { controls.push(button); },
            querySelector(selector) {
                const name = selector.split('.').pop();
                return controls.find(button => button.classList.contains(name)) || null;
            },
        };
        const link = (path, group) => ({
            href: 'https://x.com' + path, pathname: path,
            getAttribute: key => key === 'href' ? path : null,
            closest: selector => selector.includes('group') && group ? group : selector.includes('article') ? article : null,
        });
        const links = [link('/_itzRami/status/2133141104014881206', player), link('/Grummz/status/2133227240330756358', null)];
        let video, share, notify;
        const article = {
            tagName: 'ARTICLE', isConnected: true,
            dataset: {},
            querySelectorAll(selector) {
                if (selector.includes('/status/')) return links;
                if (selector.includes('x-engagement-button')) return share ? [share] : [];
                if (selector.includes('role="group"')) return [player, bar];
                return [];
            },
            querySelector(selector) {
                if (selector.includes('video')) return video;
                return this.querySelectorAll(selector)[0] || null;
            },
        };
        sandbox.MutationObserver = class {
            constructor(callback) { notify = callback; }
            observe() {}
        };
        sandbox.document = { ...oldDocument, addEventListener() {}, querySelectorAll: selector => selector.includes('article') ? [article] : [] };
        sandbox.document.createElement = () => {
            const names = new Set();
            return {
                dataset: {}, setAttribute() {},
                set className(value) { names.clear(); this.classList.add(...value.split(/\s+/)); },
                classList: {
                    add: (...items) => items.forEach(item => names.add(item)),
                    remove: (...items) => items.forEach(item => names.delete(item)),
                    contains: item => names.has(item),
                },
                insertAdjacentElement(where, button) {
                    assert.equal(where, 'afterend');
                    controls.splice(controls.indexOf(this) + 1, 0, button);
                },
                remove() { controls.splice(controls.indexOf(this), 1); },
                click() { this.onclick({ preventDefault() {}, stopPropagation() {} }); },
            };
        };
        try {
            let scans = 0;
            const scan = app.ui.addButtonsToArticle.bind(app.ui);
            app.ui.addButtonsToArticle = item => { scans++; scan(item); };
            await app.init();
            assert.equal(scans, 1, 'the first post existed before observation began');
            video = { nodeType: 1, matches: () => false, querySelectorAll: () => [] };
            notify([{ target: player, addedNodes: [video] }]);
            assert.equal(controls.length, 0);
            share = { ...video, closest: () => bar };
            notify([{ target: bar, addedNodes: [share] }, { target: player, addedNodes: [] }]);
            assert.equal(scans, 3, 'one scan per article in each mutation batch');
            assert.equal(controls.length, 2);
            const [download, gif] = controls;
            notify([{ target: player, addedNodes: [video] }]);
            assert.equal(controls.length, 2);
            assert.equal(controls[0], download);
            assert.equal(controls[1], gif);
            download.click();
            gif.click();
            assert.deepEqual(clicks, [['2133227240330756358', false], ['2133227240330756358', true]]);
            gif.remove();
            notify([{ target: bar, addedNodes: [], removedNodes: [gif] }]);
            assert.equal(controls.length, 2);
            controls[1].click();
            assert.deepEqual(clicks.at(-1), ['2133227240330756358', true]);
            // The timeline can recycle the same article and toolbar for another post.
            links[1] = link('/other/status/987654321', null);
            notify([{ target: links[1], type: 'attributes', attributeName: 'href', addedNodes: [] }]);
            assert.equal(controls.length, 2);
            controls[0].click();
            controls[1].click();
            assert.deepEqual(clicks.slice(-2), [['987654321', false], ['987654321', true]]);
            article.isConnected = false;
            const before = scans;
            notify([{ target: player, addedNodes: [video] }]);
            assert.equal(scans, before);
        } finally { sandbox.document = oldDocument; delete sandbox.MutationObserver; }
    });
    await check('keyboard shortcut is disabled by default and persists explicit opt-in', async () => {
        const values = new Map();
        sandbox.GM_getValue = async (key, fallback) => values.has(key) ? values.get(key) : fallback;
        sandbox.GM_setValue = async (key, value) => values.set(key, value);
        const app = new TwitterMediaDownloaderApp();
        await app.storage.init();
        assert.equal(app.storage.shortcutEnabledFlag, false);
        await app.storage.setSetting('shortcut_enabled', true);
        const reloaded = new TwitterMediaDownloaderApp();
        await reloaded.storage.init();
        assert.equal(reloaded.storage.shortcutEnabledFlag, true);
        await reloaded.storage.setSetting('shortcut_enabled', false);
        assert.equal(values.get('shortcut_enabled'), false);
    });
    await check('shortcut handler respects opt-in and ignores text entry while enabled', async () => {
        const oldDocument = sandbox.document;
        const handlers = {};
        let clicks = 0;
        const button = { classList: { contains: () => false }, click: () => clicks++ };
        const container = { querySelector: () => button };
        sandbox.document = { documentElement: { lang: 'en' }, addEventListener: (name, handler) => { handlers[name] = handler; }, body: { contains: () => true }, querySelectorAll: () => [] };
        sandbox.window = { tmdHoveredContainer: container };
        sandbox.MutationObserver = class { observe() {} };
        try {
            const app = new TwitterMediaDownloaderApp();
            app.ui = { getLang: () => Config.language.en, injectCSS() {}, renderHistoryUI() {} };
            await app.init();
            const event = { key: 'd', target: { tagName: 'DIV' }, preventDefault() {}, stopPropagation() {} };
            handlers.keydown(event); assert.equal(clicks, 0);
            await app.storage.setSetting('shortcut_enabled', true);
            handlers.keydown(event); assert.equal(clicks, 1);
            for (const target of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'DIV', isContentEditable: true }, { tagName: 'DIV', closest: () => ({ tagName: 'DIALOG' }) }]) {
                handlers.keydown({ ...event, target });
            }
            assert.equal(clicks, 1);
        } finally { sandbox.document = oldDocument; delete sandbox.window; delete sandbox.MutationObserver; }
    });
    cleanupJobs.splice(0).forEach(cleanup => cleanup());
    assert.equal(anchors.size, 0);
    console.log(`${passed} checks passed`);
})().catch(error => { console.error(error); process.exitCode = 1; });
