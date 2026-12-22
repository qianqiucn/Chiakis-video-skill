<p align="center"><img src="docs/r2-film.webp" width="100%" alt="样片《一个句号》：红色的句号从「一句话」后面砸下来，变成鼓面、进度头、版面里的眼、绕着「动」字转的球，最后变成播放键，旁边写着「一句话，变成片」。"></p>

<h1 align="center">Chiaki Video</h1>

<p align="center"><b>一句话，变成片。</b><br>说完那句话，句号就是播放键。</p>

<p align="center"><a href="#开始">开始</a> · <a href="#审片室">审片室</a> · <a href="#素材库">素材库</a> · <a href="docs/install.md">安装说明</a> · <a href="CHANGELOG.md">更新记录</a> · R2</p>

Chiaki Video 是给 AI Agent 用的做片技能。你说想做什么，Agent 当导演，把片子一格一格写成代码，再渲成带声音的视频。

它不靠模型去猜画面。第几格出现什么字、球走到哪、哪一声鼓落在哪一格，都写在片子里。所以字是清楚的，拍点能卡到格；哪里不对就改哪里，别处一格不动。

上面这支 12 秒的样片就是用它做的，源文件在[这里](packs/平面动画/样片/web/segments/film.js)，装好后一行命令就能放出来。

<details>
<summary><b>English</b></summary>

**One sentence in, a film out.** Chiaki Video is a skill for AI agents. You say what you want; the agent directs it, writes the film as code frame by frame, and renders it to a video with sound.

Nothing is guessed by an image model. Which word appears on which frame, where the ball is, which drum hit lands where: it is all written down. Type stays sharp, cuts land on the beat, and a change to one place leaves every other frame as it was.

1. **Install.** You need Node.js 22+, Python 3.10+ and Chrome or Edge. Clone this repository and run `python -X utf8 scripts/install.py claude` (or `codex`, `antigravity`, or any folder your agent reads skills from).
2. **Try the sample.** `python -X utf8 scripts/cut.py demo ../my-first-film` puts the 12-second film above into a folder; the command prints how to play and render it.
3. **Say your sentence.** Start a new conversation: "Make a 20-second opener for this song, black and white, one red accent."
4. **Review.** Ask for the review room (审片室), pause, circle what is wrong, write a line, send it. The agent gets your note with a marked-up picture of that frame.

Output is 16:9 at 24 fps: a 720p preview and a 2560×1440 master. 140 transparent overlays (transitions, light, textures) download on demand under CC BY 4.0. One agent can do the whole film, or two can share it. The manuals and the review room are in Chinese; the agent will talk to you in your language. Tested end to end on Windows only.

</details>

## 开始

电脑上要有 Node.js 22 以上、Python 3.10 以上、Chrome 或 Edge，还要一个能在本机运行命令的 Agent。

**1. 装进你的 Agent。** 把这个仓库的地址发给它，让它装；或者自己运行：

```bash
git clone https://github.com/qianqiucn/Chiakis-video-skill.git
cd Chiakis-video-skill
python -X utf8 scripts/install.py claude
```

末尾换成 `codex` 或 `antigravity` 就装到那边，别的 Agent 写它放技能的文件夹。装完会列出这台电脑还缺什么、去哪装。

**2. 先放一遍样片。** 能放、能渲，就说明齐了。

```bash
python -X utf8 scripts/cut.py demo ../样片
python -X utf8 scripts/cut.py studio ../样片
python -X utf8 scripts/cut.py preview ../样片 样片
```

**3. 说你那句话。** 新开一个对话，直接说：

> 用这首歌做一支 20 秒的片头，黑白，只用一种红。

> 把这段历史讲成一分钟的短片，给完全不懂的人看。

> 照着这支参考片学，做一支我自己的。

它会先问几件只有你能定的事，比如用哪首歌、谁来做，别的自己拿主意。

## 一句话怎么变成片

<p align="center"><img src="docs/r2-how.png" width="100%" alt="一句话后面的红色句号甩出一条弧线，经过六站：选案、拍板、粗样、加料、复看、出片，停在播放键上。选案由你挑，粗样要你点头，出片以后你圈着改。"></p>

你出现三次：挑方向，看粗样点头，看成片圈着改。粗样是形状和临时材质配真音轨，从头能播到尾；你点头之前，它不出精图，也不花你的出图费用。

片子是一个网页，每一格的画面只由时间决定。同一格渲多少次都一样，改完只重渲动过的那一段。

## 审片室

<p align="center"><img src="docs/r2-room.webp" width="100%" alt="录屏：审片室里放着样片，停在「动」字那一格，圈住这个字，写下「这个字再大一圈，红球甩快点」，点「发送给 Agent」，确认以后发给了正在待命的 Claude Code。"></p>

