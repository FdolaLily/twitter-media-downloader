# Twitter/X Media Downloader

在电脑上用油猴脚本下载 Twitter/X 图片、视频和 GIF，或在 iPhone 上从 X 的分享菜单直接保存到相簿。两端都在本机转换 GIF，无需第三方解析服务。

[油猴脚本](#油猴脚本) · [iOS 快捷指令](#ios-快捷指令) · [English](#english) · [开发与验证](#development-and-validation)

| | 浏览器 · Tampermonkey | iPhone · 快捷指令 + Scriptable |
| --- | --- | --- |
| 当前版本 | [油猴脚本 0.3.23](script.js) | [X-Media v9.4 安装说明](ios/安装说明.txt) |
| 从哪里开始 | 帖子互动栏的下载或转 GIF 按钮 | X 的分享菜单 → X-Media-v9.3 |
| 普通视频 | 下载 MP4，或单独点击转 GIF | 每帖选择一次 MP4 或 GIF |
| 动图 | 默认保存当前打开或播放的动图，可开启整帖下载 | 自动保存为 GIF，无需选择格式 |
| 视频转 GIF | 可剪辑，默认 15 秒，上限可调至 120 秒 | 最长 120 秒，按源视频帧时序转换整段 |
| 保存位置 | 浏览器下载目录，支持文件命名和下载历史 | 本机文件夹中转，整帖备齐后保存到「照片」 |

## 油猴脚本

### 安装与更新

1. 在浏览器中安装 Tampermonkey，打开 [script.js 原始代码](https://raw.githubusercontent.com/FdolaLily/twitter-media-downloader/main/script.js)。
2. 复制全部内容，粘贴到新建的油猴脚本中。更新时完整替换旧代码并保存，只启用一份脚本。
3. 刷新 X 页面，悬停在 GIF 按钮上确认运行版本为 **0.3.23**。

从 0.3.21 起，脚本使用独立的命名空间。更早版本需手动替换一次代码。
如果设置过自定义更新地址，请清除该设置，让油猴从本仓库的 `main` 分支检查和下载更新。

### 下载图片、视频和动图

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

下载 MP4 时，脚本最多列出三个 X 提供的版本。任一版本超过 10 MiB，或多个版本中有大小未知的文件时，会提示选择，默认选中最大档。

### 剪辑与 GIF 画质

在“下载设置 → GIF 选项”或剪辑器右上角设置时长上限，默认 15 秒，可选 1–120 秒。
红色播放线只能在入点和出点之间移动。拖动黄色把手、修改入点和出点时间或移动整个选区，可改变预览范围。
普通视频超过上限时自动进入剪辑器。勾选“短视频也打开剪辑窗口”可精确选择短片的入点和出点。
确认转换会记住剪辑选项并直接导出，即使超过 10 MiB 也不会再弹出三档选择窗口。
取消会丢弃本次修改。

在“下载设置 → GIF 选项”勾选“下载 GIF 时始终弹出设置窗口”并保存，
小动图和直接转 GIF 的短视频也能选分辨率。默认选中最大档，另可按最长边缩至 75% 或 50%，帧率不变。
原生 GIF 选原始分辨率会原样保存，主动缩小时沿用原调色板和各帧显示时长。
关闭开关（默认）时，未经过剪辑确认的 GIF 仅在预估或实际大小超过 10 MiB 时提示选档。

默认选取最高码率视频源，使用原始分辨率、无容差压缩并关闭抖动。普通视频默认 20 fps，
X 动图按 15 fps 采样，独立限制 120 秒。普通视频可指定最长边 320–960 像素，帧率最高 30 fps，小素材不会放大。
默认设置会精确保留采样后单帧不超过 256 种的 RGB 颜色。更多颜色仍需量化，渐变处可能出现色带。
升级会保留已保存的选项。要使用新默认值，可先点“重置 GIF 选项”，再勾选需要的开关并保存。
视频源在打开剪辑器之前选择，最高码率和画质优先模式会在源文件超限时尝试较低码率。
高帧率会增加体积和耗时。重复画面会合并，实际帧数取决于素材。

普通视频转 GIF 默认不指定目标大小。选择 5、10 或 20 MiB 后，脚本会核对真实成品大小，
超限时先降低分辨率，再降低帧率。仍无法满足时会提示缩短片段或提高目标。
转 GIF 时，完整视频源和 GIF 成品各有 100 MiB 保护上限。
从视频生成 GIF 时，脚本逐帧比较透明差分、重写相同像素和精简色表等编码结果，
计入色表开销后保留更小的版本。这一步保持显示像素、帧数和时长，节省的空间因画面而异，编码可能稍慢。

## iOS 快捷指令

**v9.4 更新了本机 GIF 转换脚本。** 如果已安装 X-Media-v9.3 快捷指令，只需替换 Scriptable 里的 `X-Media-v9` 脚本。格式和大小仍由快捷指令显示，默认关闭「运行时打开」。

| 安装文件 | 用途 |
| --- | --- |
| `X-Media-v9.3.shortcut` | 提取帖子编号、显示系统选择列表，读取本机文件并保存到相簿 |
| `X-Media-v9.scriptable` | 在 Scriptable 内解析公开帖、下载媒体和转换 GIF。脚本首行含 `X-Media-v9 \| v9.4` |
| `X-Media-v9.js.txt` | 同一脚本的文本备份，可用于手动替换代码 |

### 首次安装

仓库提供 [iOS 源码](ios/) 和 [构建脚本](ios/build.py)。已有签名安装包可直接解压。若从源码构建，在 Mac 的仓库根目录运行 `python3 ios/build.py ../X-Media-iOS --sign`，将生成的 ZIP 传到 iPhone。带 `.unsigned` 的工作流需先签名。

1. 用 [Scriptable](https://apps.apple.com/cn/app/scriptable/id1405459188) 导入 `X-Media-v9.scriptable`，确认脚本名为 `X-Media-v9`。
2. 在「文件 → 我的 iPhone」新建专用文件夹 `X-Media-v9`，添加 `X-Media-v9.3.shortcut` 时选中它。
3. 在「快捷指令」App 中单独运行一次 X-Media-v9.3，创建文件夹书签。
4. 在 X 中打开公开帖，点「分享 → 通过其他方式分享」，选择 **X-Media-v9.3**。

**从 v9 至 v9.2 升级时需要更新两份文件。** 替换 Scriptable 中的 `X-Media-v9`，再添加 v9.3 快捷指令，选择原文件夹。已有书签可以沿用。

### 格式与文件大小

- 原图和原生 GIF 直接保存。X 用 MP4 存储的动图自动转成 GIF。普通视频可选 MP4 或 GIF，超出转换限制时仍可保存 MP4。
- 普通视频转 GIF 最长 120 秒，源文件上限 100 MiB，不提供时间轴裁剪。转换按源视频的帧时间戳保留帧序和时长，GIF 计时精度为 0.01 秒。
- 已知文件大小不超过 10 MiB 时跳过大小选择。较大的 MP4 提供最多三种 X 实际可用的版本，多版本大小不明时也会询问。
- GIF 编码输出一旦超过 10 MiB 即暂停选档。大、中、小档上限分别为 20、10、5 MiB，长边最多 960、480、320 像素。菜单会按素材调整尺寸上限，未超限的小文件直接保存。

### 分享与权限

快捷指令同时检查分享原文和系统识别的链接。同一帖的重复链接会合并，无法确定唯一帖子时可手动粘贴链接或输入编号。首次调用只传帖子编号。没有菜单时只调用一次。选择格式或大小后，快捷指令将临时标识和选项序号回传给同一脚本。脚本复用已解析的帖子和测量结果。GIF 选档后重新读取一次视频源，只完整编码所选档位。脚本会检查处理进度，解码停滞时尝试兼容方式，若页面无响应则提示重试。

待选任务只在 Scriptable 私有缓存中暂存，处理完成后清理。取消不会保存部分结果。超过 30 分钟的缓存会在之后运行时尝试清理，选择失效时请重新分享。

iOS 仍可能询问文件夹、照片或跨应用共享权限。脚本在后续运行时尝试清理超过 24 小时、仍有记录且未改动的中转文件。保存失败时可先查看专用目录。书签失效、找不到脚本或长视频转换中断时，请看[完整安装与排查说明](ios/安装说明.txt)。

## English

Save Twitter/X photos, MP4 videos and GIFs with a [Tampermonkey userscript](script.js)
or from the X share sheet on iPhone. Both versions convert videos locally.

### Tampermonkey userscript 0.3.23

Copy the full contents of [script.js](https://raw.githubusercontent.com/FdolaLily/twitter-media-downloader/main/script.js)
into a new or existing Tampermonkey script, save it and refresh Twitter/X.
Hover over the GIF button to check that v0.3.23 is running.

Version 0.3.21 introduces a new namespace. If you used an earlier version,
replace the code manually once and clear any custom update URL so Tampermonkey
uses this repository's `main` branch. Keep only one copy enabled.

The script places both controls in the post action bar and restores them
when X rebuilds it. On videos with a source credit, the controls use the
post’s own link.

If a post has no media of its own, Download and GIF use the media in the
post it quotes. Filenames use the quoted post’s details. The history entry
links back to the post you clicked.

### Downloads and file sizes

- Download saves photos, ordinary video as MP4 and animated posts as real GIFs.
  Use the separate GIF button to convert an ordinary video locally.
- GIF downloads and video-to-GIF conversions default to one item. Open the
  desired item in the media viewer or play it in the post before clicking.
  If several items are active, open the one you want or play only that item and retry.
- Turn on **Download all items in the post when saving GIFs** in Settings →
  GIF options to restore batch behavior. Download saves the entire mixed
  gallery and the GIF button converts all regular videos in the post.
  Per-photo buttons and ordinary galleries without GIFs keep their usual behavior.
- The default clip limit is **15 seconds**. Choose 1–120 whole seconds in
  Settings → GIF options or change the limit in the trim editor. The editor
  opens when the decoded video exceeds the limit. Enable the short-video
  option in Settings to edit every clip.
- In Settings → GIF options, enable **Always show settings when downloading GIFs**
  to choose a resolution even for small GIFs and direct video conversions.
  The choices use the selected maximum size, 75% and 50% of its long edge
  without changing the sampling rate. A confirmed editor already covers this choice.
- Native GIFs retain their original bytes unless you explicitly select a smaller
  size. Resizing samples the original colour indices and keeps frame delays.
  MP4-backed animations use the source resolution at 15 fps, with a separate
  120-second limit. A failed conversion never silently saves an MP4.
- For GIF conversion, the source and output each have a 100 MiB safety limit. The converter
  fetches the video before trimming, so a short clip can still hit the input limit.
- Confirming the trim editor exports the GIF with those settings, including
  any file limit you selected, without asking you to choose a size again.
- With the switch off (default), the picker opens when the estimated or actual
  GIF exceeds 10 MiB and defaults to the largest option.
  Cancelling closes the task without a download or success record.
- MP4 downloads use X renditions and retain their original encoding. The size
  picker offers up to three versions if any exceeds 10 MiB or if several are
  available and a size is unknown. It uses HEAD lengths when available and
  otherwise estimates from bitrate.

Photo/MP4 sources use GM_xmlhttpRequest and local Blob links. GIF source fetching
can fall back to the userscript request API when browser fetch fails with a
network/CORS TypeError. Download retries reuse prepared bytes, report only the
final failure, and retain the selected filename and size. Successful Blob URLs
remain alive briefly for the browser to consume them.

### Trim editor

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

### GIF encoding and quality options

Video conversions start at **Original resolution**. Set the long edge and frame
rate independently. Small sources are never enlarged. Identical frames merge and retain
their display time. A high sampling rate cannot restore missing source frames.
Saved preferences are kept on upgrade. To use all new defaults, select
**Reset GIF options** and save, then enable any switches you want.

| Preset | Maximum long edge | Sampling rate |
| --- | ---: | ---: |
| Original resolution | Source | 20 fps |
| Social | 720 px | 20 fps |
| High definition | 960 px | 20 fps |
| Compact HD | 800 px | 10 fps |
| Balanced | 640 px | 15 fps |
| Compact | 640 px | 10 fps |

- **Source quality** applies before opening the editor. High quality prefers
  the next larger X rendition. Save data starts at the requested resolution.
  Highest bitrate (default) requests the top bitrate. Without an edge limit,
  the highest bitrate is used. High quality and Highest bitrate can retry a
  lower bitrate when the input exceeds the file limit.
- **File limit** is optional. Select 5, 10 or 20 MiB to check the actual encoded
  bytes. When needed, the converter retries at smaller dimensions before
  lowering the frame rate. If the minimum profile still exceeds the target,
  shorten the selection or raise the limit. Automatic retries take extra time.
- **Exact differences** (default) keeps even small colour changes between frames.
  **Smart** keeps edges and moving blocks intact during frame
  differencing. Flat areas may reuse similar displayed colors. Exact, light
  and strong tolerance modes are available. Unchanged pixels become transparent
  and only changed rectangles are written.
- For each changed rectangle, the encoder compares the actual sizes of
  equivalent representations, including the cost of any local color table.
  It can redraw identical pixels to keep long runs together or renumber used
  colors for shorter LZW codes. This step preserves displayed pixels and timing.
  Savings depend on the content and encoding can take longer.
- **Dithering** is off by default to avoid introducing a dot pattern. Frames
  with up to 256 colours keep their exact captured RGB values with these defaults.
  More colourful frames require palette reduction and gradients can show banding.
  Auto enables ordered dithering on selected gradients. You can also force it on.
- Up to four bundled Workers handle palettes and LZW compression. Capture falls
  back to seeking for missed timestamps. Worker failures use the same local core.

The English, Japanese, Simplified Chinese and Traditional Chinese interfaces
include GIF actions, errors, size selection and editor controls.

The bundled gifenc code retains its MIT license and copyright notice. No runtime
CDN, conversion service or external executable is required.

### iPhone share sheet

For a new installation, [build a signed ZIP](#ios-build-and-tests) or use
an existing signed package. Import **X-Media-v9.scriptable** into
Scriptable under the name **X-Media-v9**, then add the signed
**X-Media-v9.3** shortcut. Select a dedicated folder under **On My iPhone**.
Tap the shortcut once without input to create the Scriptable file bookmark.
In X, share a public post with **X-Media-v9.3**.

For v9.4, replace the **X-Media-v9** script in place. Keep the v9.3
shortcut and bookmark. When upgrading from v9 through v9.2, also import
**X-Media-v9.3.shortcut** and select the same folder as before.

The shortcut checks both the original share text and detected URLs. It
accepts repeated links to the same post. If no unique post is found, paste
one link or enter its ID when prompted. Clipboard access is manual.

Each share starts with a text post ID. Direct saves run the script once.
When a choice is needed, Shortcuts shows a native list and sends only a
temporary token and option number back to Scriptable. Pending jobs expire
after 30 minutes. The script contacts X, downloads the selected media,
converts GIFs locally and returns a list of filenames. Shortcuts
reads the files from the selected folder and saves the batch to Photos.
Later runs try to remove unchanged temporary files older than 24 hours.
iOS controls permission prompts and whether an app comes to the foreground.

Photos and native GIFs retain their original bytes. X animations automatically
become GIFs. For regular videos, choose MP4 or GIF once per post. GIF conversion
supports full clips up to 120 seconds and 100 MiB, without a timeline editor.
Longer videos can be saved as MP4. Fragmented MP4s and multi-edit tracks
are unsupported.

Files up to 10 MiB skip the size menu. Larger MP4s offer up to three real
X renditions, with estimated sizes when necessary. Multiple renditions with
unknown sizes also prompt. The local converter uses the MP4 presentation
timestamps and the bundled gifenc encoder. Common flat colours get reserved
palette entries so that changes in the foreground do not tint a solid black
background. Cumulative timing is rounded to 10 ms. Encoding pauses for a
size choice as soon as the GIF exceeds 10 MiB. The script reads the video
again and finishes only the selected tier. Large, medium and small are
capped at 20, 10 and 5 MiB with a maximum long edge of 960, 480 and 320 px.
The script polls for progress to detect stalled decoding and encoding.

## Development and validation

开发验收需要 Node.js 20 或更高版本以及本机浏览器。`npm run verify` 包含油猴脚本语法、两端的 Node.js 测试和桌面浏览器验收。iOS 工作流、成品 GIF 和联网测试需另行运行。

Use Node.js 20 or newer for development.
The browser suite uses Playwright Core and a local Edge, Chrome or Chromium.
Install the locked development dependency once in a clean checkout.

```sh
npm ci
npm run verify
git diff --check
```

- `npm run verify` runs the syntax, Node and browser checks in order.
- `npm test` runs the Node suite alone, including media routing, native GIF
  preservation, sample timing, compression, output limits, retries, cleanup and the iOS
  parser, MP4 timeline and local file handoff.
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

### iOS build and tests

在仓库根目录运行下列命令。普通构建生成未签名工作流和配套脚本。若要直接在 iPhone 上导入，请在 macOS 的构建命令末尾加 `--sign`。

Run these checks from the repository root with Python 3, Node.js and Edge.
The default build writes an unsigned shortcut, the Scriptable script, a
plain-text backup and the [installation guide](ios/安装说明.txt). To produce
an importable ZIP on macOS, add `--sign` to the build command.

```sh
python3 -B -m unittest discover -s tests -p test_ios_workflow.py
python3 ios/build.py ../X-Media-iOS
node tests/ios.gif.test.cjs ../X-Media-iOS
```

The Python tests check action order, input parsing and variable references.
The offline GIF tests run the packaged encoder with numbered MP4 fixtures.
They decode its output to check frame order, timing, black and dark grey
backgrounds, size choices and cancellation. Add `--dark-only` to the last
command to isolate the background test.

### Optional live checks

联网检查使用本地的 `tests/ios.live.local.json`，该文件已被 Git 忽略。请用可公开访问的帖子编号替换示例编号，按媒体顺序填写预期的文件扩展名。

For live checks, create `tests/ios.live.local.json` locally. Replace the
example key with a public post ID and list the expected extensions in order.
Each extension can include a space followed by an expected URL fragment.

```json
{
  "1900000000000000001": ["jpg name=orig", "mp4"]
}
```

```sh
npx playwright-core install webkit
npm run test:ios:live
```

This checks public X embeds and media headers in an isolated WebKit session.
Verify folder access, permission prompts, conversion speed and Photos writes
separately on an iPhone.

See [AGENTS.md](AGENTS.md) for project workflow and [PRODUCT.md](PRODUCT.md)
for interaction principles. The local `.codegraph/` index is excluded from Git.

## 项目来源 / Project origins

本项目最初基于 [ShanksSU/twitter-media-downloader](https://github.com/ShanksSU/twitter-media-downloader) 开发，感谢原作者的工作。
此后，FdolaLily 增加了本地视频剪辑、GIF 编码和按目标大小压缩等功能，并大幅改写了相关代码。
当前版本由 FdolaLily 独立维护和发布。

This project started from ShanksSU’s Twitter/X Media Downloader. FdolaLily
has since reworked much of the code to support local video trimming, GIF
encoding and compression to a target file size. FdolaLily now maintains and
releases this version independently.
