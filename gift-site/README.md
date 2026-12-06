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

## 加密短链接

短链接使用 Cloudflare Workers Free 和 KV。客户端压缩并用 AES-GCM 加密，服务器只接收随机存储编号、随机数和密文。链接片段中的随机种子用于分别派生存储编号和解密密钥，浏览器打开网页和读取密文时都不发送这个种子。持有链接的人可以查看和收下鱼。KV 副本保留 30 天，已经收下的鱼保存在本机。每份密文上限 30 KiB，超过上限时可以用离线链接或原文件分享。

公开部署需要已登录的 Workers Free 账号。创建专用 KV 命名空间，将其 ID 填入 `gift-worker/wrangler.example.jsonc` 的副本 `gift-worker/wrangler.local.jsonc`，使用 `wrangler deploy --config gift-worker/wrangler.local.jsonc` 部署。将实际 HTTPS `workers.dev` 地址填入 `web/gift-cloud.js` 的 `endpoint`，重新打包 Windows 验收版并部署静态网页。服务地址改动需同时部署客户端和网页。KV 全局同步可能有短暂延迟，若刚生成的链接显示无法读取，可以稍后再试。

缺少线上账号时，可以在本机走通流程。先构建启用了 `localGiftPreview` 的 `dist/Tangli-Short-Gift-Test.exe`，确保上面的鱼卡测试素材已经生成，再运行以下命令。

```powershell
node tools/short-gift-preview.cjs --stage dist/short-gift-preview
```

打开该目录中的「开始短链接验收.cmd」。脚本会启动环回地址的预览服务并打开示例鱼卡与验收版。测试礼物只保存在预览进程的内存里，关闭窗口后，本机短链接会失效。现有离线链接仍可使用。
