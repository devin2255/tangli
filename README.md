# 塘里

一方会随天气、时辰和四季变化的 Windows 桌面池塘。可以看鱼巡游、投喂，也可以铺到桌面图标下方，作为动态壁纸。

[下载 Windows 安装版](https://github.com/devin2255/tangli/releases/download/v1.2.0/Tangli-v1.2.0-Setup.exe) · [下载便携版](https://github.com/devin2255/tangli/releases/download/v1.2.0/Tangli-v1.2.0-Windows-x64.exe) · [v1.2.0 更新说明](https://github.com/devin2255/tangli/releases/tag/v1.2.0)

![塘里 v1.1.11 实际画面，夏日荷花盛开，鱼群在叶间巡游，右上角显示天气和时间](docs/screenshots/summer-pond.webp)

## 实际运行效果

| 冬日落雪 | 音乐表演 |
| --- | --- |
| ![冬日池塘，雪落在荷叶与枯荷之间](docs/screenshots/winter-snow.webp) | ![日落时的池塘，鱼群排成爱心，两位好兄弟在中央表演](docs/screenshots/music-show.webp) |

## v1.2.0 新玩法

- **荷叶 Dock**。右键系统托盘中的「塘里」即可启用。把常用应用固定在荷叶上，在 Dock 旁打开应用面板、后台托盘图标或文件搜索。单屏接管 Windows 任务栏后，最大化窗口会让居中 Dock 收起，鼠标移到停靠边缘即可唤出。
- **池畔小记**。在桌面查看天气、记录今日事项或开启专注计时。想只看池塘时可以隐藏小记，右键水面就能找回。小屏幕上的设置会自动缩小字号，并优先显示鱼群数量。
- **桌面与搜索**。可以从托盘设置开机启动并自动铺到桌面。全盘文件索引按需启动，系统可用内存过低时暂停扫描。

## 安装与使用

- 首次使用推荐下载 `Setup.exe`。安装后可从 Windows 开始菜单打开「塘里」。便携版直接运行即可。
- 单击水面投喂，点击荷叶上的人物触发互动。右键可以打开菜单，或从「池塘设置」调整鱼群数量、人物和画面性能。
- 在塘里窗口按 `F11` 铺到桌面图标下方。笔记本可用 `Fn + F11`，也可以右键水面选择「铺到桌面」或使用系统托盘切换。
- 右上角可以选择城市、查看当地天气，也可以预览季节、天气、时段和音乐表演。v1.1.11 的城市搜索支持中文、拼音和首字母，覆盖省市区县及港澳台。

### 池塘里有什么

- **四季与昼夜**。春有蝌蚪，夏有荷花与蜻蜓，秋有枯荷，冬天落雪时会逐渐积雪。月亮随时段和月相升落。
- **鱼群与自绘鱼**。七个品种各有游姿，可以调整默认鱼群的大小和数量，也可以选品种、画花纹，把自己的鱼放进池塘。
- **荷叶人物与音乐表演**。两位好兄弟会在荷叶休息，落水后会游回空荷叶。开启「音乐节奏跟随」后，人物和鱼群会随音乐表演。播放器没有报告播放状态时，持续的稳定节拍也能触发表演。节拍分析在本机进行，音频不保存、不上传。

如果无法直连 GitHub，可尝试通过 [镜像一](https://gh-proxy.com/https://github.com/devin2255/tangli/releases/download/v1.2.0/Tangli-v1.2.0-Setup.exe) 或 [镜像二](https://ghproxy.net/https://github.com/devin2255/tangli/releases/download/v1.2.0/Tangli-v1.2.0-Setup.exe) 下载同一安装包。镜像由第三方提供，应用内更新会校验签名和文件哈希。

## 安装包下载趋势

[![塘里 Windows 安装包累计下载趋势](docs/downloads/chart.svg)](https://github.com/devin2255/tangli/releases)

仅统计 GitHub Releases 中正式版 Windows 安装包（`Setup.exe`）的下载次数。GitHub Actions 每小时采样，按北京时间记录每日累计值。[查看采样记录](docs/downloads/history.json)

## 本地开发

在 Windows 上安装 Node.js 后运行：

```bash
npm ci
npm start
npm test
```

运行 `npm run dist` 生成 Windows 便携版 `dist/塘里.exe`。发行及签名维护见 [国内更新发布](docs/国内更新发布.md)。
