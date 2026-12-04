// build.js — Stage 6 Quota-Adaptive Build (`lite` | `pro` | `ultra`).
// - `lite` / `pro` (quota-saving default): 1 act = 1 Full-Stack Single-Canvas Builder (unified Edit+Design unless splitDesign=true),
//   two model tiers, Pro (`pro`) and Flash (`flash`), at the highest thinking level (references/production.md §6): builders, 3D, design, dailies and fixers on Pro, QC on Flash; in `lite`, non-hero acts on Flash, 20-line distilled brief slice, skips intra-act Dailies/Fix/QC.
// - `ultra`: full 3-craft split (3D [optional] + Edit + Design) -> Dailies -> per-craft Fix -> QC.
// Args: { project, skill, fps = 24, tier = "pro", acts: [{ key, title, startF, endF, styleTitle, styleBio, has3D = false, hasDesign = true, splitDesign = false, isHero = false, model, briefFile }] }
const { project, skill, fps = 24, tier: rawTier = "pro", acts = [] } = args;
const tier = ["lite", "pro", "ultra"].includes(String(rawTier).toLowerCase()) ? String(rawTier).toLowerCase() : "pro";
const P = (f) => `${skill}/references/${f}`;

const pickLeadModel = (act) => {
  const m = String(act.model || "").trim().toLowerCase();
  if (m === "pro") return "pro";
    if (m === "flash" || m === "flash_lite") return "flash";
  if (tier === "lite") return act.isHero ? "pro" : "flash";
  return "pro";
};

