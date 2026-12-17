// Exercise the installed script's event handlers, native video seeking and download path.
// Only the X page/API, userscript storage and network media source are fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');
const { version } = require('../package.json');

const source = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
const post = `<article><div role="group"><video muted></video><a href="/credit/status/99">credit</a></div>
    <a href="/sample/status/123">12:00</a><div role="group"><button class="x-engagement-button">Share</button></div></article>`;
const fixture = `<!doctype html><html lang="en"><meta charset="utf-8">
    <style>*{margin:0;padding:0;box-sizing:border-box}body{font:16px system-ui}article{max-width:600px;margin:40px auto}</style>
    <body>${post}</body></html>`;

async function launch() {
    const channels = process.env.TMD_BROWSER ? [process.env.TMD_BROWSER] : ['msedge', 'chrome', 'chromium'];
    const errors = [];
    for (const channel of channels) {
        try {
            const browser = await chromium.launch({ channel, headless: true });
            console.log('Browser:', channel, browser.version());
            return browser;
        } catch (error) {
            errors.push(error.message.split('\n')[0]);
        }
    }
    throw new Error('Install Edge or Chrome, or run npx playwright-core install chromium.\n' + errors.join('\n'));
}

async function setup(page) {
    page.setDefaultTimeout(8000);
    const url = 'https://x.com/sample/status/123';
    await page.route('**/*', route => route.request().url() === url
        ? route.fulfill({ contentType: 'text/html', body: fixture }) : route.abort());
    await page.goto(url);
    await page.addScriptTag({ path: path.join(__dirname, 'fixtures', 'motion.js') });
    await page.evaluate(() => {
        const stored = new Map();
        window.GM_getValue = async (key, fallback) => stored.get(key) ?? fallback;
        window.GM_setValue = async (key, value) => stored.set(key, value);
        window.sample = URL.createObjectURL(createMotionWebM());
        window.records = [];
        window.requests = [];
    });
    const entry = 'new TwitterMediaDownloaderApp().init();';
    assert.ok(source.includes(entry));
    await page.evaluate(`(async () => {
        ${source.replace(entry, '')}
        const app = window.app = new TwitterMediaDownloaderApp();
        window.setPickerThreshold = bytes => { MediaSize.threshold = bytes; };
        TwitterAPI.fetchTweetJson = async id => {
            requests.push(id);
            const media = { type: 'video', media_url_https: 'https://pbs.twimg.com/media/sample.jpg',
                video_info: { variants: [{ url: sample, content_type: 'video/mp4', bitrate: 1000000 }] } };
            return { legacy: { created_at: '2026-01-01T00:00:00Z', extended_entities: { media: [media] } },
                core: { user_results: { result: { legacy: { screen_name: 'sample', name: 'Sample' } } } } };
        };
        await app.init();
        app.storage.saveHistoryFlag = true;
        app.storage.addHistory = async entry => records.push(entry);
    })()`);
}

async function input(field, value) {
    await field.fill(String(value));
    await field.press('Tab');
}

const option = (page, key) => page.locator(`[data-gif="${key}"]`);
const endpoint = (page, key) => page.locator(`[data-field="${key}"]`);
const head = page => page.locator('.tmd-trim-head');
const trim = page => page.locator('dialog.tmd-trim[open]');

async function openEditor(page) {
    if (await trim(page).count()) await cancel(page);
    await page.locator('article button.tmd-gif').click();
    await page.waitForFunction(() => document.querySelector('dialog[open] video')?.readyState >= 2);
    assert.equal(await page.evaluate(() => requests.at(-1)), '123');
}

async function readyToPlay(page) {
    await page.waitForFunction(() => {
        const video = document.querySelector('dialog[open] video');
        return video && !video.seeking && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
    });
}

async function cancel(page) {
    await page.locator('dialog[open] footer [data-action="cancel"]').click();
    await page.waitForFunction(() => !document.querySelector('dialog[open], .tmd-gif.loading'));
}

