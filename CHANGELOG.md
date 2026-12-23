# 更新记录 Changelog

每一版改了什么，最新的在最上面。`v1.7.0` 之前的版本没有打标签，只留在提交记录里。

## R2 修复 (2026-12-23)

- 开工要问的问题回来了。上一版（R2 整理）把筛选条件写反，五种片只剩 0 到 1 条：片种自己的问题、谁来做、看哪几关、尺子片、发布限制都被去掉了。现在片种包的问题一条不少，分工没定才问，只去掉和片种包重复的歌曲、尺子片。用上一版开的工程，把《本片要求》里「先问用户」那一节补问一遍；重新运行 `spec.py` 会另存一份新的，不盖你改过的。
- 加了 `scripts/test_spec.py`：每种片真的生成一份《本片要求》，查该问的都在、不重复。

## R2 整理 (2026-12-22)

没有新功能。把说明从头读了一遍，又装成第一次用的人走了一遍，修掉会卡住人的地方，同一件事只留一个说法。

**修好的**

- `media_lib.py`、`assets3d.py`（找实拍、纹理、3D 模型）以前一运行就报错，现在能用了。
- 读字检查 `readcheck.mjs` 现在真的查字有多大：必读的字不到画高 6%、标签不到 4% 会报出来。画在画布上的字用 `T3.read(…)` 报一声，也能查到；以前这两样都会漏过去。
- 只用 pip 装 FFmpeg 的电脑，审片室以前读不到预览，现在能找到了。
- 从快捷链接（目录联接、符号链接）里运行时，动效检查和审片室信箱以前什么也不做、还当成功，现在照常运行。
- 成片检查 `cut.py review` 以前视频路径写错也说通过，现在会说找不到。
- 深度图打包以前指向一个不在包里的脚本，现在 `depth.py --tex` 直接做。

**更好用**

- 片种写错、工程已经存在、文件夹不是工程、没装 Node.js、找不到浏览器、声轨不在，都会用一句话说清楚该怎么办，不再甩一屏报错。
- `timeline.js` 没写声轨时直接出无声的，不报错。
- 新工程的 `film.js` 写明了去哪看段落怎么写、照哪份范例。
- 「以后都这样」记下的要求，格式不对会提醒；以前会悄悄丢掉。
- 开工时多问一句：有没有想追上的片子，后面几关都拿它并排比。成片只有 16:9 横屏，也在开头就说清。
- 安装时应用名打错会提醒，不会装到一个没人读的文件夹里。
- macOS 上也找 Edge，Linux 多认几种 Chrome 和 Chromium。这两个系统还没有真机跑过。

**说法理顺**

- 停下来给人读的时候，画面可以很静，总留一样东西在动。以前几页一处说能全停，一处说不能。
- 先让每段都有画面，再一段一段加料。以前入口页的标题和正文是反的。
- 平面下限、速度、分镜每行填什么，各留一处写全，别处指过去。
- 素材编号写全包名，如 `light/104`；取件命令、怎么按格播放、密钥放哪都补齐了。
- 删掉没有来历的旧话、不存在的页名，和镜头手册、十五种媒介里外人看不懂的标记和例子。

## R2 (2026-12-21)

重新做的一版。一句话，变成片。

- **换了做法**：固定的 13 步、Lite／Pro／Ultra 三档和 `/chiaki` 指令都去掉了。说一句话就开片，你只在挑方向、看粗样、看成片时出现。
- **片种包**：平面动画、概念短片、讲事短片、MV、复刻，各是一个文件夹；自己加一种不用改核心。
- **素材库**：140 件透明素材，8 包，按想要的效果搜，用到哪包下哪包，下完核对校验值。
- **两个 Agent 分工**：可以一个从头做完，也可以两个分工，靠工程里的任务书交接、验收、退回。
- **每一镜的平面、转场、画面处理、运镜**都有自己的一页做法，配现成的函数。
- **个人档**：你的要求、品味、默认分工留在 `~/.chiaki-video/`，更新不会动。
- **审片室**：多了画笔、箭头、矩形和平面层的开关。
- **样片**：`cut.py demo` 放出 12 秒的《一个句号》，顺便看环境齐不齐。
- 渲染排队在 macOS 和 Linux 上也能用；内存门槛按机器大小算。
- 字体不再随包带，用到再从 Google Fonts 这类开源库下。

