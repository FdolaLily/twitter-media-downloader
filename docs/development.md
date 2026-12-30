# 构建与测试 · Development and validation

[项目首页](../README.md) · [使用指南](usage.md) · [iOS 构建](#ios-build-and-tests)

## 本地验证 · Offline checks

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

在 Mac 的仓库根目录运行以下命令，生成可在 iPhone 上导入的签名安装包。

```sh
python3 ios/build.py ../X-Media-iOS --sign
```

将 `../X-Media-iOS/X-Media-iOS-v9.4.zip` 传到 iPhone 并解压，按[安装说明](../ios/安装说明.txt)导入。下面的离线测试使用未签名工作流。

Run these checks from the repository root with Python 3, Node.js and Edge.
The default build writes an unsigned shortcut, the Scriptable script, a
plain-text backup and the [installation guide](../ios/安装说明.txt). To produce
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

See [AGENTS.md](../AGENTS.md) for project workflow and [PRODUCT.md](../PRODUCT.md)
for interaction principles. The local `.codegraph/` index is excluded from Git.
