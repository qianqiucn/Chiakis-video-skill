<p align="center"><img src="docs/banner.png" width="100%" alt="Chiaki's Video Skill：让 AI Agent 做动效视频。Motion-graphics video, made by your AI agent."></p>

<p align="center">装进 AI Agent 的一套做片技能：你说想法，它写成网页、渲染成 MP4，再照你在剪辑台里圈出的地方改。</p>

<p align="center"><a href="#快速开始-quick-start">快速开始</a> · <a href="#剪辑台-studio">剪辑台</a> · <a href="docs/install.md">安装说明</a> · <a href="CHANGELOG.md">更新记录</a></p>

<details>
<summary>English</summary>

**Chiaki's-video-skill** lets an AI agent make motion-graphics video: fast-cut promos, lyric videos and openers, in 2D and three.js 3D. You describe the film; the agent writes it as a web page in which every frame is a pure function of time, renders it frame by frame to MP4 with mastered audio, and revises it from the notes you send from the Studio, a review page that runs on your own computer. The agent answers in your language; the Studio's interface and the rest of this page are in Chinese.

1. **Install it into your agent.** You need Node.js 22 or later, Python 3.10 or later, and Chrome or Edge. Clone this repository (that takes git) and run `python -X utf8 scripts/install.py --target claude` (or `codex`, or `antigravity`; on macOS and Linux, `python` may need to be `python3`). Any other agent that can run Node and Python works by reading [`SKILL.md`](SKILL.md).
2. **Say what you want.** Type `/chiaki new` and your idea; in Codex it is `$chiaki new`.
3. **Review the cut in the Studio.** Say "打开剪辑台" (open the Studio), pause, click or circle the picture, write a line, press Enter, and press "发送给 Agent" (send to agent).

</details>

## 快速开始 Quick start

需要一个装在你自己电脑上、能运行命令的 Agent 应用；电脑上还要有 Node.js 22 或更高版本、Python 3.10 或更高版本、Chrome 或 Edge，以及第 1 步用的 git。技能不收费，做片用的是 Agent 的额度。

1. **装进你的 Agent**。把这个仓库的地址发给它，请它运行下面三行，或者自己在终端里运行。这里以 Claude Code 为例，Codex 把末尾的 `claude` 换成 `codex`，Antigravity 换成 `antigravity`。

   ```bash
   git clone https://github.com/qianqiucn/Chiakis-video-skill.git
   cd Chiakis-video-skill
   python -X utf8 scripts/install.py --target claude
   ```

   macOS 和 Linux 上，`python` 可能要写成 `python3`。装完它会用英文列出电脑上还缺什么：缺 FFmpeg 和 Python 包是正常的，第 2 步里 Agent 问过你再装；缺 Node.js、Chrome 或 Edge、Python 的话，要先自己装上，见[安装说明](docs/install.md)。

2. **说你想做什么**。在 Agent 里输入 `/chiaki new` 加一句想法（Codex 里是 `$chiaki new`），比如「用这首歌做一支 30 秒的歌词 PV，暗色，衬线字」，再告诉它歌在哪个文件。

   第一次用，它先检查电脑上缺什么，问过你装哪一套依赖（做片要用的工具包）、装到哪里，再动手装。给现成的歌做片要装带人声分离的那一套，下载量大；每一套装什么、多大，见[安装说明](docs/install.md)。

   每支片开工前选一档额度（Lite、Pro、Ultra，默认 Pro）；默认档给两三个方向让你挑，再出一版 720p 的动态预演（用简单形状把节奏和运镜先排出来），你看过才出画面和成片。

3. **在剪辑台里看片、提意见**。对 Agent 说「打开剪辑台」。暂停，在画面上点一下或圈一块，写一句话按回车，再按「发送给 Agent」；它照着改，再请你看。

别的 Agent 没有安装器：把仓库放在任意位置，让它读里面的 [`SKILL.md`](SKILL.md)，能运行 Node.js 和 Python 就能用。没有 git、想三个应用一起装，或要升级、卸载、自己装依赖，见[安装说明](docs/install.md)。

如果你是被派来安装的 AI Agent：照第 1 步装好，先读安装器在 `Skill:` 那一行给出的 `SKILL.md`，再照它的第 0 步检查依赖，缺的问过用户、用 `scripts/setup_env.py` 装。完整做法在那里，本页只是入口。

## 剪辑台 Studio

剪辑台是开在你自己电脑上的一个本地网页，看片和收发批注只需要 Node.js。它不剪片子，只做三件事：播放、收批注、渲预览。改片子的是 Agent。

<p align="center"><img src="docs/studio-v2.1.webp" width="100%" alt="动图：剪辑台正在播放新工程自带的样片，点一下画面暂停，在第二张卡片上画一个圈，写下「这张黄色太跳，压一点」，按「发送给 Agent」，在确认窗里点「确认发送」，批注清单发给了正在待命的 Claude Code。"><br><sub>一次批注的全过程：暂停，圈一块，写一句，发送。</sub></p>

