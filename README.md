# Twitter/X Media Downloader

下载 X（Twitter）帖子中的图片、MP4 和 GIF。电脑和 iPhone 都能在本机把视频转为 GIF，无需第三方解析服务。

| 平台 | 使用入口 | 视频转 GIF |
| --- | --- | --- |
| [油猴脚本 0.3.23](#油猴脚本) | 帖子互动栏 | 可裁剪，支持调整分辨率、帧率和文件大小 |
| [iOS 快捷指令](#ios-快捷指令) | X 分享菜单 | 整段转换，保留帧序和时长，保存到相簿 |

## 油猴脚本

1. 在浏览器安装 Tampermonkey，将 [script.js 完整代码](https://raw.githubusercontent.com/FdolaLily/twitter-media-downloader/main/script.js) 粘贴到新脚本中并保存。更新时替换旧代码，只启用一份。
2. 刷新 X 页面。点击「下载」保存原图、MP4 或动图，点击「转 GIF」转换普通视频。

默认剪辑上限为 15 秒，可在「下载设置 → GIF 选项」中调至 1–120 秒。[剪辑、画质与批量下载](docs/usage.md#油猴脚本)

## iOS 快捷指令

**已安装 v9.3 快捷指令的用户**只需更新 Scriptable 脚本至 v9.4，保留脚本名 `X-Media-v9` 和原文件夹。

首次安装请解压已签名的安装包，或[在 Mac 上从源码构建](docs/development.md#ios-build-and-tests)。

1. 用 [Scriptable](https://apps.apple.com/cn/app/scriptable/id1405459188) 导入 `X-Media-v9.scriptable`。
2. 在「我的 iPhone」新建 `X-Media-v9` 文件夹。添加 `X-Media-v9.3.shortcut` 时选中它，在「快捷指令」中先运行一次创建书签。
3. 在 X 分享公开帖给 **X-Media-v9.3**。动图自动保存为 GIF，普通视频可选 MP4 或 GIF。

整段转 GIF 支持最长 120 秒、最大 100 MiB 的源视频。编码超过 10 MiB 时可选大、中、小档。[安装与排查](ios/安装说明.txt)

## English

Save photos, videos and GIFs from X with [Tampermonkey](docs/usage.md#english) or [iOS Shortcuts and Scriptable](docs/usage.md#iphone-share-sheet). Both convert videos to GIFs locally. The browser script also supports trimming.

[完整使用指南 · User guide](docs/usage.md) · [构建与测试 · Development](docs/development.md)

基于 [ShanksSU/twitter-media-downloader](https://github.com/ShanksSU/twitter-media-downloader) 开发，现由 FdolaLily 独立维护。
