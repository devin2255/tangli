# 鱼卡本机验收

分享消息包含鱼卡和安装包两个链接。当前地址在 `web/gift-link.js` 中配置，仅限本机。画稿放在 URL 的片段里，网页本地解码，客户端导入不访问剪贴板里的网址。署名和留言由送鱼人填写，拿到链接的人都能读取。链接很长时可改发原文件。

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

## 公开发布前

当前验收包不适合公开分享。上线前需部署静态 `card/` 目录，将鱼卡地址换成已验证的 HTTPS 地址，下载链接指向支持收鱼的正式安装包，保留旧链接的导入兼容性。移除本机验收提示，并用实际聊天软件验证跨设备传输。
