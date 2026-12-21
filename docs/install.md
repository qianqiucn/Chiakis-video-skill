# 安装说明 Install

[README](../README.md) 的三步够用时，不必读这一页。这里写的是三步之外的事：安装器的选项、升级和卸载、依赖怎么装、别的 Agent 怎么用、环境变量，以及哪些地方还没有验证过。

命令都从仓库根目录运行；macOS 和 Linux 上，`python` 可能要写成 `python3`。路径里的 `~` 是你的用户文件夹，Windows 上是 `C:\Users\<用户名>`。

## 安装器 Installer

```bash
git clone https://github.com/qianqiucn/Chiakis-video-skill.git
cd Chiakis-video-skill
python -X utf8 scripts/install.py --target claude
```

- `--target claude`：Claude Code。技能装到 `~/.claude/skills/chiakis-video-skill/`，指令写到 `~/.claude/commands/chiaki.md`，入口是 `/chiaki`。安装器会把 `chiaki-builder.md`、`chiaki-reviewer.md` 和 `chiaki-writer.md` 写入 `~/.claude/agents/`，并换成 Claude Code 的工具名。装好后新开会话。审片代理没有 Write 和 Edit，仍可用 Bash 跑检查。Bash 能写文件，只读是审片工作要求。
- `--target codex`：Codex。技能装到 `~/.codex/skills/chiakis-video-skill/`，指令装到 `~/.codex/skills/chiaki/`，入口是 `$chiaki`。
- `--target antigravity`：Antigravity。装成插件 `~/.gemini/config/plugins/chiakis-video-skill/`（技能本体在它里面的 `skills/chiakis-video-skill/`），入口是 `/chiaki`。子代理保留原工具名。常驻规则和调用前的检查钩子只装给它。
- `--target all`：三个都装。不写 `--target` 时装的是 Antigravity，所以一定要写明。
- `--dry-run`：只列出要写到哪里，不动磁盘，也不跑结尾的检查；这时技能那一行的标签是 `Core skill:`。
- `--dest <folder>`：换一个安装位置，只对单个目标起作用；和 `--target all` 一起写时不报错，直接被忽略，三个应用照默认位置装。它会删东西，而且每个目标删的不一样：Antigravity 把这个文件夹整个删掉再重建，所以要给它一个专用的空文件夹；Codex 只动里面的 `chiakis-video-skill/` 和 `chiaki/`；Claude Code 重建 `skills/chiakis-video-skill/`，覆盖 `commands/chiaki.md` 和 `agents/` 下的上述三个同名文件，保留其余代理。
- `--skip-doctor`：跳过安装结束时那一遍只读检查。

安装器是复制，不是链接：每次运行先删掉这个应用上一次装的那份，再写入，最后跑一遍 `scripts/doctor.py`。装好之后，Agent 的工作手册是安装器在 `Skill:` 那一行打印的 `SKILL.md`。

