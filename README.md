# Twitter/X Media Downloader

Current version: **0.3.22**. A single-file Tampermonkey userscript for saving
Twitter/X images, videos and real GIFs, with filenames and download history.

## Install or update

Copy the full contents of [script.js](https://raw.githubusercontent.com/FdolaLily/twitter-media-downloader/main/script.js)
into a new or existing Tampermonkey script, save it and refresh Twitter/X.
Hover over the GIF button to check that v0.3.22 is running.

Version 0.3.21 introduces a new namespace. If you used an earlier version,
replace the code manually once and clear any custom update URL so Tampermonkey
uses this repository's `main` branch. Keep only one copy enabled.

The script places both controls in the post action bar and restores them
when X rebuilds it. On videos with a source credit, the controls use the
post’s own link.

If a post has no media of its own, Download and GIF use the media in the
post it quotes. Filenames use the quoted post’s details. The history entry
links back to the post you clicked.

## Downloads and file sizes

- Download saves photos, ordinary video as MP4 and animated posts as real GIFs.
  Use the separate GIF button to convert an ordinary video locally.
- GIF downloads and video-to-GIF conversions default to one item. Open the
  desired item in the media viewer or play it in the post before clicking.
  If several candidates remain, the script asks you to select one.
- Turn on **Download all items in the post when saving GIFs** in Settings →
  GIF options to restore batch behavior. Download saves the entire mixed
  gallery and the GIF button converts all regular videos in the post.
  Per-photo buttons and ordinary galleries without GIFs keep their usual behavior.
- The default clip limit is **15 seconds**. Choose 1–120 whole seconds in
  Settings → GIF options or change the limit in the trim editor. The editor
  opens when the decoded video exceeds the limit. Enable the short-video
  option in Settings to edit every clip.
- Native GIFs retain their original bytes. MP4-backed animated posts keep
  their separate 120-second duration limit and 640 px / 15 fps maximum profile.
  A failed conversion never silently saves an MP4.
- The source and GIF output each have a 100 MiB safety limit. The converter
  fetches the video before trimming, so a short clip can still hit the input limit.
- Confirming the trim editor exports the GIF with those settings, including
  any file limit you selected, without asking you to choose a size again.
- For direct conversions and downloads over 10 MiB, the size picker defaults
  to the largest option. The final GIF size check catches low estimates.
  Cancelling closes the task without a download or success record.
- MP4 downloads use X renditions and retain their original encoding. The size
  picker uses HEAD lengths when available and otherwise estimates from bitrate.

Photo/MP4 sources use GM_xmlhttpRequest and local Blob links. GIF source fetching
can fall back to the userscript request API when browser fetch fails with a
network/CORS TypeError. Download retries reuse prepared bytes, report only the
final failure, and retain the selected filename and size. Successful Blob URLs
remain alive briefly for the browser to consume them.

## Trim editor

The editor includes a filmstrip, time ruler, draggable playhead, highlighted
retained region, and hatched removed regions. Drag the endpoints to resize or
the center to move the selected segment without changing its length.

The red playhead stays between In and Out. Dragging or clicking outside
the selected region stops at the nearer endpoint. Frame steps and keyboard
seeks respect the same bounds. To reach another frame, adjust a yellow grip,
edit the In/Out times or drag the selection to a different part of the video.
The filmstrip still represents the full source.

Lowering the duration limit shortens a selection that exceeds it. Raising the
limit extends a selection that filled the old limit and leaves shorter clips
unchanged.
Moving one mark past the other adjusts the opposite endpoint to keep a valid
selection. Confirming remembers the editor options. Cancel discards the draft.

| Control | Action |
| --- | --- |
| Space | Play or pause the selected segment |
| Left / Right | Preview one output frame backward / forward |
| Shift + Left / Right | Preview one second backward / forward |
| I / O | Mark In / Out at the playhead |
| Home / End | Jump to the selection start / end |
| L | Toggle selection looping (initially enabled) |
| Escape / Cancel | Close without converting |

Precise In/Out time inputs, playback buttons and output dimensions/frame-rate
information are also available. Editor shortcuts do not trigger the global
download shortcut. GIF output contains no sound.

## GIF encoding and quality options

Start with **Social**, then set the long edge and frame rate independently.
Small sources keep their original dimensions. Identical frames merge and retain
their display time. A high sampling rate cannot restore missing source frames.

| Preset | Maximum long edge | Sampling rate |
| --- | ---: | ---: |
| Social | 720 px | 20 fps |
| High definition | 960 px | 20 fps |
| Compact HD | 800 px | 10 fps |
| Balanced | 640 px | 15 fps |
| Compact | 640 px | 10 fps |

- **Source quality** applies before opening the editor. High quality prefers
  the next larger X rendition and can fall back to a lower bitrate if it
  exceeds the input limit. Save data starts at the requested resolution.
  Highest bitrate requests the top bitrate. All modes use the existing X API.
- **File limit** is optional. Select 5, 10 or 20 MiB to check the actual encoded
  bytes. When needed, the converter retries at smaller dimensions before
  lowering the frame rate. If the minimum profile still exceeds the target,
  shorten the selection or raise the limit. Automatic retries take extra time.
- **Smart compression** keeps edges and moving blocks intact during frame
  differencing. Flat areas may reuse similar displayed colors. Exact, light
  and strong tolerance modes are available. Unchanged pixels become transparent
  and only changed rectangles are written.
- For each changed rectangle, the encoder compares the actual sizes of
  equivalent representations, including the cost of any local color table.
  It can redraw identical pixels to keep long runs together or renumber used
  colors for shorter LZW codes. This step preserves displayed pixels and timing.
  Savings depend on the content and encoding can take longer.
- **Automatic dithering** samples smooth gradients and palette demand once per
  profile. Force ordered dithering on for banding, or off for cleaner flat areas.
  Previous explicit dither and tolerance settings are carried over.
- Up to four bundled Workers handle palettes and LZW compression. Capture falls
  back to seeking for missed timestamps. Worker failures use the same local core.

The English, Japanese, Simplified Chinese and Traditional Chinese interfaces
include GIF actions, errors, size selection and editor controls.

The bundled gifenc code retains its MIT license and copyright notice. No runtime
CDN, conversion service or external executable is required.

## Development and validation

The userscript is self-contained. For development use Node.js 20 or newer.
The browser suite uses Playwright Core and a local Edge, Chrome or Chromium.
Install the locked development dependency once in a clean checkout.

```sh
npm ci
npm run verify
git diff --check
```

- `npm run verify` runs the syntax, Node and browser checks in order.
- `npm test` runs the Node suite alone, including media routing, native GIF
  preservation, sample timing, compression, output limits, retries and cleanup.
- `npm run test:browser` launches an isolated browser with the network disabled.
  Set `TMD_BROWSER` to `msedge`, `chrome` or `chromium` to choose a browser.
  If no supported browser is installed, run `npx playwright-core install chromium`.

The browser checks use a local X page fixture and simulated userscript storage.
They exercise real pointer and keyboard input, both trim handles, playback and
looping, settings, cancellation, narrow screens, size pickers and GIF downloads.
The test video is generated in memory by `tests/fixtures/motion.js`. It has
numbered frames at 10 fps. An export from 1.05 to 19.05 seconds must decode
to frames 10 through 189 in order, with an 18-second duration. No account,
external media, system-wide extension or previously exported files are needed.
Keep live X compatibility checks separate from these deterministic tests.

See `AGENTS.md` for project workflow and `PRODUCT.md` for interaction principles.
The local `.codegraph/` index is excluded from Git.

## 中文说明

当前版本 **0.3.22**。将 [script.js](https://raw.githubusercontent.com/FdolaLily/twitter-media-downloader/main/script.js)
的全部内容粘贴到新建的油猴脚本中，或完整替换现有脚本并保存。刷新 X 后，悬停在 GIF 按钮上核对版本。

从 0.3.21 起，脚本使用独立的命名空间。旧版用户请手动替换一次代码。
如果设置过自定义更新地址，请清除该设置，让油猴从本仓库的 `main` 分支检查和下载更新。
确保只启用一份脚本。

文件大小选择框和 GIF 裁剪窗口会在浏览器可见区域内居中显示。
下载和转 GIF 按钮会出现在帖子互动栏中。X 重绘互动栏后，脚本会补回缺失的按钮。
视频带有来源署名时，两个入口均使用当前帖子的链接。

如果当前帖子没有自带媒体，点击下载或转 GIF 即可处理它直接引用的原帖媒体，无需先打开原帖。
文件名使用原帖信息，下载历史仍链接到你点击的帖子。

普通下载保留视频的 MP4 格式。点击“转 GIF”可将普通视频转换成动图。
默认只保存当前打开或播放的动图，转 GIF 时也只处理当前视频。若有多个候选项且无法区分，
请单独打开目标动图或视频，或只播放其中一条，再点击下载。
在“下载设置 → GIF 选项”勾选“下载 GIF 时，下载当前帖子中的全部媒体”并保存，可恢复批量下载。
开启后，普通下载会保存混合帖中的全部媒体，“转 GIF”会处理帖中所有普通视频。
单张图片按钮以及不含动图的普通图集和视频下载方式保持不变。

在“下载设置 → GIF 选项”或剪辑器右上角设置时长上限，默认 15 秒，可选 1–120 秒。
红色播放线只能在入点和出点之间移动。拖动黄色把手、修改入点和出点时间或移动整个选区，可改变预览范围。
超过上限的素材自动进入剪辑器。勾选“短视频也打开剪辑窗口”可精确选择短片的入点和出点。
确认转换会记住剪辑选项并直接导出，即使超过 10 MiB 也不会再弹出三档选择窗口。
取消会丢弃本次修改。

默认“社交分享”使用最长边 720 像素、20 fps、画质优先、智能压缩和自动抖动。
可分别设置最长边和帧率，最高 960 像素、30 fps。小素材不会放大。
视频源在打开剪辑器之前选择，画质优先会尝试更高一档的 X 视频源。
高帧率会增加体积和耗时。重复画面会合并，实际帧数取决于素材。

默认不指定文件上限。选择 5、10 或 20 MiB 后，脚本会核对真实成品大小，
超限时先降低分辨率，再降低帧率。仍无法满足时会提示缩短片段或提高目标。
未经过剪辑确认的下载和直转仍保留 10 MiB 选档提示。完整视频源和 GIF 成品各有 100 MiB 保护上限。
原生 GIF 保留原始字节，原动图独立适用原有时长规则。
从视频生成 GIF 时，脚本逐帧比较透明差分、重写相同像素和精简色表等编码结果，
计入色表开销后保留更小的版本。这一步保持显示像素、帧数和时长，节省的空间因画面而异，编码可能稍慢。

开发验收需要 Node.js 20 以上版本和 Edge、Chrome 或 Chromium。首次在干净的仓库中运行
`npm ci` 安装测试依赖，之后执行 `npm run verify` 即可完成语法、单元和离线浏览器检查。
浏览器测试使用自制编号样片，自动核对播放线位置、边界、快捷键、循环播放和导出的每一帧。
`npm run test:browser` 可单独复验浏览器交互，不会访问你的 X 账号。

## 项目来源 / Project origins

本项目最初基于 [ShanksSU/twitter-media-downloader](https://github.com/ShanksSU/twitter-media-downloader) 开发，感谢原作者的工作。
此后，FdolaLily 增加了本地视频剪辑、GIF 编码和按目标大小压缩等功能，并大幅改写了相关代码。
当前版本由 FdolaLily 独立维护和发布。

This project started from ShanksSU’s Twitter/X Media Downloader. FdolaLily
has since reworked much of the code to support local video trimming, GIF
encoding and compression to a target file size. FdolaLily now maintains and
releases this version independently.