按播放就播：渲过的帧从缓存里放，流畅；没渲的帧由片子的网页当场画，跟不上就跳帧，声音不停。时间轴上的渲染条标出每一段的状态：绿色是渲过而且最新，黄色是渲过之后文件又改了，红色是还没渲；顶上的状态行用一句话说渲到了哪里，点它就渲。看节奏和动作，以渲过的帧为准。

Agent 改了片子，剪辑台两三秒内就知道：停着的那一帧按新版本重画，改过的那几段在后台自动重渲，渲好一段换一段。不想要自动重渲，在「详情」里关掉。

快捷键照剪辑软件的习惯：<kbd>Space</kbd> 播放，<kbd>J</kbd> <kbd>K</kbd> <kbd>L</kbd> 倒放、停、正放，<kbd>I</kbd> <kbd>O</kbd> 标一段的入点和出点，<kbd>Enter</kbd> 渲染（标了就只渲这一段），<kbd>?</kbd> 看全部快捷键。入点出点在画面下也有按钮，时间轴上的「入」「出」可以拖。

批注分三步：

1. 暂停，在画面上点一下或圈一块，写一句话，按回车保存。点一下落一个点，按住拖是画一个圈；那句话可以不写，回车照按。写完的批注带那一帧的小图，字可以再改。
2. 按「发送给 Agent」。确认窗写明发给谁、它什么时候看到、发的是什么，点「确认发送」才发出。
3. Agent 收到这份批注清单，每条批注附一张带标记的截图，都存在 Agent 为这支片建的工程文件夹的 `work/review/` 里。它逐条复述、修改，渲出新的预览再请你看。

批注栏上方写着有没有 Agent 正在待命：有，批注一发出它就收到；没有，发出后回到 Agent 那里说一句「看批注」。批注只管这一支片：里面要是提到花钱出图、删除或发布，Agent 会先在对话里问你。剪辑台自己写进工程的，只有帧缓存、你发出的清单和截图，以及工程信箱 `work/mailbox/` 里的投递记录。

目前验证到的范围：在真实对话里收到过批注的只有 Claude Code。入口也在这个工程文件夹里，Windows 上是 `打开剪辑台.cmd`，双击就开；macOS 的 `open-studio.command` 和 Linux 的 `open-studio.sh` 写好了，还没有在这两个系统上运行过。剪辑台自己的测试跑在无界面的 Chrome 里。

## 能做什么 What it makes

原创的快剪 PV 和 MV、动态歌词视频、片头和宣传片、MAD，也做复刻练习：把一支参考片逐帧拆开来学。

<p align="center"><img src="docs/examples.png" width="100%" alt="三张画面。2D：新工程自带的样片（The starter film every new project begins with.）；3D · three.js：页面里渲染的三维场景（A three.js scene rendered in the page.）；3D · glTF：载入的 glTF 模型（A glTF model, loaded and lit.）"><br><sub>仓库自带的三个示例页面，不是成片。</sub></p>

画面是 2D 动效加 three.js 3D：卡点快切、逐字的动态排版、挤出的中日英立体字、相机穿行的三维场景，三维镜头全部在页面里渲染。自带 59 套开源字体，渲染时不联网取字体，每一套适合什么片子写在[字体目录](assets/fonts/catalog.md)里。

它不做逐帧手绘，也不凭空画角色：镜头需要插画或实拍时，用你提供的，或在出图环节用你自己的出图服务生成，付费出图先经你同意。只有路径追踪才有的光（体积光、焦散、全局光照）不做。

成片是 16:9 横屏：舞台 1920×1080，24 或 30 fps。审片用 720p，成片渲 1080p 或 2K（2560×1440）；2K 要页面声明了支持才是原生绘制，否则是把 1080p 的画面放大。竖屏做不了，60 fps 没有测过。

## 制作流程 How it works

Agent 在这里当总导演：定方向，写镜头表，把活分给不同的工种。它不给自己的片子打分，评分交给没参与制作的独立评审。完整流程有 13 步，中间设了关口：出图之前先给你看动态预演，交付之前还要过独立评分和终检。

额度分 Lite、Pro、Ultra 三档，跑的步骤由少到多：默认是 Pro，Ultra 跑满 13 步。档位越高，派出去干活的子代理越多，花的额度也越多，开工前它会用一行报出数量。

片子的每一帧只由时间决定，所以任何一帧都能单独重画，结果相同。渲染由本机的 Chrome 或 Edge 逐帧截图，再交给 FFmpeg 编码；预览和成片照约定写在工程文件夹的 `out/` 里。