2.x 停在 [v2.1.1](https://github.com/qianqiucn/Chiakis-video-skill/tree/v2.1.1)。

## v2.1.1 (2026-12-21)

- 修复：装到 Claude Code 时漏了三个子代理，工具名也对不上（[#1](https://github.com/qianqiucn/Chiakis-video-skill/issues/1)，补丁来自 @MuXiaCol）。

## v2.1.0 (2026-12-05)

剪辑台改版成「审片室」，Agent 改了片子画面自己跟上；技能里前后说法不一的地方理顺

- **剪辑台改版（`scripts/studio/ui/`）**：
  - 画面和批注占主屏；画面下的播放控制都带字，入点、出点、循环、速度（最高 2×）、渲染各有按钮；时间轴上的「入」「出」可以拖，入点到出点之外压暗，时间轴顶上写着这一段从哪到哪、多长。
  - 时间轴改成一条条有名字的轨道：渲染条加粗、段里写着「已渲好 / 改过，要重渲 / 没渲」；批注在标尺上带编号，点一下跳过去；底部一条全片缩略条，拖动它换一段看。
  - 批注卡片带那一帧的小图和标记，能改字也能删；「在这一帧写一条」直接从画面中间起一条。发送确认窗里每条批注也带小图，原文收在「看发出去的原文」里。
  - 镜头数据、渲染数字和文件位置收进「详情」；按「?」看全部快捷键；顶上那条状态本身就是按钮，点一下渲它说的那一段。
  - 外行看不懂的词换成大白话，比如「现算这一帧」改叫「停下时一律用成片画质」（G）。
- **改了就自动重渲**：Agent 改完片子的文件，剪辑台等文件停下两三秒，就在后台把改动前渲过的帧（黄的）从播放头往后重渲，渲好一段换一段；没渲过的（红的）还是按「渲染」。手动停了就等下一次改动；「详情」里可以关。服务器的渲染请求多了 `stale: true`，只渲改动前渲过的帧。
- **交付以 `scripts/deliver.mjs` 为准**：第 13 步、`/chiaki deliver`、Gate B2 和 house-style 都改成它那一套（2K 母版带 FLAC、投稿版、720p 手机版、拼图和交付报告），不再写 1080p 网页版。
- **没有 NVIDIA 显卡也能出片**：`render_fast.mjs` 和 `deliver.mjs` 先拿 NVIDIA 编码器试编一帧，能用才用，不能用就自动改用 FFmpeg 自带的软件编码（投稿版用 libx265 编两遍），出的文件一样，慢一些；`--cpu` 强制走软件编码，交付报告里写着用了哪种。没有 N 卡这件事是在有 N 卡的机器上把显卡藏起来模拟的。
- **说法理顺**：
  - 去掉需求表 `docs/PROMPT_TEMPLATE.md`：里面有工具做不到的选项（竖屏、60 fps），还要求 13 步全部拉满、要 Agent 报总时间。开新片直接用一段话说要求，Agent 会问还缺什么；开工前报的是每条线要跑到的过关线，不报时间。
  - `setup_env.py` 的 `3d` 档装的包和 `2d` 一样，这下文字也这么写了：选 `3d` 只是多问 Blender 路径、3D 素材目录和 Blender MCP 接线（`--blender`、`--assets3d`、`--wire-mcp`，哪一档都能用）。
  - 评分表统一叫 `work/score_<任务>.md`（`polish_rerender.py` 本来就这么写）。
  - Windows 剪辑台入口要 Node.js 22，和其他地方一致（原来只拦 18 以下）。
- **工具**：`pack_skill.py -h` / `--help` 打印用法；别的以 `-` 开头的参数一律拒绝，什么也不写（以前 `--help` 会被当成文件名，打出一个 80 MB、名叫 `--help` 的包）。
- **删掉跑不起来的示例** `assets/examples/demo3d/`（它加载的文件不在自己的文件夹里）。
- **README** 的剪辑台动图换成新界面。

## v2.0.0 (2026-12-04)

剪辑台：像剪辑软件一样看片、批注、发给 Agent + 真 2K 与一条命令交付 + three.js 渲染、Blender 只建模

- **剪辑台（`scripts/studio/`，每个工程自带入口）**：
  - `node scripts/new_project.mjs <工程> --name <片名> --agent "<你的应用>"` 建工程时放一个 `打开剪辑台.cmd`（Mac / Linux 是 `open-studio.command` / `open-studio.sh`，写好了，还没有在这两个系统上运行过），双击就在浏览器里打开这部片。
  - **播放照剪辑软件的逻辑**：按播放就播。渲过的帧走帧缓存，流畅；没渲的帧由片子的网页当场算，声音照常走，算不过来就丢帧。时间轴上有一条渲染条：绿 = 渲过且最新，黄 = 渲过、之后文件改过，红 = 没渲。按「渲染」（回车）就在剪辑台里渲，渲一帧亮一帧。
  - **快捷键**：J / K / L 倒放、停、正放（再按一次 2×、4×），I / O 入点出点，回车只渲入点到出点，Ctrl+L 循环，= / − / \ 缩放时间轴。
  - **播放时 3D 画面用预览画质**：用了 `lib/film3d.js` 的片子，当场算的帧走库自带的预览模式（不算环境光遮蔽、子帧更少），停下来那一帧按成片画质重画；渲出来的帧永远是成片画质。
  - **批注**：暂停后点画面落点、拖动画圈、写一句话；「发送给 Agent」先弹确认窗，写明发给谁、对方什么时候看到。
  - **每条批注附一张截图**：那一帧现在的画面，上面画着红圈或红点和编号，存在工程的 `work/review/` 里，清单里列着路径；没渲过的帧确认后先渲出来。
- **通用信箱（`scripts/studio/mailbox.mjs`）**：批注走工程文件夹里的文件，只要 Node.js，哪个 Agent 都能收。Agent 一开工就在后台 `wait`，用户一点发送它就拿到清单；不能被叫醒的宿主用 `open` + `check`。新指令 `/chiaki studio`、`/chiaki notes`。
- **镜头表是数据（`shots.js`、`scripts/shots_check.mjs`）**：页面、工具和剪辑台读同一份。新工程里放的是模板样例，带 `"sample": true` 标记，剪辑台不把它当成片子的镜头，`shots_check` 不放行；镜头有了帧号就写进真表。
- **真 2K（`T3_CONFIG.rsAware`）**：页面声明后按 `?rs=` 原生放大渲染，不再是截图放大；`scripts/native_check.mjs` 逐帧核对。
- **一条命令交付（`scripts/deliver.mjs`）**：照一份 `deliver.json` 一次出齐 2K 母版、投稿版（HEVC）、720p 手机版和交付报告；`scripts/preview.mjs` 出带声音的 720p 预览；`scripts/share/make_review.py` 出手机上能批注的审片页。
- **三维：three.js 渲染，Blender 只建模（`references/3d.md`）**：
  - 模板自带的 three.js 升到 r187；三维镜头全部在页面里渲，Blender 只建模（导出 glb 给页面用）。
  - `lib/film3d.js`：固定种子的子帧累积（抗锯齿、景深、180° 快门）、舞台锁定的辉光、环境光遮蔽，一个页面一个 WebGL 上下文。`lib/card3d.js` 把 2D 抠图卡片立进 3D 场景，`lib/project3d.js` 做相机投影，`lib/relief3d.js` 做插画浮雕的环绕和升降（`scripts/relief_page.mjs`）。
  - 3D 世界交付前过空间检查：不穿模、不悬空、不粘在镜头上、模型按真实尺寸（`scripts/spatial_check.mjs`，`3d.md` §5h）。
- **运镜和节奏（`references/style-grammar.md`、`benchmark-quality.md`）**：
  - 3D 相机带着动量：一台一直在飞的相机，每个镜头快–慢–快，切点前后的速度接得上。
  - 画面的能量逐段跟着音乐走；大转场要有一样东西穿过切点；冲击用亮度跳变，不用整帧闪白。
- **审片（`references/quality-bar.md`）**：
  - 3D 镜头单独过一遍物理检查（逐帧看穿模、悬空、尺寸）；每个转场先逐帧看，再放回片子里按原速看。
  - 亮度变化按 16×9 的格子量，不看整帧平均；屏幕上的每个字逐条核对（`scripts/text_audit.mjs`）。
  - 评分员先盲评：只给成片和测量数据。讲事件或知识的片加一问：完全不懂的人看得懂发生了什么吗。
- **平面设计（`references/graphic-design.md`）**：信息密度看画面里真东西有多少，不看标注条数；每个镜头至少一条手机上读得清的主标注；讲事件的片另有一层大白话。
- **分工与护栏**：`agents/` 的三个子智能体定义（writer / builder / reviewer）回来了；`hooks/chiaki_guard.py` 认得出蜂群工人（这两样只装给 Antigravity）；工期不再设时间盒，做到过关线为止。
- **安装与打包**：
  - `scripts/tools/first_install_sim.py` 模拟一台只有 Node 和 Python 的新机器走一遍安装；据此修了三处：包里带上 `/chiaki` 指令文件、装好的环境记在 `~/.chiaki-studio/env.json`、没装 Node 时入口用白话提示。
  - **不再出精简包**（`pack_skill.py --lite` 已去掉）：现在只有一个完整包，500 多个文件，超过了 claude.ai 这类上传平台 200 个文件的上限，传不上去；请装在本机的 Agent 里用。
  - 完整包与仓库内容一致（不再带本机字体缓存）；仓库加了 `.gitattributes`，文本文件一律 LF。

## v1.13.0 (2026-11-30)

页面设计成套 + 3D 当主角的打光和黑位 + 量片工具能量「样子」

- **页面设计（`references/graphic-design.md`、`house-style.md`）**：
  - §3 改为「一个色相家族，其余是中性色」：饱和色只占画面一小部分（实测 0.2–5%）；人物画在同一套配色里；需要很多颜色的页面，把颜色放在小标记和细线上。
  - 新增 §9「页面系统」：一部片里设计过的页面当一本刊物来排。
    - 先画一次页面网格，同一组页面共用整套页眉（标题字和颜色、页码、日期格式、角标）；
    - 每页一个主角元素，比下一级大至少 3 倍；对比分三级（3:1、7:1、≥ 12:1）；
    - 一种标题字配一种正文字，页面用片中世界的材料来做；
    - 每页要么暗底要么亮底；人物和字共享纵深；数据放进同尺寸的重复模块；两三个小标记每页不变地出现。
  - `house-style.md` 加了字号下限：1080p 下要读的字不小于画面高的 6%，标签不小于 4%；字要么能读，要么明显是纹理，不能半清不楚。
  - `house-style.md` 加了品牌 logo 的用法：用官方文件，形状、比例和颜色都不改；一页放很多家时统一成一个颜色。
- **3D 当主角（`references/3d.md` §2、§5f，`house-style.md`）**：
  - 会转、会拆、会组装、会换材质的物件做页面里的真 3D；浮雕只能推拉，只留给静止物件。
  - 每部片至少有一个「3D 物件本身就是点子」的镜头，重头段落再加一条一镜到底的换材质。
  - 每镜选一种打光模式：自发光全息、素模加环境光、实景单光源入画。
  - 黑位是设计出来的：约三分之一画面接近纯黑，四角压到中心亮度的 0.1–0.4。给画面提亮黑位的调色不带进 3D。
  - 高光只给点和边：多数 3D 帧里亮度高于 220 的不到 2%。
  - 细节靠结构、道具贴花和标注，3D 镜头的边缘密度不低于 4%。
  - 3D 工程师和平面设计师的工种卡各加了一条自查。
  - 数字来自 2026-11-30 对一部 2026 年排行榜片的实测；原来「高光占 5–6%」的说法量出来不对，已改正。
- **量片工具（`scripts/film_metrics.py`）**：
  - `--look` 在 1920 宽的画面上量：边缘密度、暗角（四角比中心）、中心比上下边缘的清晰度、暗部和亮部的冷暖（Lab a*、b*）、饱和度、闪白帧和黑场帧。`--exclude-box` 扣掉的区域（比如台标）不计入。
  - `--sections a,b,…` 按时间段汇总，`--quintiles` 按全片五等分汇总。
  - 不带新开关时，输出和以前逐字节一致。
- **清理**：
  - 几处排行榜数据面板的残留说法改成了通用说法。`mg-styles.md` 那句原来指向不存在的章节。
  - `production.md` 里 3D 字形的命令改为指向 `3d.md`。

## v1.12.0 (2026-11-30)

复刻量化工具 + 逐镜样子规格 + 页面里的真 3D 模型 + 一次片头复刻的复盘

- **复刻量化（`scripts/replica_audit.py`，带 `--self-test`）**：输入左原片、右复刻的逐帧锁定对照片。
  - `audit`：逐帧量构图、颜色、亮度和运动量，并标出异常帧；
  - `sheets`：每 3 帧出一张并排图；
  - `score`：终版打分，逐镜给出结构相似度、构图相关、颜色相关、亮度差、运动量比、运动节奏相关，以及两边的黑位、高光、色度和边缘密度；
  - 水印、台标用 `--mask-cells` 扣掉；结果里记下 OpenCV 版本。不同版本解码同一条对照片，颜色相关可以差 0.03，所以一部复刻从头到尾用同一个 Python 量。
- **缓动拟合（`scripts/curve_fit.py`，带 `--self-test`）**：把追踪到的一条运动曲线（`cam_track.py` 的输出或两列 CSV）和动效库的缓动逐一对照，给出最接近的三条。
  - 同时给出判定（匹配、近似、库里没有），判定以曲线自身的抖动为底；
  - 库里没有合适的时，给出一条匀速参照线（认出匀速推）和一条拟合好的三次贝塞尔，可以直接在 `T3.EZ` 里搭；
  - 思路来自 [reanimate](https://github.com/reanimate/reanimate)（MIT），代码独立实现。
- **逐镜样子规格（`assets/workflows/look_spec.md`）**：复刻开工前，导演为每一镜写好参考帧、原片的样子、结构、运动、时机、实测数字和过关线。量的命令和参数冻结，执行方不改参数、不为刷指标改画面，最多 5 轮。
- **页面里的真 3D 模型**：
  - 内置 three.js r160 官方的 `GLTFLoader`（经脚本机械转换成 classic 脚本，`file://` 下可用），加上 `T3.three.loadGLB(url, {onReady})`。同一个地址只加载一次，模型和贴图在第一帧之前全部就绪。
  - 示例页 `assets/examples/gltf_demo`（Poly Haven 的 CC0 模型），两个进程各渲一次逐像素一致。
  - `references/3d.md` 新增 §5f：页面里真 3D 怎么做到确定、像实拍一样打光；借来的模型怎么导入；离线渲染先试渲两帧算总账；建模前先数清原片的结构和数量，倒角、贴图不低于 2K，并用剪影叠在原片上对照；卡片层只用于远景横移；同一条运镜换材质时机位不断。
- **一次排行榜片头复刻的复盘**：
  - `references/style-grammar.md` 新增 §3e，收了这支片头的手法：一条运镜里换着色器、素描过渡、抖动窗口、物件撑满画面、白纸遮罩、白场藏换景、用亮度跳变做冲击、单帧负片等；
  - Gate A2、B1、B2 各加了复刻专用的一条：逐帧审计，终版打分要和上一部复刻的终版并排比；
  - `benchmark-quality.md` §9 补了量复刻的注意事项，以及两部复刻的相似度基线；
  - `production.md` 新增「一方规划、Antigravity 执行」的分工：任务书开头写执行规矩，每条汇报都要附上问过的问题和自己做的决定，导演抽查执行方量出的数；
  - `art-pipeline.md` 补了一条：重画时选参考帧，要写明画面里哪些东西不能带进新图。
- **精简包**：不再打包 three.js 的 ESM 原版、转换工具、开发测试、`.gitignore` 和打包脚本本身，文件数保持在 200 以内。

## v1.11.0 (2026-11-29)

动效库扩到 118 个：新增 52 个能直接调用的动效 + 量片三件套 + 先做动态预演再出图 + 子智能体只用内置类型

- **动效库新增 52 个可调用动效，共 4 批（`lib/motion/` 新增 26 个模块，每个都带单元测试和演示页，有像素测试的在真 Chrome 里跑，GPU 和 CPU 都过；`references/motion-library.md` 现在 118 个编号，其中 74 个有代码）**：
  - **按拍点和路径走**：`time.cue` 按名字取拍点；`move.arc` 走弯路径的长距离甩动；`move.spring` 按弹簧参数精确落地；`move.track` 平滑穿过多个关键点；`type.glyphs` 换字时保留两边共有的字；`type.flap` 翻板换字。
  - **画出来、写出来、点亮出来**：`fx.sheen` 只照亮主角本身的扫光；`fx.grow` 线稿一笔笔长出来、色块从几个点晕开；`trans.ink` 从墨渍里长出下一镜（从文字说明升级成代码）；`type.write` 沿字形骨架手写；`type.neon` 霓虹灯管和灯泡字（骨架由 `scripts/glyph_skeleton.py` 生成）。
  - **水墨歌词 PV 一组**：`trans.brush` 干笔宽笔触擦除；`trans.ripple` 水波转场；`fx.swirl` 漩涡；`fx.lens-warp` 1 帧鱼眼出镜；`her.eye-open` 20–30 帧分层慢睁眼，上眼皮真的抬起来；`type.lyric-box` 设计过的歌词框，负责换句、翻黑白、隐藏和两种进场；`fx.kaleido` 两面镜万花筒隧道。
  - **从 [Lemo-Opuscar](https://github.com/lemomo-ai/lemo-opuscar)（MIT）移植的 35 个**：
    - 快切字卡、单色反相冲击、数字乱码逐位锁定、双时钟定格、两骨 IK、贯穿全片的一条线、纸上相机、注视滞后、棘轮式量程重缩放；
    - 点拉和网点擦除、分版套色、刮板、多格合一、画中画推入、Bayer 点阵溶解、中轴门缝、换色波；
    - 分层泛光（带人物剪影遮挡）、赛璐璐冲击帧、水墨三层笔触、剪纸毛边、孔版印刷、蜡笔抗水、金箔扫光、线条沸腾；
    - three.js 环境图扫光、景深（透明前景补写深度）、自写的屏幕空间接触阴影、3D 换色波、线稿描边，以及粒子守恒变形、目标锁定、素材变速、CRT 和录像带效果。
    - 版权和许可全文见 `THIRD_PARTY_NOTICES.md`。
- **量片三件套（`scripts/film_metrics.py`、`cam_track.py`、`mirror_axes.py`，都带 `--self-test`）**：
  - 参考片和成片逐镜对比运动量、镜头位移、带动量进切点的比例、Lab 色度、高光和实黑占比；
  - 把一镜的整帧镜头运动解成 `T3.mv.track` 关键帧；数万花筒和对称效果有几面镜子。
  - `references/benchmark-quality.md` §9 写了量片注意事项：一律连续解码；自动切点表不能直接信；左右对照要逐帧锁定；追踪曲线要对着画面看。
- **先做动态预演再出图**：每个新镜头先用平面形状和简模配真音轨，把时间、运镜、转场和字做对，过了 Gate A2 再出画。Gate A2 新增运动量和复刻结构两项实测，Gate B1 新增画面实测。
- **运动和画面的规矩**（`references/house-style.md`、`style-grammar.md`）：
  - 每个镜头都动，但动要有来由；大动量带快门拖影；速度要有另一深度的东西当参照；人物和场景用同一套调色；
  - 新增 §3d「水墨歌词 PV 的手法」，约 40 条；
  - 设计过的歌词框可以跑全曲；擦除物接进下一镜才算接力；默认每秒最多 3 次整屏闪，主题性的负片频闪可以声明例外；
  - 补了几条节奏规矩：相邻两镜至少一处相反；拆开慢、合拢快；冲击时抖、闪、响落在同一帧；东西靠画出来、印出来、点亮出来，不靠淡入。
- **渲染和检查工具**：
  - WebGL 中途丢失能马上发现（`_cdp.mjs`、`snap.mjs`、`render_fast.mjs`）；
  - 文字停留检查：`T3.read` 加 `scripts/readcheck.mjs`；
  - `stem_sync.py` 的逐字时间吸附到真实起音；
  - `render_fast.mjs` 输出名不再重复 `_720p` 后缀，带 `--self-test`；
  - `pasteback.py` 遇到比例不同的改图不再压扁：带 `--align` 时直接配准，不带时比例不符就报错；
  - `look_fx.js` 的 `faceGuard` 不再把暗部洗成灰。
- **子智能体只用内置类型**：去掉了 `agents/` 下的三个自定义智能体。部分宿主对自定义智能体类型按更高倍率计费，所以工作流一律用内置 `self`，人设和只读限制写进 Prompt；护栏 `hooks/chiaki_guard.py` 拦截自定义类型。

## v1.10.0 (2026-11-25)

面向 Pro 用户的「开片额度档位路由」三档工作流 `Lite` / `Pro` / `Ultra` + 4 项零损画质省额优化

- **每次开新片先问额度档位，自动匹配对应工作流（`memory.py tier` 记住上次推荐项）**：安装插件后每次执行 `/chiaki` 开新片（若首句未显式指定）都会先做 1 秒单选确认，并一行报出本档精确子代理数与 Pro / Flash 分工：
  - **`Lite` 极简省额流（省 ~85% 额度 · 4 幕仅 ~6–8 代理 · 一律 Pro，仅过渡幕可用 Flash）**：主线程直接出 2 个方向简案秒选 → 1 幕 1 全栈单画布（搭片一律 Pro，本档过渡幕可用 Flash）→ 成曲主线程脚本直出 `-14 LUFS` 母带 → 直出 V1 带声片 → 1 名物理只读 Pro 综合审片评分 → 原代理热修 1 轮 → 重渲定稿；
  - **`Pro` 均衡主力流（Pro / Plus 默认推荐 · 省 ~70–75% 额度 · 4 幕仅 ~10–14 代理 · QC 和成曲母带用 Flash，其余用 Pro）**：主线程直接出 2–3 套跨幕方向简案拍板（`0` 提案代理）→ 中长片先打穿 10–16 s 样板 → 1 幕 1 全栈单画布（`build.py`/`build.js` `tier="pro"`，真需 Blender 3D 才按幕挂 Pro 3D 师，跳过幕内 Dailies/QC）→ **合并 Stage 9 + Stage 11**（直出 V1 后 1 名物理只读 Pro 独立 7 维评委看带声片出单 → 原代理热修 1 轮 → 1 名物理只读 Flash QC 复验 → 重渲 2K FLAC）；
  - **`Ultra` 满血旗舰流（Max / Ultra）**：完整 13 步旗舰工作室（每幕 3 路盲写提案会 + 三工种分拆 + Dailies + Stage 9 三视角三复核 + Stage 11–13 独立评分与多轮精修）。
- **4 项三档通用的零损省额底盘升级**：① 每幕简报内置 **20 行浓缩工艺卡**（动效 ID 白名单 + 色板 + 帧界）替代每个子代理冷读 6 本大文档；② 精修优先 **原制作代理热修**（`send_message` / Swarm 复用上下文）替代冷启动新修改员；③ `stem_sync.py` / `motion_lint --curves` / `qa.mjs` / `visual_metrics.py` 全量本地 0 额度拦截硬伤再进 Pro 审片；④ 搭片一律 Pro，只有 `lite` 档的过渡幕可用 Flash，**同时死守底线（绝不自审、绝不跳过本地音轨/曲线硬检、完片必出偏好复盘卡）**。

## v1.9.1 (2026-11-25)

Stage 1 给完歌自动判别有无唱词 `has_vocals` + 自动复用同级 Whisper 缓存

- **`scripts/stem_sync.py` 自动判定 `vocal_song` vs `instrumental`**：拿到任何外部音乐文件，Stage 1 第一件事统一先跑 `stem_sync.py`——拆轨后自动检测 `vocals.wav` 有效活跃时长/占比与峰值，**检出人声**则走双轨分离卡鼓+卡字；**若为纯器乐**（`has_vocals: false`）则自动跳过空干声切片、声谱图与 Whisper，直接切纯音乐鼓点模式，零误判也不浪费时间；同步支持 `CHIAKI_WHISPER_MODELS` 及自动探测 `<model-dir>/../whisper_models` 复用本地权重。

## v1.9.0 (2026-11-25)

Stage 1 人音双轨分离卡点引擎 `scripts/stem_sync.py` + 安装器内置分人声与逐字对齐依赖

- **新增 `scripts/stem_sync.py`（Stage 1 开剪前先分人声与伴奏，双轨分别锁鼓点与歌词）**：
  - **一刀分离、双倍精度**：自动调用本地 **`audio-separator`**（默认 SOTA `vocals_mel_band_roformer.ckpt`，`--fast` 可切 60 MB 轻量 ONNX `UVR-MDX-NET-Inst_HQ_3.onnx`；亦兼容 `demucs` 与独立环境 `CHIAKI_STEM_PYTHON`）将原曲拆成 **`vocals.wav`**（纯净干人声）与 **`instrumental.wav`**（纯净伴奏）；
  - **纯伴奏精准抓鼓 + 局部 BPM 漂移检测（`kick_grid.json`）**：消除人声齿音对宽带通量的污染，自动按 30 s 窗口实测各段局部 BPM 与全局网格偏差，开剪前就抓出副歌/终副歌微速漂移（不再死套一条常量公式导致中后段脱拍）；
  - **纯干人声零污染锁字（`vocal_phrases.json` + `vocal_charts/dry_*.wav/.png` + 可选 `--whisper`）**：在绝对静音背景上提取分句起止与 `180–4500 Hz` 音节起音峰，输出干声微切片（Gemini 原生直听）与无伴奏污染声谱图（Claude/Codex）；开启 `--whisper --lyrics <txt>` 时经 FFmpeg 直喂 16 kHz float32 给 `faster-whisper`（绕过 PyAV 兼容性坑）并与干声起音峰交叉吸附，自动标出前导气口静音段。
- **依赖安装器与体检同步集成（`scripts/setup_env.py`、`scripts/doctor.py`）**：
  - `setup_env.py` 在 `2d` / `3d` / `full` 档位默认随核心依赖一起安装 **`audio-separator[gpu|cpu]` + `faster-whisper`**（自动检测 NVIDIA GPU 先装 CUDA PyTorch，支持 `--stem-models` 指定非 C 盘模型缓存、`--stem-python` 复用已有分人声环境，以及 `--no-stems` 极简跳过）；
  - `doctor.py` 新增 `Vocal/Drum Stem Sync` 体检项；`rules/AGENTS.md` §3、`SKILL.md` Stage 0/1、`commands/chiaki/SKILL.md` 与 `references/production.md` §3 全面升级为「成曲 PV 开剪前先分人声/伴奏双轨测量」。

## v1.8.3 (2026-11-25)

Gemini / AGY 专属 Swarm 总导演指挥手册 · Claude Opus 豁免

- **沉淀 Swarm 多工协同实操规范（`rules/AGENTS.md` §4 + `references/production.md` §7，仅限 Gemini / AGY 会话，Claude Opus 完全豁免）**：将实战验证有效的总导演编排方法固化为 5 条可执行纪律——
  - **大改先 `kill` 清上下文 + 精简单画布编队**：跨版本重做先 `kill` 旧编队清干净旧习惯记忆；动态歌词 PV 优先「1 幕 1 全栈强模型单画布」（并发 ≤ 5），减少幕内跨工种内耗；
  - **4 件硬基建先行 + 底座独占**：开 Swarm 前先落签字样板、总导演独占共享世界库、分幕独立预览 HTML 与 `visual_metrics.py` 尺子；工人回报音频实测帧号勘误时总导演即时同步更新共享骨架；
  - **两段门禁跨幕查重 + 纯函数预调用接缝契约**：审 `[storyboard]` 时横向比对平行幕（如副歌 1/2/终）在写第一行代码前打回撞车物件与旧模板复发；提前锁死入幕纯函数 `open.actN(ctx, f)` 提前 `8–12 f` 无副作用预调用协议，引导相邻工人点对点对齐；
  - **集中出图 + 占位零阻塞 + 验图拦截与像素级使用说明书**：严禁 Swarm 工人私调生图 API（分镜提交 `≤ 4` 张/幕清单，总导演后台出图、工人先用占位写逻辑）；不合格立即公屏截停防误用；合格交图必附 1 行朝向、安全裁切、手部尺寸上限与借位动效说明；
  - **3–6 行极简去情绪公屏风气**：`@coordinator` 看板发言只写结论、具体帧号/像素参数与下一步动作，禁用感叹号堆砌与彩虹屁，带动下游工人以实测数字回报。

## v1.8.2 (2026-11-25)

`lib/look_fx.js` 逐镜材质/印刷着色/实拍遮罩/OKLCH 走色零件库 + Gemini/AGY「零件军火库」法则

- **新增 `assets/template/lib/look_fx.js`（`T3.look.*`，零依赖纯净 Canvas 2D）**：把实拍水墨转场、逐镜材质、二次印刷着色与 OKLCH 走色沉淀为开箱即用零件——
  - **`T3.look.coat(ctx, f, { paper, grain, dust, scanline, faceGuard })`**：逐镜按需开关纸纹/颗粒/尘埃/扫描线（暗场/黑胶镜关纸纹保实黑、近景人脸可开 `faceGuard`），取代「全片硬蒙一层 `z=45` `multiply` 灰膜」；
  - **`T3.look.bakePrint(img, h)` + `T3.look.drawPrint(ctx, B, mode, opts)`（`fx.print-plate`）**：一次缓存烘焙 6 种高反差印刷处理（`screen` 60° 线网 / `dots` 双色半调网点 / `neg` 黑底负片 / `sil` 双版剪影 / `two` 错版叠印 / `key` 墨线），告别 3 分钟裸贴同一质感原图；
  - **`T3.look.lumaMatte(ctx, fromSrc, toSrc, maskImg, opts)`（`trans.luma-matte`）**：把 `media_lib.py` 下载的 4K 实拍水墨/烟雾/烧片直接变成真实亮度遮罩转场，不再只挂背景飘淡烟；
  - **`T3.look.okMix(hexA, hexB, k, hintHex, bump)`（`trans.ground-walk` 从 `Pending` 正式转正）**：切镜前 2–4 帧 OKLCH 色相顺滑走色（端点精确锁色零跳变），杜绝 RGB 线性插值发灰；
  - **`T3.look.monoSpline(keys)` + `T3.look.framed(...)`**：带 Fritsch–Carlson 单调钳制的逐字起唱样条与带自动过扫的持续微推画幅。
- **拆除文档诱导死板的旧约束 + 补齐 Gemini/AGY 第 7 条法则**：更新 `graphic-design.md` §8、`art-pipeline.md` §4、`SKILL.md` 与 `motion-library.md`（66 条 `0 FAIL / 0 NOTE`）；在 `rules/AGENTS.md` §5（**仅限 Gemini / AGY，Claude Opus 豁免**）新增「零件军火库思维」——不服务母题的工具主动弃用是加分项、实拍素材优先当因果遮罩用、高速运镜调用真时间快门 `T3.blur.shutter` 禁画假速度线；`scripts/visual_metrics.py` 同步补齐无 `ffprobe` 时的 24/30 fps 自动探测。

## v1.8.1 (2026-11-25)

Gemini / AGY 宿主专属导演与审美纪律 + 像素/运动波形量化体检 + Canvas 文本报错拦截

- **Gemini / Antigravity（AGY）专属 6 条导演与审美护栏（`rules/AGENTS.md` §5 · Claude Opus 完全豁免）**：仅面向 Gemini 系列模型与 AGY 默认会话补齐工程与审美防呆——① > 30 s 中长片强制先打穿 **10–16 s Gate A 黄金样板**再铺全片；② Swarm 开工前先落共享视觉着色/世界坐标引擎，工人须先交「因为…所以…」因果分镜 + 相邻三换矩阵再写代码；③ 锁 1 根单核视觉物理主线，严禁对工具箱集邮打卡或四角堆静态装饰；④ 动态歌词 PV 允许单幕单画布融合「世界物件 + 文字」，禁用凭空 `alpha → 0` 淡出；⑤ 验图走五指/地标/透明黑块挑错清单；⑥ 汇报只写事实与实测数字，禁用「完美/彻底/100%」等乐观自夸词。
- **像素与运动密度量化体检（`scripts/visual_metrics.py`）**：零额外依赖（`ffmpeg` + `numpy` + `Pillow`），一键输出饱和度均值 `sat_mean`（防发灰褪色）、实黑占比 `true_black_pct`（仅统计全通道低亮真黑、不误算高饱蓝/红）、逐帧运动 `MAD` 均值与 `still_ratio`、> 2.0 s 低动量停留告警，以及纯 Pillow 生成的 `motion_wave.png` 波形图（支持 `--ref` 双轨对标）。
- **Canvas `NaN`/`undefined` 文本审计升级（`scripts/qa.mjs`）**：Stage 2 文本巡检同时拦截 DOM 文本节点与 Canvas `fillText` / `strokeText`，根治画布内隐蔽的 `MASTER BPM: undefined` / `-0NaN` 漏网问题。

## v1.8.0 (2026-11-24)

双 3D 旗舰架构：Three.js 风格化 3D 字/场景工具链 × Blender 电影级 3D + 完片强制偏好复盘卡

- **离线内置 Three.js r160（MIT）+ `lib/three_kit.js` 风格化图形 3D 工具箱**：单一共享 `WebGLRenderer`（`NoToneMapping` + `SRGBColorSpace` 零色偏、不爆 Chrome 上下文），完整提供 8 大 2D 原生质感 3D 原语 —— **`extrudeText`**（`flat`/`toon`+黑描边/`glass`/`wire` 真 3D 立体字）、**`textRing`**（角色 Z 夹心 `drawBack`/`drawFront` 360° 歌词环，自动测宽防叠字）、**`textCorridor`**（3D 歌词海报走廊，内置 `maxWidth` 防越界）、**`prismOverlay`**（实时色散玻璃棱镜折穿 2D 画面）、**`louverTransition`**（`z=60` 真透视 3D 百叶窗翻转转场）、**`field`**（风格化 3D 地平线网格与建筑方柱）、**`relief`**（免 Blender GPU 深度浮雕）与 **`stage`**（2D 抠图真 Z 舞台），并全部注册进 `references/motion-library.md`（64 条 `0 FAIL / 0 NOTE`）。
- **离线中/日/英真 3D 矢量字形提取（`scripts/fonts.py glyph3d`）**：基于 `fontTools` + `skia-pathops` 仅抽取本片用到的标题/歌词字符并自动合并可变字重笔画，生成 4–60 KB 离线 `assets/fonts/glyph3d.js`（比 15 MB 传统 Three.js 字体 JSON 小千倍以上），`lib/three_kit.js` 自动判定 TTF/OTF 环绕方向保证中文字内孔（如「星」「破」「晓」）零反转。
- **双 3D 旗舰自由选择（`docs/PROMPT_TEMPLATE.md`、`references/3d.md` §5e、`house-style.md`、`crafts.md`）**：明确 Three.js（2D 原生风格化图形/文字/棱镜/转场 3D）与 Blender（写实/光影/光学景深/实景搭景/相机投影 3D）并列旗舰硬指标，**即便是已安装 Blender 的用户默认「全能双 3D 旗舰」也会让两套引擎同片共演**；支持 GPU（实测 1080p 24fps 实时输出）与 `CHIAKI_CPU=1` 无独显软渲染兜底。
- **Gate B2 强制「完片偏好复盘卡」（`scripts/memory.py draft-card`）**：针对真实用户反馈「做完片后未主动询问审美偏好」，新增 `memory.py draft-card` 子命令并将其写入 `quality-bar.md` Gate B2 第 6 项、`rules/AGENTS.md` 阶段 5、`commands/chiaki/SKILL.md` 与 `SKILL.md` Stage 13 —— 只要记忆模式不是 `off`/`readonly`，每次终片交付末尾**强制附上 10 秒 3 问「🧠 下支片想怎么更合你胃口？」偏好提问与候选记忆卡**。

## v1.7.1 (2026-11-24)

长序列渲染防卡死 & 质检提速 + 评审防截断 + Antigravity Swarm 混合编排

- **渲染与 CDP 防停滞内核（`scripts/_cdp.mjs`、`scripts/render_fast.mjs`）**：给 CDP 全链路补上超时/断连立即失败与双 `rAF` 兜底；新增分 worker 实时阶段心跳、单帧超时自动重启 Chrome 并回落软件绘制、无进度看门狗（`--stall-timeout`）自动释放队列槽位、`.part.mp4` 原子落盘防毁旧片，以及 **`--patch-frames` / `--encode-only`** 局部重渲免全片重导出。
- **质检秒级提速与增量落盘（`scripts/qa.mjs`）**：移除文本审计阶段冗余的 120 次全屏截屏改用纯 `seekOnly`，拆成 5 个带计时日志阶段并逐阶段增量刷写 `qa_report.txt` + `qa_state.json`，彻底解决长序列 500s 超时与丢指标问题。
- **独立评审防截断 / 503 恢复（`score_brief.md`、`polish_rerender`）**：结构化 7 维 JSON 评分块 + `Verdict` 前置回复顶部，末尾强制 `<!-- SCORE_COMPLETE -->`，按 `taskId` 拆分落盘 `work/score_<id>.json/.md`，缺失维度或遭截断时显式标 `INCOMPLETE_REVIEW` 阻断误通过。
- **零缺包音频导出 & 工具防呆（`mgaudio`、`snap_clean.mjs`、`look.py`、`doctor.py`）**：`mgaudio` 内置纯 `scipy` BS.1770-4 LUFS 与纯 Pillow 声谱图兜底（缺 `pyloudnorm`/`matplotlib` 亦不中断导出，并补全 `requirements.txt`）；`snap_clean.mjs` 兼容单帧/帧列表与 `--fps` 并附三模式示例；修复 `look.py video` 缺失 `import glob`；`doctor.py` 清晰区分 `[REQ]` / `[OPT]`；新增 **Antigravity Swarm（`/teamwork`）混合编排规范与钩子护栏**及全宿主审片能力声明。

## v1.7.0 (2026-11-24)

工作室自迭代记忆 + 在线免 Key 质感/实拍素材库 + 19 类二次元部位 2K 精拆

- **外置自迭代记忆系统（`scripts/memory.py`）**：默认存 `~/.chiaki-studio/`（独立于 Skill 仓库、升级永不丢失且三端共享），支持四态开关 **`ask` / `auto` / `readonly` / `off`** 与 `/chiaki memory`，沉淀长期审美偏好、去重避坑规矩（复发 `hits >= 2` 自动标星提示升级 Skill 本体）与作品履历（提案会跨片防撞型）；`docs/PROMPT_TEMPLATE.md` 同步新增**自查精修轮数**（0 / 1 / 2+ 轮）与**自迭代记忆开关**。
- **在线免 Key 质感层 & 实拍素材库（`scripts/media_lib.py`）**：装上即可免 Key 自动搜索挑拣并下载 **ambientCG（2,000+ CC0 2K 纸纹/划痕/表面瑕疵）+ Poly Haven（870+ CC0 质感贴图）+ Internet Archive（4K 水墨/烟雾/烧片/延时实拍）+ NASA 实拍**（并支持可选免费 `PEXELS_API_KEY` / `PIXABAY_API_KEY` 与本地库 `CHIAKI_FOOTAGE_DIR`），自动联动 `prep_texture.py` 拉伸纤维、自动用 FFmpeg 拆成 `T3.sequence` 序列帧并输出版权鸣谢。
- **视觉抠图与旗舰标杆**：零外部依赖的 **`scripts/vision/part_cutout.py`**（19 类动漫部位 2K 精拆 + `--clean-plate` 外背景去重影）、纯 MIT **`cutout.py`**（`setup_env.py --profile full` 自动检测 N 卡装 CUDA `cu128` PyTorch + `--hf-home`）、旗舰质量量化标杆 **`references/benchmark-quality.md`** 与 **`rules/AGENTS.md` §3 宿主多模态死规矩**。
