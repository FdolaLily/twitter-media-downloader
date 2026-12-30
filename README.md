# Twitter/X Media Downloader

下载 X（Twitter）帖子中的图片、MP4 和 GIF。电脑和 iPhone 都能在本机把视频转为 GIF，无需第三方解析服务。

| 平台 | 最新版下载 | 入口与功能 |
| --- | --- | --- |
| [油猴脚本](#油猴脚本) | **[下载 .user.js](https://github.com/FdolaLily/twitter-media-downloader/releases/latest/download/Twitter-X-Media-Downloader.user.js)** | 帖子互动栏，可裁剪并调整 GIF 分辨率、帧率和大小 |
| [iOS 快捷指令](#ios-快捷指令) | **[下载已签名安装包 .zip](https://github.com/FdolaLily/twitter-media-downloader/releases/latest/download/X-Media-iOS-signed.zip)** | X 分享菜单，整段转 GIF 并保存到相簿 |

[版本说明与历史下载](https://github.com/FdolaLily/twitter-media-downloader/releases)

## 油猴脚本

1. 安装 Tampermonkey 后打开上方的 `.user.js`。若浏览器只下载了文件，可在油猴管理面板导入，或复制 [script.js 完整代码](https://raw.githubusercontent.com/FdolaLily/twitter-media-downloader/main/script.js) 到新脚本中。只启用一份。
2. 刷新 X 页面。点击「下载」保存原图、MP4 或动图，点击「转 GIF」转换普通视频。

默认剪辑上限为 15 秒，可在「下载设置 → GIF 选项」中调至 1–120 秒。[剪辑、画质与批量下载](docs/usage.md#油猴脚本)

## iOS 快捷指令

**已安装 v9.3 快捷指令的用户**只需更新 Scriptable 脚本至 v9.4，保留脚本名 `X-Media-v9` 和原文件夹。

首次安装请在「文件」中解压上方的已签名 ZIP。也可[在 Mac 上从源码构建](docs/development.md#ios-build-and-tests)。

1. 用 [Scriptable](https://apps.apple.com/cn/app/scriptable/id1405459188) 导入 `X-Media-v9.scriptable`。
2. 在「我的 iPhone」新建 `X-Media-v9` 文件夹。添加 `X-Media-v9.3.shortcut` 时选中它，在「快捷指令」中先运行一次创建书签。
3. 在 X 分享公开帖给 **X-Media-v9.3**。动图自动保存为 GIF，普通视频可选 MP4 或 GIF。

整段转 GIF 支持最长 120 秒、最大 100 MiB 的源视频。编码超过 10 MiB 时可选大、中、小档。[安装与排查](ios/安装说明.txt)

## English

Download the [Tampermonkey userscript](https://github.com/FdolaLily/twitter-media-downloader/releases/latest/download/Twitter-X-Media-Downloader.user.js) or the [signed iOS package](https://github.com/FdolaLily/twitter-media-downloader/releases/latest/download/X-Media-iOS-signed.zip). Both save X media and convert videos to GIFs locally. The browser script also supports trimming.

[完整使用指南 · User guide](docs/usage.md) · [构建与测试 · Development](docs/development.md)

基于 [ShanksSU/twitter-media-downloader](https://github.com/ShanksSU/twitter-media-downloader) 开发，现由 FdolaLily 独立维护。