没有 git 也可以装：在[发布页](https://github.com/qianqiucn/Chiakis-video-skill/releases)下载那一版的 `.skill` 安装包（就是 zip，扩展名改成 `.zip` 就能解压），或者在仓库页面点「Code」再点「Download ZIP」；解压后在那个文件夹里运行同一行安装命令。

要带到别的机器上，在一份干净的克隆里不带参数运行 `python -X utf8 scripts/pack_skill.py`，它在仓库旁边打出一个 `.skill` 包（就是 zip，扩展名改成 `.zip` 就能解压），解压后同样安装。自己放在文件夹里的东西也会打进去（比如 `.venv`、`out/`），命令后面跟的第一个词就是输出文件名。只有一个完整包，`--lite` 已经取消。

## 升级与卸载 Updating

- **升级**：取到新版本（克隆的仓库里运行 `git pull`，或重新下载），把同一行安装命令再运行一次。依赖原先装在安装目录之外的，升级后 Agent 可能再问一次装到哪里（1.x 没有留下记录），答原来那个文件夹。
- **卸载**：安装器没有卸载选项，删掉它写的东西就行。Claude Code 是 `~/.claude/skills/chiakis-video-skill/`、`~/.claude/commands/chiaki.md` 及 `~/.claude/agents/` 下的上述三个文件；Codex 是 `~/.codex/skills/` 下的 `chiakis-video-skill/` 和 `chiaki/`；Antigravity 是 `~/.gemini/config/plugins/chiakis-video-skill/`。
- **卸载时要另外删的**（装依赖时写在别处）：`--venv` 的那个文件夹、`~/.chiaki-studio/`（记忆、`env.json`，默认还有人声分离的模型）、默认在 `~/.cache/chiaki-video/` 的 3D 模型和素材缓存，以及 `setup_env.py` 写的环境变量和 `--wire-mcp` 加的 Blender MCP 配置。
- **重装会清掉的**：安装目录里的一切。所以装依赖的那个文件夹（虚拟环境，下面的 `--venv`）要放在安装目录之外；Agent 问装到哪里时举的默认例子是安装目录里的 `.venv`，正好在里面，要换一个位置。下载到安装目录 `assets/fonts` 里的字体，重装后要再取一次。
- **不受影响的**：`~/.chiaki-studio/`（工作室记忆，以及依赖装在哪个 Python 的记录）、你做过的工程文件夹。

## 依赖 Dependencies

平时不用自己装：第一次做片，或者输入 `/chiaki setup`（也可以写 `/chiaki 检查依赖`，Codex 里是 `$chiaki setup`），Agent 先只读检查，再问三件事：装哪一套、装到哪里、要不要开工作室记忆（把你的偏好、踩过的坑和做过的片记下来，下一支片接着用；默认记在 `~/.chiaki-studio/`，可以关）。你同意后才安装，记忆只在第一次问。

自己动手是这两行：

```bash
python -X utf8 scripts/doctor.py
python -X utf8 scripts/setup_env.py --profile 2d --venv ../chiaki-venv
```

- 第一行只读，列出缺什么；加 `--json` 是给 Agent 读的版本。它末尾提示的 `pip install -r …` 装进的是当前的 Python，不留装在哪个 Python 的记录，照本页走就用第二行。
- 第二行必须带 `--venv <folder>` 或 `--current-python`，否则直接退出。加 `--dry-run` 只打印要做的事。
- 缺 Node.js 或浏览器时要先自己装：[Node.js](https://nodejs.org/) 22 或更高版本，Chrome、Chromium 或 Edge（Linux 上自动找到的只有 Chrome 和 Chromium，用 Edge 要把它的路径设给环境变量 `CHIAKI_CHROME`）；[Python](https://www.python.org/) 要 3.10 或更高版本。FFmpeg 不用单独装，Python 依赖里的 `imageio-ffmpeg` 带着一份。
- `--profile 2d`：核心依赖，加人声分离和逐字对齐；这两样工具要连 PyTorch 一起装，下载量以 GB 计（`scripts/tools/first_install_sim.py` 的说法，没有具体数字）。再加 `--no-stems` 就不装它们，是最小的安装，`setup_env.py` 自己的说明写的是约 180 MB；但给现成的歌做片要用到这两样工具。
- `--profile full`：再加抠图和深度图用的 PyTorch 视觉工具，脚本的说明写的是多 1.5 到 3 GB，模型权重在第一次使用时另外下载。
- Blender 的位置、3D 素材缓存和 Blender MCP 的配置是三个选项，装哪一套都能加：`--blender <path>`（Blender 程序的路径）、`--assets3d <folder>`、`--wire-mcp antigravity|codex|claude`。手动配置的做法见 [Blender 与 Blender MCP](blender-mcp.md)。`--profile 3d` 装的包和 `2d` 相同。
- 装进了哪个 Python，记在 `~/.chiaki-studio/env.json`。Agent 之后的 Python 命令，都用 `doctor.py --json` 结果里 `python_executable` 那个解释器。

## 别的 Agent Other agents

Claude Code、Codex 和 Antigravity 之外的 Agent 没有安装器，也不需要：把仓库克隆或解压到任意位置，让它读那个文件夹里的 [`SKILL.md`](../SKILL.md)。只要它能读文件、能运行 Node.js 和 Python 就能用；这时没有 `/chiaki` 指令，用一句话说要做什么，脚本按路径运行。

剪辑台的批注走工程文件夹里的信箱，是普通文件，只要 Node.js：

```bash
node scripts/new_project.mjs <project> --name "<film>" --agent "<your app>"
node scripts/studio/mailbox.mjs wait --project <project> --app "<your app>"
node scripts/studio/mailbox.mjs check --project <project>
```

第一行建工程并放好剪辑台的入口；第二行让 Agent 在后台等批注；Agent 不会被后台命令叫醒时用第三行：你发送之后对它说一句「看批注」，它运行这一行去取。完整的步骤在 [`references/production.md`](../references/production.md) 的「Framework tools」一节，全部指令在 [`commands/chiaki/SKILL.md`](../commands/chiaki/SKILL.md)。

## 环境变量 Environment

多数不用手动设置：`setup_env.py` 的选项会写好文件夹的位置（`--fonts-dir`、`--media-cache`、`--assets3d` 等）。Windows 上它写进用户环境变量；macOS 和 Linux 上只打印一行 `export`，要自己加进 shell 的配置。默认值以各脚本为准，这里只列名字。

- 程序的位置：`CHIAKI_CHROME`、`CHIAKI_FFMPEG`；`CHIAKI_BLENDER` 只有 `doctor.py` 读。
- 文件夹：`CHIAKI_FONTS`、`CHIAKI_ASSETS3D`、`CHIAKI_MEDIA_CACHE`、`CHIAKI_FOOTAGE_DIR`、`CHIAKI_STEM_MODELS`、`CHIAKI_MEMORY_DIR`、`HF_HOME`。
- 渲染队列：`CHIAKI_QUEUE_DIR`、`CHIAKI_WEB_SLOTS`；`CHIAKI_CPU=1` 让浏览器改用软件绘制。每个任务用几个渲染进程，用 `run_queue.py --max-workers` 调。按 `run_queue.py` 的默认设置，一台机器同时只跑一个浏览器任务，并且等到有 4 GB 空闲内存才开始。
- 可选的 key：出图用 `GEMINI_API_KEY`、`OPENAI_API_KEY`，或 `CHIAKI_IMAGE_API_URL`、`CHIAKI_IMAGE_API_KEY`、`CHIAKI_IMAGE_MODEL` 三个一起；素材用 `PEXELS_API_KEY`、`PIXABAY_API_KEY`、`FREESOUND_API_KEY`；下载 3D 模型用 `SKETCHFAB_TOKEN`、`BLENDERKIT_API_KEY`。

## 未验证的 Not yet verified

- 首次安装的模拟只在 Windows 上做过。macOS 和 Linux 的代码都写了，仓库里没有它们的运行记录。
- 剪辑台在 macOS 和 Linux 上的入口（`open-studio.command`、`open-studio.sh`）写好了，还没有在这两个系统上运行过；剪辑台自己的测试跑在无界面的 Chrome 里。
- 安装器覆盖 Claude Code、Codex 和 Antigravity 三个应用；在真实对话里收到过剪辑台批注的只有 Claude Code；别的 Agent 没有实测。
- 渲染（`render_fast.mjs`）和交付（`scripts/deliver.mjs`）先用 NVIDIA 显卡试编一帧，能用就用显卡编码；不能用就自动改用 FFmpeg 自带的软件编码（投稿版用 libx265 编两遍），出的文件一样，只是慢一些。`deliver.mjs --cpu` 可以强制走软件编码，报告里写着用了哪种。没有 N 卡的情况是在有 N 卡的电脑上把显卡藏起来模拟的，没有在真正没有 N 卡的电脑上试过；软件编码只试过短片，长片的投稿版能不能压在 199 MiB 以内还没测。

## 旧工程 Older projects

装了 2.0.0 不会改动已有的工程：它继续用自己那份引擎和 three.js。下面四条都是读代码得出的，没有实际运行过。

- 给旧工程加剪辑台的入口：`node scripts/new_project.mjs <project> --launcher-only --agent "<your app>"`。它只添加入口、`studio.json` 和 `work/review/README.md`，不动别的文件。入口里记着运行这条命令的那份技能的位置，那份挪了或删了就再运行一次。
- 这样生成的 `studio.json` 只列 `web/index.html`。工程里有好几个页面时，把其余的页面加进它的 `pages`。
- three.js r187 只有在把工程的 `web/lib/three` 整个文件夹换掉之后才进到旧工程里；换了之后，粗糙表面、反射和玻璃的样子会有差别，工程自己的三维代码也可能要改（见 [`references/3d.md`](../references/3d.md) 的「r160 → r187」一节）。新的文件夹是仓库里的 `assets/template/lib/three/`，整个复制过去覆盖，复制后在剪辑台里把这个工程重新渲一遍（缓存不会自己变黄）。
- 旧工程的引擎不读 `T3_CONFIG.rsAware`：在页面里加上这行声明，`--2k` 也仍是放大 1080p 的画布。要原生 2K，得换上 2.0.0 的 `engine.js` 和页面用到的库，工程自己的画布照 [`references/production.md`](../references/production.md) 的「Render scale」一条改。

1.7.0 起每一版改了什么，见[更新记录](../CHANGELOG.md)。
