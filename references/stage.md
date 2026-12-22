# T3 工作台

命令在本 Skill 根目录运行，下面写着「工程」的地方都换成工程的完整路径。要 Node 22 或更新版本、Chrome 或 Edge、Python 3.10 以上、FFmpeg；放在哪由 `scripts/_paths.py` 找，找不到用 `_paths.py set` 指过去。随附的 Three r187、GSAP 都是本地文件，不联网。新工程放 Skill 之外。

## 导演接一句话

```powershell
python -X utf8 scripts/cut.py new "工程的完整路径" "用户原话" --type 片种
```

片种见 `spec.py --list`。这一步只落愿望、开片判断、本片要求和独立 T3 舞台，接着选案、准备实际材料、写段落并出片。已有工程直接进入下面对应步骤。

1. 看片、听音乐、核材料。镜头按[镜头手册](shot-recipes.md)的可见变化选择，风格候选在[十五种媒介](mg-styles.md)。由导演给分工说明，写明原话中不可改变的条件、主动作、参考范围和交接。段落负责人有权发展提案，允许更多镜头、自制动作、加层、留白。方向变化先让导演决定。
2. 在 web/timeline.js 设置 window.T3_CONFIG，fps 写 24，start、end 和 audioOffset 按秒，end 不含，audio 相对 web。单段摄影函数可以读同一组输出帧和事件键。声轨和素材放 web/assets，混音和拍点留在工程。可选 holds 为主动停读的绝对帧区间，例如 [{start:538,end:579,reason:"共同停读"}]。不要把卡帧登记成静止。
3. 在 web/segments/film.js 写 T3.register，段落按 z 叠放。约定写在 `engine.js` 开头，整段范例看 `assets/template/segments/example.js` 和[样片](../packs/平面动画/样片/web/segments/film.js)。init(layer) 建画布或 DOM，render(t,lt) 取时间，不累加状态。用 T3.frame(t) 接项目时钟，T3.hold 等图像、字体和场景准备。设计画幅 1920×1080，画布一律照这个写：模板默认带 `rs2k.js`，出 2K 时自动按 2560×1440 画（见[真 2K](#load)）。只有没加载它的旧工程，才把画布内分辨率设成 2560×1440、自己按设计坐标缩放；两种别在同一张画布上叠用。按需在 index.html 引入其他库。指定构图或媒介时按原要求。
4. 动效表记到画面能解释为止。脚本开头写 `// motion-sheet: work/动效表.md` 及 `// motion: curve.house, original.tide` 等对应动作。original. 后用英文小写、数字与短横线。命名只是为了寻回动作。曲线有分歧时用 T3.motionProbe 取实际屏幕位置。未调用的预设不必硬塞。无字、静镜和同步运动同样可以成立。
5. 须核实数值时用项目原表，图、数和单位从同一份输入产生。图例和刻度的顺序照原表，不拿占位符当实测。改标签或数值后，在真实画幅再验。

## 三维：Blender 和 three.js 分工

一镜归谁只问一句：观众该看的是东西的真实质感，还是画的味道。

- **Blender，Cycles 出最终画面**：实体物件和环境；光要算真的镜头（反光、阴影、透光、雾）；每段最重的那一镜。Python 建模、Shader Nodes 材质、Blender 里做动画运镜，Cycles + GPU OptiX 渲成 PNG 序列，放进页面合成（页面合不了的用 Python + OpenCV 合）。Blender 一律经 `scripts/run_queue.py blender` 排队。
- **three.js，在页面里渲**：插画搭出来的空间（卡片立体、相机投影推进画里、多层平移）、字和平面图形进空间、要快的镜头。预演先用 three.js 快速试运镜和时间，定了再交 Blender 渲。看质感的关键板（纸、金属、玻璃）用 Blender 低采样出，每格一两秒；three.js 版的材质差得远，用户会拿它当成品看。
- **混合镜头**（Blender 的 3D 加插画卡片）：运镜在 Blender 里定，用 `scripts/blender/cam_export.py` 逐帧导出摄影机，页面用 `lib/blender_cam.js` 套到 three.js 摄影机上，两边同一台摄影机，卡片才贴得住。坐标换法 three = (bx, bz, −by)；带 shift、变焦都对得上（`assets/examples/blender_cam` 的测试：240 个点逐帧偏差 < 0.001 px）。
- **排序列**：实体序列和页面逐格对位。每段单独一个文件夹，文件名用影片帧号；每次重渲整段都换完再出片。

模板 `assets/template/lib` 里的三维库：

| 文件 | 管什么 |
|---|---|
| `stage_rs.js` | 先加载。给下面这些库补 `T3.RS`、`T3.stageCanvas`、`T3.baseTransform` |
| `film3d_boot.mjs` + `film3d.js` | `T3.film3d`：真 3D 一镜的整条后期——环境光遮蔽、泛光、子帧累加出的景深和快门拖影、AgX 色调映射，逐帧确定。加载写法见文件开头 |
| `card3d.js` | `T3.three.card3d`：插画卡片放进 3D 场景，按深度被遮挡、带接触阴影，颜色不被色调映射改 |
| `project3d.js` | `T3.three.project3d`：相机投影，把一张画按深度推进去 |
| `relief3d.js` | `T3.three.relief3d`：按深度图做浮雕视差，带景深 |
| `three_gltf.mjs` | `T3.three.loadGLB`：读 glb 模型（three.js 镜头要用现成模型时） |
| `blender_cam.js` | `T3.three.blenderCam`：读 Blender 导出的摄影机 |
| `motion/three_post.js` | 三维滤镜：光带扫环境、景深、接触阴影、三维换色波、线稿、舞台尺寸泛光、高光软膝（动效索引 fx 节） |

示例和测试：`assets/examples/film3d`（`node assets/examples/film3d/test_film3d.mjs`；页面用 `scripts/snap.mjs` 出帧）、`assets/examples/gltf_demo`、`assets/examples/blender_cam`。

<a id="load"></a>
## 可选库的加载顺序

模板默认带 `rs2k`、gsap、`ez`、`probe`、`parts`、`moves`、`blur`、`timing`、`her2d`。画幅框、换景、画面处理、空间运镜和三维滤镜，要用的工程自己在 index.html 里加，照这个顺序：

```html
<script src="engine.js"></script>
<script src="lib/rs2k.js"></script>       <!-- 模板已带，不动；一定在 stage_rs.js 前面 -->
<script src="lib/stage_rs.js"></script>   <!-- 用三维库才加 -->
<!-- 模板原有的 gsap … her2d 不动，后面接着加 -->
<script src="lib/accents.js"></script>    <!-- T3.impact、T3.accents -->
<script src="lib/choreo.js"></script>     <!-- T3.decay -->
<script src="lib/glide.js"></script>      <!-- 空间运镜 -->
<script src="lib/gate.js"></script>       <!-- 换画幅 -->
<script src="lib/sequence.js"></script>
<script src="lib/mgcut.js"></script>      <!-- 换景图形 -->
<script src="lib/look.js"></script>       <!-- print、glow、tube、prism3d 要它 -->
<script src="lib/motion/print.js"></script>
<script src="lib/motion/glow.js"></script>
<script src="lib/motion/tube.js"></script>
<script src="lib/motion/light.js"></script>   <!-- motes3d 要它 -->
<!-- three：T3.hold + importmap + film3d_boot.mjs，照 lib/film3d.js 文件头抄 -->
<script src="lib/blender_cam.js"></script>       <!-- 读 Blender 摄影机时加 -->
<script src="lib/motion/prism3d.js"></script>
<script src="lib/motion/motes3d.js"></script>
<script src="lib/motion/three_post.js"></script>
<!-- film3d、card3d、project3d、relief3d 接在这里 -->
<!-- 建画幅框的 segments/gate_film.js 排在别的段落前面 -->
```

`card3d`、`project3d`、`relief3d` 第一次出 2K 前，先出一格和 1 倍比大小、位置。

**真 2K。** 设计尺寸照 1920×1080 写。出片网址带 `?rs=1.3333` 时，`rs2k.js` 让 1920×1080 的二维画布背后真有 2560×1440 个像素，坐标不变；不带参数它什么都不做。`cut.py master` 看到 index.html 加载了它就自动带参数，没加载会打印提醒；直接调 `scripts/render_fast.mjs` 要自己写 `--2k --query "&rs=1.3333"`（前面的 & 不能少）。三维画布它不代管：自己开 three 渲染器写 `setPixelRatio(T3.RS||1)` 才是真 2K，不写也不会错位，只是 1080 放大。旧工程补用：从模板拷 `lib/rs2k.js`，加在 engine.js 后面，先拿一格 2K 和 1 倍比大小位置。

## 试演、带声复看与交付

```powershell
python -X utf8 scripts/cut.py play "工程"
python -X utf8 scripts/cut.py still "工程" 取景 "249,308,318,326,327,331"
python -X utf8 scripts/cut.py curves "工程" 曲线
python -X utf8 scripts/cut.py preview "工程" 抬腕 --start 285 --end 352
python -X utf8 scripts/cut.py preview "工程" 试映
python -X utf8 scripts/cut.py master "工程" 交片
python -X utf8 scripts/cut.py review "工程" "工程/out/交片_2k.mp4"
```

交片前单跑的动效检查，输出写进工程：

```powershell
node scripts/motion_lint.mjs "工程/web/index.html" --out "工程/work/动效检查"
```

每一行可单独用。Windows 上双击工程的「打开工程.cmd」等于 play。空格键或按钮播放，方向键逐格。关窗口结束本地服务。实时舞台受显卡影响可能跳格，按导出影片判断节奏。still 给工程标号。preview 和 master 调逐帧渲染，Windows 本机单工作进程起步，前者输出 out 名下的 _720p.mp4，后者输出 _2k.mp4。--start 到 --end 是绝对帧，含起不含止，声音同位截取。timeline.js 没写 audio 就出无声的；有歌想先无声试排，用 --silent。

review 把网页逐帧执行与实际视频放在一起。对照时用同一剪辑、同一范围的文件。未预期静止要复看，技术错误仍报。计划停读、按停表演和实拍静镜可以保留。曲线能定位过点和急停，不能自动决定是否删掉镜头。最后把交付件从头到尾抽帧拼成一张看，比较入口、主拍和最弱交接；重拍用 `scripts/onsets.py` 核，听感写「待验」交给用户。

## 审片室

```powershell
python -X utf8 scripts/cut.py studio "工程"
```

打开审片室（scripts/studio）：时间线上的渲染条绿是渲好、黄是改过要重渲、红是没渲；渲过的帧从帧缓存流畅播放，没渲的由网页当场算；回车渲染，片子一改就自动重渲。暂停后用左边的工具在画面上标（定位点圈、画笔、箭头、矩形、椭圆，四种颜色，Ctrl+Z 撤销，H 隐藏），在右栏写一句保存；「发送给 Agent」把清单连同每条一张带标记的截图存进工程的 work/review/ 并交给做片的 Agent。`cut.py new` 已在工程里放好审片室的入口（Windows 是「打开审片室.cmd」，macOS 是 open-studio.command，Linux 是 open-studio.sh）、studio.json 和 work/review/README.md，之前建的工程第一次运行 studio 时补上；`--agent "Claude Code"` 记下导演这部片的应用。做片的 Agent 一开工就在后台运行 `node scripts/studio/mailbox.mjs wait --project <工程> --app "<应用>" --title "<对话>"`，用户一发送它就带着清单返回，先逐条复述再改。整片 preview 会在视频旁写一份说明（同名 .json），审片室据此把它拆进帧缓存，一打开就是绿的。

<a id="parts"></a>
### 平面层怎么报给审片室

「平面」页能按组撤层试看、看每条动作的起止和同时在动几条，靠的是段落里的登记，没报就看不到：页面加载 `lib/parts.js`（模板默认带），用 `T3.part(id,{group,name,el,seg})` 按版面作用报层（十组见 parts.js 开头），`T3.keys({hit,land,read,why})` 报三个关键帧，每个动作用 `T3.motionProbe` 登记并在 meta 里写 `part / name / does / role`。工程 timeline.js 写了 `bpm`（和 `beatOffset`）时，动作底下画拍和小节。

- 动作的进度写成 `T3.at('动作id', f, 起帧, 帧数, '曲线名')`，用户就能在审片室里挪格、对齐到拍、换曲线，当场看到，再写进改动单发给你；渲染不受影响。
- 连着几版的 `T3.flow` 没有这个入口，要能挪格，写 `g.x(f - T3.tune('动作id').shift)`。
