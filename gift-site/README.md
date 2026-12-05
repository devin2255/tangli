# 塘里公开鱼卡与桌面验收

分享消息包含公开鱼卡和正式版下载页两个链接。看鱼卡无需安装。正式版 v1.3.0 暂不支持收鱼，请使用本地鱼卡验收版。链接地址在 `web/gift-link.js` 中配置。画稿放在 URL 的片段里，由浏览器解码。客户端导入不访问剪贴板里的网址，同时兼容旧版 GitHub 链接和本机验收链接。署名和留言由送鱼人填写，拿到链接的人都能读取。链接很长时可改发原文件。

## 生成验收目录

在 Windows 的干净构建目录中执行以下命令。预览安装包使用独立安装目录、开始菜单和数据目录，不参与正式版更新。

```powershell
npm ci
npm test
npm run dist -- --config.extraMetadata.localGiftPreview=true --config.portable.artifactName=Tangli-Fish-Card.exe --publish never
node -e "require('./tools/build-setup.cjs').buildSetup('dist/Tangli-Fish-Card.exe','dist/Tangli-Fish-Card-Setup.exe',require('./package.json').version,true)"
.\node_modules\.bin\electron.cmd test/fish-gift-smoke.cjs dist/win-unpacked/resources/app.asar
node tools/gift-preview.cjs --stage dist/gift-preview
.\node_modules\.bin\electron.cmd test/gift-page-smoke.cjs dist/gift-preview
node tools/verify-setup.cjs dist/gift-test/browser-setup.exe dist/Tangli-Fish-Card.exe
```

双击验收目录中的「开始验收.cmd」，浏览器会打开示例消息。验收电脑需要 Node.js，关闭命令窗口即可停止本机预览。桌面客户端导入完整消息不依赖预览服务。

## 发布静态网页

先运行上面的 `fish-gift-smoke.cjs`，生成示例鱼和六种鱼的中性底图。下列命令要求使用全新目录。

```powershell
node tools/gift-preview.cjs --public dist/fish-site
```

仅把该目录发布到 GitHub Pages 的 `codex/fish-card-pages` 分支根目录。它包含静态网页、测试生成的锦鲤「小满」、素材和许可证，不包含 EXE 或用户池塘。网站根目录跳转到示例鱼卡，实际礼物地址使用 `/tangli/card/#fish-v2=` 加上画稿数据。

部署后可在本机运行公网检查。

```powershell
New-Item -ItemType Directory -Force dist/public-check
.\node_modules\.bin\electron.cmd test/gift-page-smoke.cjs dist/public-check --public
```

将来正式版支持收鱼后，再修改网页与分享消息里的版本提示，并验证跨设备传输。