// Independently check the visual line, the preview media and the accessible slider.
// Do not derive the expected endpoints from the implementation under test.
async function at(page, start, end, time, tolerance = 0.012) {
    const pos = await head(page).evaluate(el => {
        const rect = el.getBoundingClientRect();
        const track = document.querySelector('.tmd-trim-track').getBoundingClientRect();
        const video = document.querySelector('dialog video');
        return {
            start: +document.querySelector('[data-field="in"]').value,
            end: +document.querySelector('[data-field="out"]').value,
            min: el.getAttribute('aria-valuemin'), max: el.getAttribute('aria-valuemax'),
            now: +el.getAttribute('aria-valuenow'), video: video.currentTime,
            x: rect.left + rect.width / 2 - track.left, pixelsPerSecond: track.width / video.duration
        };
    });
    const context = JSON.stringify({ start, end, time, pos });
    assert.deepEqual([pos.start, pos.end], [start, end], context);
    assert.deepEqual([pos.min, pos.max], [start.toFixed(2), end.toFixed(2)], context);
    for (const actual of [pos.video, pos.now]) {
        assert.ok(actual >= start - 0.001 && actual <= end + 0.001, context);
        assert.ok(Math.abs(actual - time) <= tolerance, context);
    }
    assert.ok(Math.abs(pos.x - pos.video * pos.pixelsPerSecond) <= 0.2, context);
}

async function dragHead(page) {
    const { x, width, y, height } = await page.locator('.tmd-trim-track').boundingBox();
    const cap = await head(page).boundingBox();
    const move = seconds => page.mouse.move(x + width * seconds / 20, y + height / 2);
    await page.mouse.move(cap.x + cap.width / 2, cap.y + 8);
    await page.mouse.down();
    try {
        await move(-1);
        await at(page, 4, 12, 4);
        await move(7);
        await at(page, 4, 12, 7, 0.08);
        await move(22);
        await at(page, 4, 12, 12);
        await move(17);
        await at(page, 4, 12, 12);
    } finally {
        await page.mouse.up();
    }
    await page.waitForFunction(() => !document.querySelector('dialog video').seeking);
    await at(page, 4, 12, 12);
}

async function dragRange(page, part, delta) {
    const box = await page.locator(`[data-drag="${part}"]`).boundingBox();
    const track = await page.locator('.tmd-trim-track').boundingBox();
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    const dx = Math.round(track.width * delta / 20);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 4 });
    await page.mouse.up();
    return Math.round(dx / track.width * 2000) / 100;
}

async function selectRange(page, start, end) {
    await input(endpoint(page, 'in'), start);
    await input(endpoint(page, 'out'), end);
    await at(page, start, end, end);
}

async function verifyGif(page, file) {
    assert.match(file.suggestedFilename(), /\.gif$/i);
    const bytes = fs.readFileSync(await file.path());
    assert.equal(bytes.subarray(0, 6).toString(), 'GIF89a');
    assert.ok(bytes.length <= 5 * 1024 * 1024);
    const decoded = await page.evaluate(async base64 => {
        const data = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
        const reader = new ImageDecoder({ type: 'image/gif', data });
        await reader.tracks.ready;
        await reader.completed;
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const frames = [];
        let duration = 0;
        try {
            for (let frameIndex = 0; frameIndex < reader.tracks.selectedTrack.frameCount; frameIndex++) {
                const { image } = await reader.decode({ frameIndex });
                duration += image.duration;
                ctx.drawImage(image, 0, 0);
                image.close();
                // Each source frame carries its own eight-bit serial number.
                const pixels = ctx.getImageData(12, 12, 85, 1).data;
                let id = 0;
                for (let bit = 0; bit < 8; bit++) if (pixels[48 * bit] > 128) id |= 1 << bit;
                frames.push(id);
            }
        } finally { reader.close(); }
        return { frames, duration };
    }, bytes.toString('base64'));
    assert.equal(decoded.duration, 18000000);
    assert.deepEqual(decoded.frames, Array.from({ length: 180 }, (_, i) => 10 + i));
}

