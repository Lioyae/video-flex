<p align="center"><img src="build/icon.png" alt="VideoFlex" width="88"></p>

# VideoFlex

VideoFlex 是一款面向 Windows 和 Android TV 的影视信息聚合与播放工具。你可以浏览热播片单、搜索片名、查看选集，并在设备上保存收藏和观看进度。

**本项目不提供任何解析源。** 公开版首次安装时线路列表为空。项目不托管或分发第三方影视正片，不提供片源订阅、解析接口地址或获取渠道。如需接入外部服务，请自行查找、核实授权并配置。

[下载安装包](https://github.com/Lioyae/video-flex/releases/latest) · [查看构建记录](https://github.com/Lioyae/video-flex/actions/workflows/release.yml) · [反馈问题](https://github.com/Lioyae/video-flex/issues)

## 安装与体验

| 设备 | 在 Releases 中选择 | 使用方式 |
| --- | --- | --- |
| Windows x64 | 以 `Setup.exe` 结尾的文件 | 运行安装程序。Windows 版没有代码签名，请核对发布来源和校验值。 |
| Windows x64 免安装 | 以 `Windows-x64.zip` 结尾的文件 | 完整解压后启动目录内的应用。 |
| Android TV | 以 `Android-TV.apk` 结尾的文件 | 安装到电视或盒子上。公开版包名为 `com.videoflex.community.androidtv`。 |

每个版本附带 `SHA256SUMS.txt`。在 Windows 上可用 `Get-FileHash 文件路径` 核对下载文件的 SHA-256。

1. 搜索 **山海之间**，选择本地样片体验播放、暂停和选集。样片无需配置线路。
2. 点开桌面端空搜索框，或进入电视端 **搜索**，查看爱奇艺、腾讯视频、优酷和芒果 TV 的热播片名。点片名可发起搜索。各站数据可能暂时缺失，全站不可用时显示标记为“内置快照”的片单。
3. 在桌面端 **播放设置** 或电视端 **设置** 中选择晴空蓝、薄荷青、鸢尾紫或珊瑚红。主题会保存在当前设备。电视端使用深色背景。

热播片单和搜索结果取自第三方平台的公开页面。搜索有结果不代表已获得播放权限。登录、地区、会员权益、页面变动和网络状况都可能影响结果。搜索页每部最多展示 60 集，部分综艺只显示当前年度可展开的期数。

## 自行配置线路

桌面端打开 **管理 → 添加线路**，输入服务名称和地址。**批量导入** 支持 TXT 和 JSON。电视端打开 **设置 → 解析线路**，输入地址并点击 **添加线路**，核对后手动启用。

地址默认直接拼接视频链接。模板中的 `{url}` 表示编码后的链接，`{raw}` 表示原始链接。请仅使用你有权使用且信任的服务。

如果服务页面提供兼容的子线路按钮，播放器会在 **线路** 中列出识别到的选项。默认线路超时后，自动模式会尝试有响应的子线路。手动选线可锁定当前选择。电视端“请求”表示已发出媒体请求，“已解码”表示播放器已读到视频画面尺寸。不同页面的控件和媒体格式存在差异，无法保证全部兼容。

## 数据与使用约定

- 打开应用会请求热播信息和封面。搜索时，客户端会将关键词发送至相应视频平台。查看选集时可能向平台请求剧集信息。
- 播放和测速时，客户端可能将完整视频链接发送给**所有已启用的服务**，包括未被选中的线路。请勿提交含登录凭据、访问令牌、私人分享参数或其他敏感信息的地址。导出的线路文件可能包含私人配置，请勿公开分享。
- 线路、观看记录、收藏、进度和偏好保存在当前设备。第三方平台和服务有各自的隐私政策及使用条款。
- 影视作品、海报、商标等权利归相应权利人所有。平台名称仅用于标明信息来源。VideoFlex 与上述平台没有隶属或官方合作关系。
- 请遵守所在地法律及相关平台条款。请勿利用本软件规避付费、授权或技术保护措施，也请勿未经许可复制、传播或公开放映作品。可参阅[《中华人民共和国著作权法》](https://ipc.court.gov.cn/zh-cn/news/view-6244.html)。
- 如认为项目内容涉及侵权，请通过 [Issues](https://github.com/Lioyae/video-flex/issues/new) 提供相关文件路径、版本和问题说明，便于核查处理。请勿在公开反馈中张贴个人证件、密钥、解析地址或未经授权的内容。

## 开发与发布

桌面端使用 Electron、React 和 TypeScript。电视端通过 Capacitor 与 Android WebView 交互。两个客户端共用搜索、热播、选集和线路识别逻辑。

在项目根目录使用 Node.js 26 和 npm 安装依赖并启动桌面端。

```sh
npm ci
npm run dev
```

`npm test` 运行逻辑测试。`npm run smoke` 需要图形环境，会构建并启动 Electron，检查空线路、主题、选集、样片播放和子线路切换。测试使用临时用户目录。

构建电视调试版还需要 JDK 17、Android SDK 34 和电视端依赖。在 Windows PowerShell 中运行以下命令。

```powershell
npm --prefix tv ci
npm --prefix tv run cap:sync
Set-Location tv/android
.\gradlew.bat assembleDebug
```

推送到 `main` 后，[GitHub Actions](.github/workflows/release.yml) 自动测试并构建 Windows 和 Android TV 安装包。两个任务都成功且版本尚未发布时，工作流会创建对应的 GitHub Release。发布新版本时同步更新两端的 `package.json` 和锁文件，并递增 Android 的 `versionCode`。已发布的版本不会被同版本构建覆盖。

维护者需在仓库的 Actions Secrets 配置 `ANDROID_KEYSTORE_BASE64` 和 `ANDROID_STORE_PASSWORD`。使用 PKCS12 格式的签名库，密钥别名为 `videoflex`。切勿将签名文件或密码提交到仓库。