暂停，圈一块，写一句，发给 Agent。它收到的是帧号、位置、你那句话，还有一张画了圈的截图。

审片室是开在你自己电脑上的网页。时间轴上绿色是渲好的，黄色是改过要重渲的，红色是还没渲；Agent 一改片子，改过的那段自己在后台重渲。对 Agent 说「打开审片室」，或者双击工程里的「打开审片室」。

## 素材库

<p align="center"><img src="docs/r2-library.webp" width="100%" alt="24 件素材同时在动：网点、菱形开口、光丝、旋转方井、玻璃瓶里的星台、弧形木条、方环碎开。"></p>

140 件自制的透明素材：转场、标题底板、光效、纹理、版面件、前景物件。分成 8 包，一共 2.6 GB，用到哪包下哪包。Agent 会先查库，要下载时先告诉你多大，你同意了才下。

```bash
python -X utf8 scripts/library.py list                      # 有哪些包，多大
python -X utf8 scripts/library.py get mg --yes              # 下图形转场那一包
python -X utf8 scripts/library.py find "横着推走旧画面"       # 按你想要的效果找
```

素材用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，可以商用，署名 Chiaki。不用这个技能的人也能在[发布页](https://github.com/qianqiucn/Chiakis-video-skill/releases/tag/library)单独下载。没装素材库也能做片，Agent 会自己画。

## 做哪几种片

| 片种 | 是什么 |
|---|---|
| **平面动画** | 片头、海报入场、版式和文字的动态图形 |
| **概念短片** | 没有情节，一个念头从头推到底 |
| **讲事短片** | 讲一件事、一段历史、一个知识，外行也看得懂 |
| **MV** | 歌词 PV、卡点快剪 |
| **复刻** | 对着参考片一格一格学，再用到自己的片里 |

每一种是一个文件夹，写着开工问什么、段落怎么排、交片前查什么。要做别的类型，照[这个格式](packs/README.md)加一包就行，不用改核心。

## 一个 Agent 做，还是两个分工

默认一个 Agent 从头做完。手边有两个，比如 Claude Code 和 Codex，也可以分工：

| 分法 | 谁做什么 |
|---|---|
| **想做分开** | 一个定方案、写分镜、验收，另一个动手做 |
| **按工种** | 只把一两样交出去，比如 3D |
| **按段落** | 各做各的段，最后由一个合起来 |

两边靠工程文件夹里的任务书交接：写清要什么、不许动什么、怎么算过，做完交回，看过画面才算数。另一个 Agent 不用装这个技能。怎么用见[分工](references/分工.md)。

## 你的习惯留在你这边

你说「以后都这样」，Agent 就记进你电脑上的 `~/.chiaki-video/`：你的要求、你的品味、默认怎么分工、素材和工具放在哪。更新技能不会动它，也不会传出去。

## 做得到，做不到

- **画面**：2D 动态图形，加上用 three.js 做的 3D。要实体质感时可以接 Blender，那个要另装。
- **成片**：16:9 横屏，24 fps。720p 预览和 2560×1440 母版，都带声音。竖屏现在做不了。
- **插画和实拍**：它不会凭空画角色。用你给的图，或者用你自己的出图服务；要花钱的都先问你。
- **声音**：Agent 听不见。它靠量波形找重拍，听着顺不顺要你来定。
- **系统**：从头到尾只在 Windows 上跑过。macOS 和 Linux 的代码写了，目前只在 Linux 上测过渲染排队那一部分。遇到问题请开 issue。
- **费用**：技能免费，花的是你自己 Agent 的额度。

## 从 2.x 过来

R2 是重新做的，不是在 2.1 上改的。原来固定的 13 步、三档额度和 `/chiaki` 指令都没有了，直接说话就行；字体改成用到再下，不再随包带 59 套。

新版装在 `chiaki-video` 这个文件夹，不会盖掉旧的 `chiakis-video-skill`。两份都在时 Agent 可能认错，安装脚本会告诉你旧的在哪，不用了就挪走。旧工程用的是自己那份引擎，不受影响。

旧版留在 [v2.1.1](https://github.com/qianqiucn/Chiakis-video-skill/tree/v2.1.1)，里面修好了 Claude Code 装不上三个子代理的问题，谢谢 [@MuXiaCol](https://github.com/MuXiaCol) 报出来并给了补丁。

## 许可

代码、文档和样片用 [MIT](LICENSE)，素材库用 CC BY 4.0。随包带的 three.js、GSAP，还有改写自 [mg-styles-15](https://github.com/Vincentwei1021/mg-styles-15)、[video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft)、[Lemo-Opuscar](https://github.com/lemomo-ai/lemo-opuscar) 的部分，各自保留原来的许可，见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。