test('Offline browser acceptance', { timeout: 120000 }, async t => {
    const browser = await launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, locale: 'en-US', viewport: { width: 1366, height: 850 } });
    const errors = [], downloads = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('download', file => downloads.push(file));
    await setup(page);

    await t.test('post actions survive toolbar replacement and ignore video credits', async () => {
        const controls = page.locator('[role="group"]:has(.x-engagement-button) > .tmd-down');
        assert.equal(await controls.count(), 2);
        assert.equal(await page.locator('[role="group"]:has(video) .tmd-down').count(), 0);
        await controls.evaluateAll(nodes => nodes.forEach(node => node.remove()));
        await controls.nth(1).waitFor();
        assert.equal(await controls.count(), 2);
        assert.ok((await controls.last().getAttribute('title')).includes(version));
    });

    await t.test('scroll-loaded photos and media tiles route each action once to their own post', async () => {
        await page.evaluate(() => {
            document.body.style.minHeight = '200vh';
            addEventListener('scroll', () => {
                document.body.insertAdjacentHTML('beforeend', `
                    <section id="more">
                      <article><a href="/sample/status/456/photo/1">Photo</a>
                        <div role="group"><button data-testid="reply">Reply</button></div></article>
                      <ul><li role="listitem"><a href="/sample/status/789/video/1">Video</a></li></ul>
                    </section>`);
            }, { once: true });
        });
        await page.mouse.wheel(0, 500);
        await page.locator('#more .tmd-gif').nth(1).waitFor({ state: 'attached' });
        const calls = await page.evaluate(() => {
            const clicks = [];
            const original = app.handleDownloadClick;
            try {
                app.handleDownloadClick = (btn, id, exists, index, name, user, opts) => clicks.push([id, !!opts?.videoGif]);
                document.querySelectorAll('#more .tmd-down').forEach(button => button.click());
            } finally {
                app.handleDownloadClick = original;
                document.querySelector('#more').remove();
                document.body.style.minHeight = '';
                window.scrollTo(0, 0);
            }
            return clicks;
        });
        assert.deepEqual(calls, [['456', false], ['456', true], ['789', false], ['789', true]]);
    });

    await t.test('captured drag stops at both ends, reverses and stays put after release', async () => {
        await openEditor(page);
        await at(page, 0, 15, 0);
        await input(endpoint(page, 'in'), 4);
        await input(endpoint(page, 'out'), 12);
        await at(page, 4, 12, 12);
        await dragHead(page);
        const track = await page.locator('.tmd-trim-track').boundingBox();
        await page.mouse.click(track.x + 8, track.y + 30);
        await at(page, 4, 12, 4);
        await page.mouse.click(track.x + track.width - 8, track.y + 30);
        await at(page, 4, 12, 12);
    });

    await t.test('a grip under the red marker can expand the range, which can then move', async () => {
        await openEditor(page);
        await selectRange(page, 4, 12);
        const right = 12 + await dragRange(page, 'end', 2);
        await at(page, 4, right, right);
        const track = await page.locator('.tmd-trim-track').boundingBox();
        await page.mouse.click(track.x + track.width * 13 / 20, track.y + 32);
        await at(page, 4, right, 13, 0.04);
        await head(page).press('Home');
        const left = 4 + await dragRange(page, 'start', -1);
        await at(page, left, right, left);
        const offset = await dragRange(page, 'move', 2);
        const moved = Number((left + offset).toFixed(2));
        await at(page, moved, Number((right + offset).toFixed(2)), moved);
    });

    await t.test('expanding a grip cannot exceed the limit or change the opposite end', async () => {
        await openEditor(page);
        await selectRange(page, 2, 8);
        await input(option(page, 'maxSeconds'), 6);
        await dragRange(page, 'end', 4);
        await at(page, 2, 8, 8);
        await dragRange(page, 'start', -1);
        await at(page, 2, 8, 2);
        await input(option(page, 'maxSeconds'), 9);
        await at(page, 2, 11, 2);
        await head(page).press('End');
        await at(page, 2, 11, 11);
    });

    await t.test('keyboard steps, marking and changes to the duration limit use the latest selection', async () => {
        await openEditor(page);
        await selectRange(page, 4, 12);
        const press = key => head(page).press(key);
        await press('ArrowRight');
        await press('Shift+ArrowRight');
        await at(page, 4, 12, 12);
        await press('Home');
        await press('Shift+ArrowLeft');
        await at(page, 4, 12, 4);
        await press('ArrowRight');
        await at(page, 4, 12, 4.05);
        await press('i');
        await at(page, 4.05, 12, 4.05);
        await press('End');
        await press('Shift+ArrowLeft');
        await press('o');
        await at(page, 4.05, 11, 11);
        await input(option(page, 'maxSeconds'), 3);
        await at(page, 4.05, 7.05, 7.05);
        await input(option(page, 'maxSeconds'), 5);
        await at(page, 4.05, 9.05, 7.05);
        await press('End');
        await at(page, 4.05, 9.05, 9.05);
    });

    await t.test('playback loops at Out and stops there when looping is disabled', async () => {
        await openEditor(page);
        // Wait for the real decoder between seeks. A seeked event alone
        // does not guarantee that the next frame is buffered for playback.
        await input(endpoint(page, 'in'), 2);
        await readyToPlay(page);
        await input(endpoint(page, 'out'), 2.8);
        await readyToPlay(page);
        await head(page).press('Home');
        await readyToPlay(page);
        await trim(page).locator('video').evaluate(video => {
            let reachedEnd = false;
            video.addEventListener('timeupdate', () => { if (video.currentTime > 2.35) reachedEnd = true; });
            video.addEventListener('seeked', () => {
                if (reachedEnd && video.currentTime < 2.3) video.dataset.looped = 'yes';
            });
        });
        await head(page).press('Space');
        await page.waitForFunction(() => document.querySelector('dialog video').dataset.looped === 'yes');
        await head(page).press('l');
        await page.waitForFunction(() => document.querySelector('dialog video').paused);
        await at(page, 2, 2.8, 2.8);
    });

    await t.test('narrow screen: the dialog stays centered and cancelling discards the draft', async () => {
        await page.setViewportSize({ width: 390, height: 780 });
        try {
            await openEditor(page);
            const box = await trim(page).boundingBox();
            assert.ok(Math.abs(box.x + box.width / 2 - 195) < 1);
            assert.ok(Math.abs(box.y + box.height / 2 - 390) < 1);
            assert.ok(await trim(page).evaluate(el => el.scrollWidth <= el.clientWidth));
            await selectRange(page, 4, 12);
            await dragHead(page);
            await option(page, 'preset').selectOption('hd');
            await input(option(page, 'maxSeconds'), 25);
            await cancel(page);
            assert.equal(await page.evaluate(() => app.storage.gifSettings.maxSeconds), 15);
            assert.equal(await page.evaluate(() => app.storage.gifSettings.maxSide), 720);
        } finally { await page.setViewportSize({ width: 1366, height: 850 }); }
    });

    await t.test('size picker defaults to the largest file and can be cancelled', async () => {
        for (const kind of ['MP4', 'GIF']) {
            await page.evaluate(kind => {
                window.choice = app.ui.chooseMediaSize({ kind, name: 'test', choices: [
                    { id: 'large', bytes: 16000000, detail: 'Large' },
                    { id: 'small', bytes: 3000000, detail: 'Small' }
                ] });
            }, kind);
            assert.ok(await page.locator('.tmd-size-option input').first().isChecked());
            await cancel(page);
            assert.equal(await page.evaluate(() => window.choice), null);
        }
        assert.equal(downloads.length, 0);
        assert.equal(await page.evaluate(() => records.length), 0);
    });

    // Exercise both paths with the same small fixture, without generating 10 MiB per test.
    const pickerThreshold = 1024;
    await t.test('a direct conversion still offers size choices above the threshold', async () => {
        await page.evaluate(bytes => {
            setPickerThreshold(bytes);
            app.ui.showModal('settings');
        }, pickerThreshold);
        await input(option(page, 'maxSeconds'), 25);
        await page.locator('button.tmd-btn-save').click();
        await page.locator('.tmd-modal-wrapper').waitFor({ state: 'detached' });
        await page.locator('article button.tmd-gif').click();
        await page.locator('dialog.tmd-size[open]').waitFor();
        assert.equal(await trim(page).count(), 0);
        await cancel(page);
        assert.equal(downloads.length, 0);
        assert.equal(await page.evaluate(() => records.length), 0);
    });

    await t.test('editor confirmation exports the selected 18 seconds without a second size prompt', async () => {
        await page.evaluate(bytes => {
            setPickerThreshold(bytes);
            app.ui.showModal('settings');
        }, pickerThreshold);
        await input(option(page, 'maxSeconds'), 25);
        await option(page, 'alwaysEdit').check();
        await option(page, 'fps').selectOption('10');
        await option(page, 'targetBytes').selectOption(String(5 * 1024 * 1024));
        await page.locator('button.tmd-btn-save').click();
        await page.locator('.tmd-modal-wrapper').waitFor({ state: 'detached' });
        await openEditor(page);
        assert.equal(await option(page, 'maxSeconds').inputValue(), '25');
        assert.equal(await option(page, 'fps').inputValue(), '10');
        await input(option(page, 'maxSeconds'), 19);
        await selectRange(page, 1.05, 19.05);
        const downloading = page.waitForEvent('download', { timeout: 60000 });
        await trim(page).locator('[data-action="confirm"]').click();
        const file = await downloading;
        assert.ok(fs.statSync(await file.path()).size > pickerThreshold);
        await verifyGif(page, file);
        assert.equal(downloads.length, 1);
        assert.equal(await page.evaluate(() => records.length), 1);
        assert.equal(await page.evaluate(() => app.storage.gifSettings.maxSeconds), 19);
    });
    assert.deepEqual(errors, []);
});