交付工具 `scripts/deliver.mjs` 照一份任务文件写出 2K 母版（48 kHz / 24-bit FLAC 音轨）、投稿版（有 NVIDIA 显卡时用显卡编码，没有就自动改用软件编码，慢一些，见[安装说明](docs/install.md)）、720p 版、一张拼图和一份交付报告；音频母带做到 −14 LUFS。

手册是写给 Agent 读的：做法在 [`SKILL.md`](SKILL.md)，关口和评分标准在 [`references/quality-bar.md`](references/quality-bar.md)，剪辑台、预览和交付工具在 [`references/production.md`](references/production.md)，全部指令在 [`commands/chiaki/SKILL.md`](commands/chiaki/SKILL.md)。

## 需要什么 Requirements

- **Agent 应用**：要桌面版或命令行版的。整个技能是一个 500 多个文件的包，没有精简包，放不进限制上传文件数的入口（claude.ai 的上限是 200 个）。
- **依赖**：FFmpeg 随 Python 依赖一起装，不需要 `npm install`。Blender 可选，只在自己建模时用，装法见 [`docs/blender-mcp.md`](docs/blender-mcp.md)。首次安装的模拟只在 Windows 上做过；macOS 和 Linux 的代码写了，没有运行记录。
- **API key**：全部可选。只有外部出图、部分素材站这类可选服务，才用到你自己的 key。

## 新版变化 What is new

2.1.0（2026-12-05）：

- **剪辑台改版**：画面和批注占主屏，入点出点有按钮、能在时间轴上拖，批注带小图、能改字；镜头信息和文件位置收进「详情」，按「?」看快捷键。
- **改了就自动重渲**：Agent 改完片子，改过的那几段在后台自己重渲，不用再按「渲染」。
- **交付只用 `scripts/deliver.mjs`**：2K 母版、投稿版、720p 版，没有 1080p；没有 NVIDIA 显卡时自动改用软件编码。
- **需求表去掉了**：开新片直接用一段话说要求；跑不起来的 `demo3d` 示例也删了。

升级：在克隆的仓库里运行 `git pull`，再把同一行安装命令运行一次。安装目录会整个清空重写，依赖装在它里面的要再装一次，见[安装说明](docs/install.md)。

从 1.x 升级，还有三件事不一样：

- **精简包取消了**。只有一个完整包，`pack_skill.py --lite` 不再可用；原先把精简包上传到 claude.ai 用的，要改成装在本机的 Agent 里。
- **Blender 不再渲染镜头**。原先由 Blender 出镜头的那个引擎模式取消了，Blender 只用来建模。
- **旧工程不会被改动**。它继续用自己那份引擎和 three.js；把工程里的 three.js 整个换成 r187 之后，粗糙表面、反射和玻璃的样子会有差别，工程自己的三维代码也可能要改，见[安装说明](docs/install.md)的「旧工程」一节。

要在剪辑台里打开旧工程，对 Agent 说「打开剪辑台」，它会先补上入口；也可以自己在仓库根目录运行下面这一行（`<project>` 换成旧工程的文件夹，`--agent` 后面写你用的应用），它只添加入口、`studio.json` 和 `work/review/README.md`。旧工程在剪辑台里打开、用新工具渲染，都还没有实测过。

```bash
node scripts/new_project.mjs <project> --launcher-only --agent "Claude Code"
```

1.7.0 起每一版的记录在 [`CHANGELOG.md`](CHANGELOG.md)。

## 许可与致谢 License

本仓库自己的文档、模板、工作流和脚本以 [MIT 许可](LICENSE)发布。随包的第三方部分各自保留原许可，出处和许可见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)：

- GSAP 3.15.1：GSAP Standard「No Charge」许可（GreenSock / Webflow），免费使用，不是 MIT。three.js r187 和它自带的 glTF 加载器：MIT。
- [mg-styles-15](https://github.com/Vincentwei1021/mg-styles-15)（MIT）：音频引擎 mgaudio、风格目录，以及 CC0 的胶片颗粒、灰尘和纸纹贴图。`video-shotcraft`（Apache-2.0）：改写进手册的镜头配方。
- 59 套字体：OFL-1.1 或 Apache-2.0。示例 `gltf_demo` 里的模型来自 Poly Haven（CC0）。
- 改编了代码的：[Lemo-Opuscar](https://github.com/lemomo-ai/lemo-opuscar)（MIT）的一批动效；`scripts/vision/_l2dsam/` 来自 see-through、Segment Anything 和 HQ-SAM（Apache-2.0）。
- 只借了想法、没有复制代码的：[Motion Canvas](https://github.com/motion-canvas/motion-canvas)（MIT）的具名卡点、弧线位移、共用字形的换字和路径修剪；[reanimate](https://github.com/reanimate/reanimate)（MIT）的缓动拟合，用在 `scripts/curve_fit.py`。