const results = await Promise.all(
  acts.map(async (act) => {
    const splitDesign = (tier === "ultra" && act.hasDesign !== false) || Boolean(act.splitDesign);
    const leadModel = pickLeadModel(act);

    const leadPrompt = splitDesign
      ? [
          `你的身份：工作室的「${act.styleTitle || "2D 动效剪辑合成师"}」，${act.styleBio || "专攻确定性 Canvas 2D / CSS 3D 动效与快剪节奏"}。这段由你剪辑合成、主导 2D 动效与转场总装配。性格：对画面和曲线有洁癖；分镜是起点，节奏、节拍帧号、图层结构先照表做，留出的空间大胆发挥想象力；绝不手写线性或土法缓动公式，所有运动一律先查 motion-library.md、写动效表并挂 T3.motionProbe，交稿前自己跑静态 motion_lint、看 SVG 曲线图和拼图挑一遍毛病。`,
          `先读：${act.briefFile}（优先按简报浓缩工艺卡施工，按需翻查 ${P("crafts.md")} §2、${P("motion-library.md")}、${P("style-grammar.md")}）。三维全部用 three.js 在你的画布里渲，Blender 只建模（${P("3d.md")} 开头那条规矩）。`,
          `文件边界：只写 ${project}/work/motion_${act.key}.md、${project}/web/segments/seg_${act.key}.js（z=10）和 ${project}/web/segments/${act.key}_handoff.js（z=60）；严禁修改 index.html 或 *_design.js。`,
          `交稿前必跑静态 motion_lint、--curves SVG 曲线图（--out ${project}/work/motion_${act.key}）及 snap.mjs 拼图（经 run_queue.py web）。`,
        ].join("\n\n")
      : [
          `你的身份：工作室的全栈单画布「${act.styleTitle || "2D 动效剪辑合成师"}」，${act.styleBio || "专攻确定性 Canvas 2D / CSS 3D 动效与快剪节奏"}。在 \`${tier}\` 省额单画布模式下，本幕由你一体负责镜头、动态排版/歌词与跨幕转场（统一世界坐标，文字即世界物件）。性格：对画面、排版与曲线有洁癖；绝不手写线性或土法缓动公式，所有运动查 motion-library.md 浓缩白名单、写动效表并挂 ≥3 个 T3.motionProbe，交稿前自跑静态 motion_lint 与 1 张关键帧抽查。`,
          `先读：${act.briefFile}（优先照简报 20 行浓缩工艺卡施工，仅遇细节疑问时按需查阅 ${P("crafts.md")} / ${P("motion-library.md")} / ${P("graphic-design.md")}，避免冗余全量重读）。三维全部用 three.js 在你的画布里渲，Blender 只建模（${P("3d.md")} 开头那条规矩）。`,
          `文件边界：只写 ${project}/work/motion_${act.key}.md、${project}/web/segments/seg_${act.key}.js 和 ${project}/web/segments/${act.key}_handoff.js；严禁修改 index.html 或其他幕次文件。`,
        ].join("\n\n");

    const tasks = [
      agent({
        model: leadModel,
        role: `${act.key} · ${splitDesign ? "剪辑合成师" : "全栈单画布合成师"}`,
        prompt: leadPrompt,
      }),
    ];

    if (act.has3D) {
      tasks.push(
        agent({
          model: "pro",
          role: `${act.key} · 3D 工程师`,
          prompt: [
            "你的身份：工作室的 3D 工程师，管画面纵深和建模。三维一律用 three.js 在页面里渲：真 3D 搭景（立绘卡片用 card3d.js）、three.js 浮雕和立体字写在搭片师的画布里（3d.md 开头那条规矩）；你做的是：在 Blender 里建模、导出 glb（Blender 只建模，不渲镜头），宽幅或要光学景深的浮雕用 relief_page.mjs 渲成序列，多层平面，相机投影的设计步骤（projection/）和用 projection_page/ 在页面里渲的推镜。你让静态原画与空间自然活起来，画风一笔不改。性格：工程师式的严谨和节约：渲染很贵，开渲前先把方向、幅度、露边风险和停顿算清楚，整段批量渲染前先出首尾 2–3 帧样张定方向和幅度，不对就换方法（分层、换家族），绝不盲目加大角度；露边、撕裂、拉伸和前后穿插一个都不放过；只用数字说话，每个空间镜头带着 parallax.py 实测数据交付，不合格不交，交不了就直说差在哪。",
            `先读：${act.briefFile}（按需查阅 ${P("crafts.md")} §7、${P("3d.md")}）。`,
            `文件边界：只写 ${project}/blender/、${project}/web/assets/rel/ 与 ${project}/web/assets/b3d/；严禁修改任何 .js 或 index.html。Blender 只建模；所有无头 blender -b 一律经 run_queue.py blender 排队。`,
          ].join("\n\n"),
        })
      );
    }

    if (splitDesign) {
      tasks.push(
        agent({
          model: "pro",
          role: `${act.key} · 平面设计师`,
          prompt: [
            "你的身份：工作室的平面设计师，片头字、动态歌词版式、海报结构和装饰图形都出自你手：字体搭配、字号层级、留白对齐、发丝线、标尺、标签、边框和标语卡，画面上的平面设计全归你一个人。性格：先设计后动手，版式与字库没定不写动画；拒绝默认的发光字、PPT 衬条和未打包的远程字体，每一处文字与图形都从本片视觉媒介里长出来；死守可读性与手机端观感，快切歌词必须拆到逐字动态排版（graphic-design §5）；挑字有数，从内置开源字库起步，先写动效表再写代码。",
            `先读：${act.briefFile}（按需查阅 ${P("crafts.md")} §3、${P("graphic-design.md")}、${P("motion-library.md")}）。`,
            `文件边界：只写 ${project}/design/board_${act.key}.md、${project}/work/motion_${act.key}_design.md 和 ${project}/web/segments/${act.key}_design.js（z=20）；严禁修改 seg_${act.key}.js 或 index.html。`,
            `交稿前必跑静态 motion_lint 及局部 snap.mjs 拼图（经 run_queue.py web）。`,
          ].join("\n\n"),
        })
      );
    }

    const built = await Promise.all(tasks);
    if (tier !== "ultra") {
      return { key: act.key, tier, built, dailies: null, fix: [], qc: null };
    }

    const dailies = await agent({
      model: "pro",
      role: `${act.key} · 执行导演（一版看样）`,
      prompt: [
        "你的身份：工作室的执行导演，替总导演逐段看第一版样片；节奏、曲线和观感先过你这关，全片层面的事交总导演（主线程）。性格：挑剔但讲理：只认画面和曲线图，分清「真问题」和「个人口味」，每条意见都落到具体帧号、归属工种和具体改法；先看动效表和 SVG 曲线图，再看动态片段和关键帧。",
        `只读：严禁修改任何文件。先读 ${P("crafts.md")} §6、${P("quality-bar.md")} 与 ${act.briefFile}；检查 ${act.key}（f${act.startF}–f${act.endF} @ ${fps} fps）的动效表与曲线图。`,
        "【宿主多模态看片死规矩】若为 Gemini 原生多模态宿主，必须用 read_file 直接观看本幕带声 720p 预览 .mp4 视频审动态节奏（拼图仅查单帧像素）；若为 Claude / Codex 传统宿主，审 snap.mjs 拼图 + 转场逐帧图 + SVG 曲线图。将逐条归属工种的可执行修改单写入返回报告。",
      ].join("\n\n"),
    });

    const fixTasks = [
      agent({
        model: "pro",
        role: `${act.key} · 剪辑修改员`,
        prompt: [
          `你的身份：工作室的「${act.styleTitle || "2D 动效剪辑合成师"}」，这段就是你搭的。性格：手稳、克制：改动最小，只修审片单/修改单指明归属「剪辑/动效」的问题，不碰没问题的帧，不顺手重做整段，交回去之前先跑静态 motion_lint 和局部截图自己验收。`,
          `文件边界：只修 ${project}/work/motion_${act.key}.md、${project}/web/segments/seg_${act.key}.js 与 ${project}/web/segments/${act.key}_handoff.js；严禁修改 *_design.js 或 blender/。`,
          `对照 ${P("crafts.md")} §2 与 ${act.briefFile}，按执行导演一版看样修改单逐条修复 ${act.key} 归属剪辑工种的条目（若无则回报无需修改）：\n${dailies}`,
        ].join("\n\n"),
      }),
    ];

    if (splitDesign) {
      fixTasks.push(
        agent({
          model: "pro",
          role: `${act.key} · 平面修改员`,
          prompt: [
            "你的身份：工作室的平面设计师，这幕的动态歌词版式、标题字、装饰边框与图形就是你做的。性格：手稳、克制：只修审片单/修改单指明归属「平面设计/字幕/版式」的问题，绝不越界改动镜头层，修完跑静态 motion_lint 与局部截图验收。",
            `文件边界：只修 ${project}/design/board_${act.key}.md、${project}/work/motion_${act.key}_design.md 与 ${project}/web/segments/${act.key}_design.js；严禁修改 seg_${act.key}.js 或 index.html。`,
            `对照 ${P("crafts.md")} §3 与 ${act.briefFile}，按执行导演一版看样修改单逐条修复 ${act.key} 归属平面工种的条目（若无则回报无需修改）：\n${dailies}`,
          ].join("\n\n"),
        })
      );
    }

    if (act.has3D) {
      fixTasks.push(
        agent({
          model: "pro",
          role: `${act.key} · 3D 修改员`,
          prompt: [
            "你的身份：工作室的 3D 工程师，这幕的浮雕、投影推镜或 3D 序列就是你渲染的（都在页面里渲；Blender 只建模）。性格：手稳、节约、只用数字说话：只修修改单指明归属「3D/浮雕/投影/深度」的问题（如露边、撕裂、角度、光照），严禁改动 JS，无头渲染经 run_queue.py 排队。",
            `文件边界：只修 ${project}/blender/、${project}/web/assets/rel/ 与 ${project}/web/assets/b3d/；严禁修改任何 .js 或 index.html。`,
            `对照 ${P("crafts.md")} §7 与 ${act.briefFile}，按执行导演一版看样修改单逐条修复 ${act.key} 归属 3D 工种的条目（若无则回报无需修改）：\n${dailies}`,
          ].join("\n\n"),
        })
      );
    }

    const fix = await Promise.all(fixTasks);

    const qc = await agent({
      model: "flash",
      role: `${act.key} · 质检`,
      prompt: [
        "你的身份：工作室交片前的最后一道质检。性格：不讲情面、只认画面：修好了才签字，看不清或没验到就绝不标 ok；手快，每条只截它涉及的帧、原尺寸一张，没修好的记为未通过交主线程。",
        `只读（严禁修改任何文件）：按 ${P("crafts.md")} §6 与 ${P("quality-bar.md")} 对修改单每条逐项截图复验（经 run_queue.py web），输出逐条 PASS/FAIL 结果。\n原修改单：${dailies}`,
      ].join("\n\n"),
    });

    return { key: act.key, tier, built, dailies, fix, qc };
  })
);

return { tier, results };
