# 动效索引

沿用原模块的调用名。LIB 为 `lib/motion/` 里的模块，EXISTING 为 `lib/` 里的可选脚本（哪些要自己加载，见下面「Setup」），PROSE 为画面做法。单个大写字母是来源的旧标记，不用管。按本片实际观感选择、改编或自制，次数与旧式样不限制创作。未指定还原时不要求照搬示例参数。

自制动作可直接用 original.加英文短名，如 original.tide。标明动作交给谁，写到同一份分镜或动效表。没有现成编号也能拍。只有调用现成库时才核实它确实提供该函数。

## Setup

加载次序见 [T3 工作台「加载顺序」](stage.md#load)。模板默认已带 rs2k、gsap、ez、probe、parts、moves、blur、timing、her2d，其余用到再加；没按次序加，库会直接报错。

### curve

- **`curve.house`** · named house curves · H · craft · all · LIB ez.js T3.EZ
  先试读实际屏幕位移。snap、expoOut、p4out、quintOut 适合快入，p3in、expoIn 适合加速离开。sine、roll、fly、back、elastic 和自定路径按姿态使用。持续匀速也可以是有意的。
- **`curve.probe`** · curve probe and curve sheet · H · craft · edit · LIB probe.js T3.motionProbe
  对同一物边用实际绘制函数取样，位置、尺寸、角度和透明度可以分别看。数量取决于要回答的问题。采样点本身不保证画面有效。

### move

- **`move.rise`** · product-film rise in, sink out · A · craft · edit, design · LIB moves.js T3.mv.rise
  轻抬和收清。默认入场约 12 格，渐实约 6 格，离开约 6 格。用 out 给出退场。可改距离、尺度、起落和模糊。静读区同样允许直接出现。
- **`move.arrive`** · snap arrival, fast head and long settle · H · craft · edit, design · LIB moves.js T3.mv.arrive
  给定 from 和时窗，早走一大段，余程停准。可从 snap、expoOut 或自选曲线开始。要让人等一次接触，就把最大位移留到靠后。
- **`move.leave`** · accelerating exit into the cut · H · craft · edit, design · LIB moves.js T3.mv.leave
  把加速留到切口。传 to 让字或物离开原位，别忘了原本贴着它的线。若整版已经切走，硬切也成立。
- **`move.settle`** · after-landing drift, parts apart · H · craft · edit, design · LIB moves.js T3.mv.settle
  需要到达后的余势时用。传 pxPerSec、方向和尺度增量，核对停下是否更清楚。默认 2 px/秒，每格不到 0.1 px，只够给单独一张字卡收尾；连着几版的平面动画别用 arrive 接 settle，改用 `T3.flow`，见[平面动画的速度](分镜与运镜.md#plane-speed)。
- **`move.stagger`** · shrinking-interval stagger with a cause · H · craft · edit, design · LIB moves.js T3.mv.stagger
  按组长自适应缩短间隔，允许邻项重叠。让同组先后仍能和各自的声头对应。
- **`move.decay`** · landing without bounce · H · craft · edit, design · EXISTING choreo.js T3.decay
  在落点之后耗散余速，适合需要重量又不该弹回的物件。参数见 lib/choreo.js。
- **`move.glide`** · camera phrase: in at speed, slow but never stopped, out faster · R · craft · edit, 3d · EXISTING glide.js T3.glide
  空间镜头的默认速度。给首速、谷底、末速和加减速格数，先看 dist 走多远再定构图；几镜合走一次就共用一个。数值和例外见分镜与运镜.md「默认速度形状」。
  同文件的 `T3.flow` 按任意几个速度节点写一句，平面动画的字、条、底图用它，见分镜与运镜.md「平面动画的速度」。
- **`move.pop`** · back or elastic pop · R · craft · edit, design · LIB ez.js T3.EZ.back
  回弹显出弹性或节奏。检查让人记住的是物件的落点，还是装饰回跳。
- **`move.drift`** · sine drift for backgrounds and calm shots · H · craft · edit, design · LIB ez.js T3.EZ.sine
  sine 起止速度为零，适合有意停下的姿态和往返。仍需过点时用跨镜轨迹。

### type

- **`type.slam`** · title slam · R · craft · design · PROSE
  让主字落在真正的重拍上。试从大到小急收，保留字腔与背景反差。下次再来可担任回访或变成图形。
- **`type.reveal`** · word and line reveals · H · craft · design · PROSE
  可从 move.rise 或 «shot-recipes: blur-slide» 起步。先露最后需要的识别笔画，再看是否还需移动。
- **`type.lyric-line`** · a phrase and its reading time · A · craft · design · PROSE
  按原唱分词和气口。长句保持前后基线，重点词可单独接拍，也可以静读。
- **`type.stencil`** · stencil plate and knock-out halo · R · craft · design · EXISTING choreo.js T3.stencil
  墨版与镂空光晕见 T3.stencil、T3.knockHalo。检查穿插后是否还留完整词义。
- **`type.chars`** · per-character rise; a swap that holds the shared prefix · B · craft · design · LIB moves.js T3.mv.chars, T3.mv.swap
  同词头保持可读，后续字分批进出。旧示例每格进一字，退场间隔约 0.4 格，换词约 0.5 格。按当前语速与末笔留读重排。
- **`type.roll`** · instrument-like value roll · B · craft · design · LIB moves.js T3.mv.roll
  计数器可用等宽数字和减速。旧例约 12–24 格，非数字切换另做显隐。真实读数优先揭示终值，缺值保留缺测，不用过渡值解释事实。
- **`type.letter-land`** · letter landing with a bump and an ink splash · R · craft · design · PROSE
  落字后小幅压印和溅墨。旧轮廓还可追时安排下一个动作。

### her

- **`her.wave`** · rooted travelling wave for hair and veil, two-pass alpha warp · A · craft · edit · LIB her2d.js T3.her.wave, T3.her.warp2
  在可独立动画的发束或衣料层上从根传到梢，需要透明边时查 her2d.js 与 meshwarp.js。不能替代新姿态。
- **`her.eyes`** · eased eye states: blink, gaze, glance · A · craft · edit · LIB her2d.js T3.her.eyes
  用已有表情态做眨眼、凝视或扫视。保住视线改变与对象反应之间的时间差。
- **`her.camera`** · cosine group camera on her 2D shot, still moving at the cut · A · craft · edit · LIB her2d.js T3.her.cam
  摄影幅度让给关键表演。动势仍在延续时把曲线起止点放在切口外，明确对准哪处。
- **`her.motes`** · dust motes with their own shutter · A · craft · edit · LIB her2d.js T3.her.motes
  明点随风，按位置、远近、遮挡选择数量与快门。R2 示范用八粒、速度约每格 1–9 px。按本片替换列表或生成分布。满屏、分前后两遍的用 fx.motes。
- **`her.hand`** · a hand and sleeve sliding as one rigid layer · R · craft · edit · PROSE
  手和衣袖可共用移动。若握法、指尖接触或受力改变，按支点补姿，别用整图位移代替。
- **`her.stepped-fall`** · exposure of the figure and the world · R · craft · edit · PROSE
  原创和还原均可分格。按重心变化换姿，落脚、松手和受力要读得出。机位或远景可连续，只有希望整个世界顿住时才一起分格。

### cam

- **`cam.her-hold`** · her shot: she moves, the camera nearly holds · R · craft · 3d, edit · PROSE
  眼与手是关键时，给它们留稳定参照。机位移动仍能看清表演时照用。
- **`cam.insert-push`** · object insert on a small S-curve push or pull · R · craft · 3d, edit · PROSE
  插入细节时用短推拉补充信息。抽掉这一镜，问观众还知道手里动了什么吗。
- **`cam.orbit-crane`** · relief orbit or crane for a shot about space · H · craft · 3d · PROSE
  机位绕行或升起时，确保能看到一处曾被挡住的边。近物走得更快时不要切掉它的去处。
- **`cam.projection`** · camera projection push into an intricate painted space · A · craft · 3d · PROSE
  投射图的侧面若未绘出就换视点或补资料。原图边界转到镜前时检查是否穿帮。
- **`cam.punch`** · crash-zoom punch at the cut · R · craft · edit · PROSE
  见 «shot-recipes: crash-zoom-punch»。再推一次应有新的强调，清楚比次数重要。
- **`cam.multiplane`** · image planes at CSS-3D depths · H · craft · 3d, edit · EXISTING multiplane.js T3.multiplane
  按实际距离给图层不同深度。应能调度至少四层，五层以上仍可继续。以掠过后的显露判断空间，不要求每镜堆层。
- **`cam.depth3d`** · one picture and its depth in WebGL, gentle moves · H · craft · 3d, edit · EXISTING depth3d.js T3.depth3d
  由深度图给原图增加小范围相对位移。若需要背面，用实景、独立新画或几何承担。
- **`cam.emblem`** · layered emblem standing up on the beat · H · craft · design · EXISTING emblem3d.js T3.standUp
  徽记站起时让侧面和高光说明厚度。回正后让标记和字先读清。

### trans

- **`trans.flash`** · white flash · R · craft · edit · PROSE
  按重拍、触点与停读决定闪光强度和宽度。试一次撤光，看冲击与连续识别各丢多少。按交什么选几格白，见 [闪白表](分镜与运镜.md#flash)。
- **`trans.whip`** · whip push and whip pan · R · craft · edit · PROSE
  甩动途中留方向或亮区，转到新物再收清。滚转和水平甩动可用不同速度。
- **`trans.ink`** · ink dissolve · R · craft · edit · PROSE
  先选墨消失的边，复看内部是否过早透出下一版信息。
- **`trans.wipe-fg`** · foreground or object wipe · R · craft · edit · PROSE
  让真实近物遮住旧主体，再从同一侧或背面交出新焦点。
- **`trans.shape-mask`** · shape-mask reveal · R · craft · edit · PROSE
  把旧形变成开口。先留一片仍可定位的轮廓，再把新画面放到里面。六边形、圆、星有现成的 trans.mg-aperture。
- **`trans.bloom`** · overexposure bloom · R · craft · edit · PROSE
  亮雾可以延迟揭晓，收清时以最细的必要笔画为准。
- **`trans.glitch`** · glitch montage and glitch slice · R · craft · edit · PROSE
  切片按内容和拍点变化。唯一的识别机会不能被噪点吃掉。走带撕裂有现成的 fx.crt。
- **`trans.letterbox`** · letterbox close · R · craft · edit · EXISTING gate.js T3.gate.bars
  遮幅可突然换视点，字幕或动作仍需完整。按实际比例定开合。T3.gate.bars(px) 给出宽幅那扇窗，写进 T3.gate.group 的 keys；一般的换画幅见 trans.gate。
- **`trans.light-leak`** · light leak over the cut · R · craft · edit · PROSE
  让漏光从可信的方位擦过。需要一眼读准时控制扫到字上的范围。钉在一侧的漏光用 fx.leak，实拍的取法见 [素材库](素材库.md)。
- **`trans.match-cut`** · match cut · R · craft · edit · PROSE
  对齐同一作用的边或空隙。可以接形、色或动态阶段。检查切前与切后的第一格。同心圆、字跨刀、字窗见 [转场](转场.md#match)。
- **`trans.page-curl`** · page curl along a moving fold · R · craft · edit · PROSE
  纸页沿移动折线弯曲，可把字印在曲面上。另见 «shot-recipes: page-turn-transitions» 的双门翻法。
- **`trans.implode`** · implode, dot, mark · R · craft · design · EXISTING choreo.js T3.implode
  收缩成点后改变作用，身份揭晓时再放大。对准点的来源和新位置。
- **`trans.tail`** · carry-over tail across the cut: afterimage, afterglow · B · craft · edit · LIB timing.js T3.tail
  R2 提供余像和余辉，原短尾余辉 30%、14%、6%、2%。按可辨边与声尾延长或缩短。

- **`trans.gate`** · mid-film change of frame: bars, one small window, strips, round window · R · craft · edit, design · EXISTING gate.js T3.gate
  18 种换法和什么时候用见 [每镜平面](每镜平面.md#gate)。整组画面逐帧裁成几扇窗，边外放黑边、压暗、描边。键 {f, dur, ease, wins, drift}，dur 0 是硬跳，到位后可慢漂。默认 mode 'matte' 盖板；真裁 'clip' 只在窗里画要自己缩放时用（2K 下上沿有一行偏亮）。
- **`trans.mg-seq`** · library PNG sequence aligned to its cut frame · R · craft · edit · EXISTING mgcut.js T3.mg.seq
  库里「直接叠用」的件按切点对齐播放，范围外自动隐藏。at 是影片里的切点格，cut 是序列里的切口格。取件见 [素材库.md](素材库.md)。
- **`trans.mg-band`** · band cuts the old line, a colour face climbs and pushes the old page out · R · craft · edit · EXISTING mgcut.js T3.mg.band
  起步每格约 2 px，再 p3in 加速，色面带着小题签和图带上推。旧字变色撤开由调用者画。在切点才换底时先垫一张黑，见 [转场](转场.md#band)。
- **`trans.mg-columns`** · columns rush in, close, hold a title, rush out · R · craft · edit · EXISTING mgcut.js T3.mg.columns
  栏要横向盖满 0–1920，否则换底的一格会从边上露出。plan(o).swapAt 给出底图换镜的格。
- **`trans.mg-aperture`** · a small shape grows into the opening onto the next page · R · craft · edit · EXISTING mgcut.js T3.mg.aperture
  六边形、圆、星、多边形。半径每格乘 1.8 左右，倍数越往后越小；盖满按内切半径算。
- **`trans.mg-sweep`** · one object crossing the cut at one speed on both sides · R · craft · edit · EXISTING mgcut.js T3.mg.match, T3.mg.sweep
  进段 p3in、出段 p4out 时，出段路程 = 进段路程 × 4 × 出段格数 ÷ (5 × 进段格数)，切点两侧每格同速。
- **`trans.sheet`** · shared-plane rotation transition · R · craft · edit · PROSE
  两处同时进入同一视野，再把观察方向交给后一处。留给关系可见的时间比旋转角度更重要。
- **`trans.ground-walk`** · ground colour walked in OKLCH across a transition · R · craft · edit · PROSE
  底色可沿 OKLCH 变化，运动中保持对比和主体身份。回访可以共用颜色或借形认回。

### fx

- **`fx.shutter`** · sub-frame motion blur · A · craft · edit · LIB blur.js T3.blur.shutter
  默认半帧快门五次，整帧快门十次。按速度、成本与末端清晰度调整。分格时只让连续部分参与。
- **`fx.radial`** · radial push blur about the gaze point, decaying after the cut · A · craft · edit · LIB blur.js T3.blur.radial
  可围绕目光做放射拖影。用交付尺寸看两端文字，主形到位之前先退出关键区域。
- **`fx.shake`** · hit shake, decaying · B · craft · edit · LIB timing.js T3.shake
  由受力声和被撞对象决定衰减，默认约七格。两次震动不要互相抵消或吞掉触点。
- **`fx.flick`** · power-on flicker · H · craft · design · EXISTING choreo.js T3.flick
  同屏闪动分轻重，装置的启动感和实际读数可以错开。
- **`fx.preglow`** · light rising where an element will appear · H · craft · design · EXISTING choreo.js T3.preglow
  主体出现前先把视线带过去。如果要隐藏答案，提前发光可能破坏悬念。
- **`fx.impact`** · impact frames · R · craft · design · EXISTING accents.js T3.impact
  撞击可改变局部极性、分色或速度。先看有无受力，再决定叠几种层。
- **`fx.polygons`** · polygon accents · R · craft · design · EXISTING accents.js T3.accents
  多边形点缀要有方向、停留和终点。静止形也可当运动的参照。
- **`fx.env-sweep`** · studio light-strip PMREM environment sweep · R · craft · 3d, edit · LIB three_post.js T3.fx.envSweep
  Look: builds an all-black studio box holding emissive strip planes, sweeps a specular light strip along an arc
  (lockable to `beats` or `at/dur`), rebakes `PMREMGenerator.fromScene` onto `scene.environment` each frame, and
  disposes the previous PMREM render target every frame.
  Origin: Lemo-Opuscar (MIT).
- **`fx.dof3d`** · Three.js physical and tilt-shift depth of field with foreground guard · R · craft · 3d, edit · LIB three_post.js T3.fx.dof3d
  Look: classic-script port on Three.js packing signed circle-of-confusion into alpha (`focus`, `aperture`, `maxCoc`,
  optional tilt-shift `bandMix`), sampling a per-pixel randomly rotated Golden-angle spiral (`samples = 96`), clamping
  farther samples (`if (sc > c0) sa = min(sa, max(a0, 0))`) so background blur never bleeds over sharp foreground, and
  stamping foreground transparent-mesh depth via a colour-masked depth prepass (`transparentDepth = 'prepass'`).
  Origin: Lemo-Opuscar (MIT).
- **`fx.ao3d`** · screen-space hemisphere contact ambient occlusion with bilateral blur · R · craft · 3d, edit · LIB three_post.js T3.fx.ao3d
  Look: self-contained classic-script contact AO (zero external `GTAOPass`) rendering view-space normal + linear depth,
  sampling a per-pixel rotated 3D hemisphere with depth-difference and thickness falloff, denoising with a two-pass
  separable depth+normal bilateral blur, and compositing or exposing `aoTexture`.
  Origin: Lemo-Opuscar (MIT).
- **`fx.color-wave3d`** · expanding 3D wavefront material swap with luminous rim · R · craft · 3d, edit · LIB three_post.js T3.fx.colorWave3d
  Look: patches `MeshStandardMaterial` (`onBeforeCompile`) to sweep a 3D spherical (`origin = [x, y, z]`) or ground-ring
  (`origin = [x, z]`) wavefront using the exact parameter schema of 2D colour-wave
  (`at, dur, origin, maxRadius, radius, feather, rimWidth, rimColor, rimMix, ease`).
  Origin: Lemo-Opuscar (MIT).
- **`fx.lineart`** · live 3-weight normal-and-depth line-art pipeline · R · craft · 3d, edit, design · LIB three_post.js T3.fx.lineart
  Look: traces 3D geometry live over paper ground (`#f6f5f0`) in three distinct ink weights — exterior silhouette
  heaviest (`rSilhouette = 2.5`), inter-layer depth occlusion medium (`rOcclusion = 1.6`), and normal/depth creases
  finest (`rCrease = 1.05`) — accumulated across sub-pixel camera jitter passes (`jitterPasses = 4`) against line
  shimmer.
  Origin: Lemo-Opuscar (MIT).
- **`fx.stage-bloom`** · bloom computed at stage size: the same glow at any render scale · H · craft · 3d, edit · LIB three_post.js T3.fx.stageBloom
  Look: averages the frame down to 1920×1080 before `UnrealBloomPass`'s bright pass and keeps its mip chain there, so a page
  drawn at `T3.RS` above 1 keeps the glow's width (a star field at 4/3: worst 16 × 9 cell 1.6, flicker within 1 %).
- **`fx.soft-knee`** · a soft knee for highlights ahead of the bloom threshold · H · craft · 3d, edit · LIB three_post.js T3.fx.softKnee
  Look: compresses the brights above a knee (start 0.88, ceiling 1.22, both adjustable) and keeps their hue, so a
  brightening sky does not pop through the threshold in blocks; as a scalar, an RGB function, a
  `ShaderPass` or GLSL. Off unless a shot asks for it; kept clear of the threshold itself.

- **`fx.leak`** · light leak pinned to one side of the frame · R · craft · edit, design · LIB light.js T3.fx.leak
  钉在画幅一侧的彩色带。换边放在切镜那一格，自动变淡、边缘不压黑。
- **`fx.tiles`** · glass-brick refraction with a clear window · R · craft · edit, 3d · LIB light.js T3.fx.tiles
  砖缝不动，缝两边的景重复（横缝上下重复约 45 px）。一定给主体开窗。
- **`fx.fringe`** · colour fringe on bright edges and cuts only · R · craft · edit, design · LIB light.js T3.fx.fringe
  只给亮边和断口；撞击那一格可以满幅，下一格就收。字在它之后画。
- **`fx.anamorphic`** · flare in separate parts: core, streak, ghosts, ring, prisms · R · craft · edit, 3d · LIB light.js T3.fx.anamorphic
  芯、横芒、虚影依次晚一两格；虚影先走，棱彩留到下一幅。
- **`fx.motes`** · depth motes, continuous sizes, back and front passes · R · craft · edit, design · LIB light.js T3.fx.motes
  小的多大的少，越大越虚；后面一遍、主体、前面一遍，用同一套参数。
- **`fx.motes3d`** · world-space motes on a Blender camera (three.js Points) · R · craft · 3d, edit · LIB motes3d.js T3.three.motes, T3.three.motesLayer
  镜头真绕真推的时候用，读 cam_export 的 json。
- **`fx.benday`** · Ben-Day dot screen printed on paper, follows the camera · R · craft · edit, design · LIB print.js T3.fx.benDay
  圆点网贴在页面上，相机推近时点跟着变大，cell×zoom 小到 fadePx 以下平滑变平涂。screenMix 0 到 1 控制从原画到全网。
- **`fx.riso`** · three-drum riso print with mis-registration and beat jumps · R · craft · edit, design · LIB print.js T3.fx.riso, T3.fx.risoAt
  平时小错位，重拍点上弹开再收回，墨鼓可从左扫过。risoAt 是纯函数，可单独取偏移。
- **`fx.print-plate`** · bake a figure into print plates and draw screen, dots, negative, silhouette · R · craft · edit, design · EXISTING look.js T3.look.bakePrint, T3.look.drawPrint
  一张立绘拆成墨线、剪影、斜线网、暗部、圆点网，按镜换一种画法。
- **`fx.coat`** · per-shot outer coat: grain, dust, paper, scanlines, jitter · R · craft · edit, design · EXISTING look.js T3.look.coat
  没有素材图时用 T3.look.makeTexture 生成。scanlineStep 取 3 的倍数在 2K 下更干净。
- **`fx.glow`** · bloom on an emissive layer with halation and soft shoulder · R · craft · edit, design · LIB glow.js T3.fx.glow
  只给 emissive 层加泛光，不从场景亮处自取。人物剪影可挡住背景溢光。
- **`fx.sheen`** · light band sweeping over already drawn pixels · R · craft · edit, design · LIB glow.js T3.mv.sheen, T3.mv.sheenAt
  光带贴着内容扫过。bounds 不给时按 192×108 小图找范围，约粗 10 px，要精确就传 bounds。
- **`fx.crt`** · CRT and VHS: scanlines, chroma smear, tracking tear, power on and off · R · craft · edit, design · LIB tube.js T3.fx.crt, T3.fx.crtAt
  trackingBeats 在重拍点顶出走带撕裂；powerAt、offAt 做开关机。
- **`fx.lens-warp`** · barrel or fisheye edge bend, corners kept · R · craft · edit, design · LIB tube.js T3.fx.lensWarp
  k 为 0.35 左右，zoom 'fit' 时四角不露边。一遍 WebGL。
- **`fx.prism3d`** · real-time dispersing glass bars refracting a 2D frame · R · craft · 3d, edit · LIB prism3d.js T3.three.prismOverlay
  要先载 three r187。条从画外横移进来、refract 从大回落，别常驻不动。
- **`fx.loupe`** · a true magnifier that redraws the scene · R · craft · edit · PROSE
  让镜内图像以新的观察尺度重绘。需要看清网点时从高清原件取料。

### time

- **`time.twos`** · stepped clock on twos, re-anchored at landings · A · craft · edit · LIB timing.js T3.twos
  原创和还原都能用。以 T3.twos(f, anchors, {n,end}) 控一层的时钟。落地、松手可重新起格。摄影、光、口型按需要各自取真实时间。
- **`time.relief`** · relief playback that undoes Blender's SINE keys · B · craft · 3d, edit · LIB timing.js T3.relX
  Blender SINE 出图的逆向取样。判断机位能否匀速通过，从屏幕投影看。

## 制图和星轨构图件

`lib/draft.js`，放在段落文件前面加载。都是画在画布上的纯函数，用法写在文件头。

- **`draft.rings`** · concentric tick rings · R · craft · edit, design · EXISTING draft.js T3.draft.rings
  同心刻度环，各圈自己扫出来、自己转。骨架、瞄准、节拍都能用；k 跟着鼓点放大一下就是鼓面。
- **`draft.rose`** · rotated-ellipse rosette · R · craft · edit, design · EXISTING draft.js T3.draft.rose
  一叠椭圆转开成花纹。慢转、线够深才看得清。
- **`draft.comet`** · long tail along an arc · R · craft · edit, design · EXISTING draft.js T3.draft.comet
  贴着圆弧甩过去的长尾，头粗尾细。头的角度用 `T3.draft.go` 给，就是快—慢—快。
- **`draft.slab`** · sliced big type · R · craft · edit, design · EXISTING draft.js T3.draft.slab
  大字横切几刀冲进来，对齐后还留一点错位、一直在挪。
- **`draft.rays`** · full-width diagonals · R · craft · edit, design · EXISTING draft.js T3.draft.rays
  贯穿斜线，把两头的东西连起来。
- **`draft.brackets`** · viewfinder corners · R · craft · edit, design · EXISTING draft.js T3.draft.brackets
  取景框四角。
- **`draft.tag`** · small tag with its own ground · R · craft · edit, design · EXISTING draft.js T3.draft.tag
  自带底色的小签。