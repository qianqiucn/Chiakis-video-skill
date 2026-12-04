# Blender 与 Blender MCP 安装配置

Blender 是可选的。从 2.0.0 起，三维镜头全部由 three.js 在页面里渲染，Blender 只用来建模，建好的模型导出成 glb 给页面用。纯 2D 的片子不需要它；只有要在 Blender 里自己建模，或者想用 Blender MCP 让 AI 连上开着的 Blender 窗口边建模边看，才需要照这一页配置。返回 [README](../README.md)。

Blender 这边只有两步：安装 Blender，配置 Blender MCP。免费 3D 素材库、AI 抠图和深度图工具都不依赖 Blender，各有一节放在后面。本页命令里的 `scripts/...` 都相对于技能文件夹（里面有 `scripts/` 的那一层），请在那个文件夹里打开终端运行。

## 第一步 安装 Blender

推荐 Blender 5.1+，或 4.2 LTS。官网下载页是 [blender.org/download](https://www.blender.org/download/)，也可以用下面的命令安装。

| 系统 | 安装命令 |
|---|---|
| **Windows** | `winget install BlenderFoundation.Blender`（或下载 `.msi` 一路下一步） |
| **macOS** | `brew install --cask blender`（或把 `Blender.app` 拖入「应用程序」） |
| **Linux** | `sudo snap install blender --classic` 或 `sudo apt install blender` |

- **装在非默认目录**：如果 Blender 解压或装在了默认目录之外，设一下环境变量 `CHIAKI_BLENDER`（`BLENDER_PATH` 也认），告诉 [`scripts/doctor.py`](../scripts/doctor.py) 它在哪里，Agent 再从体检报告里读到这个位置。不设的话，`scripts/doctor.py` 只在 PATH 和默认安装目录里找。没有哪个脚本会用这个变量去启动 Blender：在后台运行 `blender -b` 时，要么 Blender 在 PATH 上，要么在命令里写完整路径。
  ```powershell
  # Windows PowerShell（永久写入用户环境变量，重开终端生效）
  [Environment]::SetEnvironmentVariable("CHIAKI_BLENDER", "<文件夹>\blender.exe", "User")
  ```
  ```bash
  # macOS / Linux（写入 ~/.zshrc 或 ~/.bashrc）
  # macOS 上路径填 <文件夹>/Blender.app/Contents/MacOS/Blender
  export CHIAKI_BLENDER="<文件夹>/blender"
  ```
- **验收**：运行 `python -X utf8 scripts/doctor.py`，看到下面这一行，就说明找到了 Blender；开头是 `[OPT|WARN]` 则是没找到。
  ```text
    [OPT|OK  ] Blender (2.5D / 3D)        <Blender 的路径>
  ```

## 第二步 配置 Blender MCP

装好 Blender MCP 之后，AI 不仅能在后台写脚本建模、导出 glb，还能直接连上你屏幕上开着的 Blender 窗口，边建模边看；你也能亲手改模型，再让 AI 读回代码。镜头本身都在页面里渲。

按你的 Blender 版本二选一（不要两套同时开，避免抢 `9876` 端口）。

### 方案 A 官方 Blender Lab MCP

适用于 Blender 5.1+，推荐用这一套。官方 Blender Lab `MCP` 插件在 `127.0.0.1:9876` 上跑的是以 `\0` 结尾的原生 TCP JSON 协议；本仓库自带只用 Python 标准库写的桥接脚本 [`scripts/blender/mcp_bridge.py`](../scripts/blender/mcp_bridge.py)，没有第三方依赖，Antigravity、Claude Code 和 Codex 不用装 `uv` / `uvx` 就能接上。

1. **在 Blender 里装官方扩展**
   - 打开 Blender 5.1 / 5.2 或更新版本。
   - 用浏览器打开官方页 <https://www.blender.org/lab/mcp-server/>，把官方 `MCP` 扩展下载或拖入 Blender（或在 `Edit → Preferences → Get Extensions` 里安装）。
2. **启动本地 MCP 服务**
   - 在 Blender 里点 `Edit → Preferences → Add-ons`，搜索 `MCP`，勾选启用。
   - 展开插件设置，确认监听地址是 `127.0.0.1`、端口是 `9876`，点击 **Start MCP Server**（建议勾选 **Auto Start**，下次自动开）。
3. **测试官方 Socket 是否连通**
   ```bash
   python -X utf8 scripts/blender/mcp_bridge.py --check
   ```
   看到 `"status": "ok"` 和当前 Blender 窗口里的场景物体列表，就说明桥接已经连通。
4. **填进你的 AI 客户端**

   把下面的 `<你的技能绝对路径>` 换成技能文件夹（里面有 `scripts/` 的那一层）的绝对路径。用 [`scripts/install.py`](../scripts/install.py) 安装的，默认位置如下；直接克隆仓库的，就是克隆下来的文件夹。
   - Antigravity：`~/.gemini/config/plugins/chiakis-video-skill/skills/chiakis-video-skill`
   - Codex：`~/.codex/skills/chiakis-video-skill`
   - Claude Code：`~/.claude/skills/chiakis-video-skill`

   路径一律用正斜杠 `/`，Windows 上也一样（例如 `C:/Users/<用户名>/.claude/skills/chiakis-video-skill`）；上面三个默认位置里的 `~` 要换成你自己的用户文件夹再填。

   三个客户端的写法：
   - **Antigravity**：打开 `~/.gemini/config/mcp_config.json`（Windows 上是 `C:\Users\<用户名>\.gemini\config\mcp_config.json`），在 `mcpServers` 里加入：
     ```json
     {
       "mcpServers": {
         "blender": {
           "command": "python",
           "args": ["-X", "utf8", "<你的技能绝对路径>/scripts/blender/mcp_bridge.py"]
         }
       }
     }
     ```
     保存后在 Antigravity 侧栏的 `... → MCP Servers` 里刷新，就能看到 `blender_get_scene_info`、`blender_execute_python`、`blender_get_camera`、`blender_set_camera`、`blender_render_preview` 这 5 个工具。其中 `blender_set_camera` 和 `blender_render_preview` 是 2.0.0 之前留下的工具，镜头不靠它们出。
   - **Claude Code**：在终端运行一行：
     ```bash
     claude mcp add blender -- python -X utf8 "<你的技能绝对路径>/scripts/blender/mcp_bridge.py"
     ```
   - **Codex**：在 `~/.codex/config.toml` 末尾追加：
     ```toml
     [mcp_servers.blender]
     command = "python"
     args = ["-X", "utf8", "<你的技能绝对路径>/scripts/blender/mcp_bridge.py"]
     ```

### 方案 B 社区开源 blender-mcp

适用于 Blender 4.2+，基于 `uvx`。

1. **安装 uv**（用来启动 MCP 服务，不用另外配环境）
   ```powershell
   # Windows PowerShell
   powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
   ```
   ```bash
   # macOS / Linux
   curl -LsSf https://astral.sh/uv/install.sh | sh
   ```
2. **安装 Blender 插件 addon.py**
   - 打开 <https://github.com/ahujasid/blender-mcp>，下载 `addon.py`。
   - 打开 Blender，进 `Edit → Preferences → Add-ons`，点右上角的下拉箭头，选 `Install from Disk...`，选中 `addon.py`，勾选启用 **Interface: Blender MCP**。
   - 在 Blender 的 3D 视口里按键盘 `N` 呼出右侧边栏，切到 **BlenderMCP** 标签页，点 **Connect to Claude**。
3. **填进你的 AI 客户端**
   - **Antigravity**（`~/.gemini/config/mcp_config.json`）或 **Claude Desktop**：
     ```json
     {
       "mcpServers": {
         "blender": {
           "command": "uvx",
           "args": ["blender-mcp"]
         }
       }
     }
     ```
   - **Claude Code**：
     ```bash
     claude mcp add blender -- uvx blender-mcp
     ```

### 验证 MCP 是否连通

保持 Blender 开着，并且已经点了 `Start MCP Server`（方案 A）或 `Connect to Claude`（方案 B），在终端运行：

```bash
python -X utf8 scripts/doctor.py
```

看到下面两行都以 `[OPT|OK  ]` 开头，说明找到了 Blender，并且 `127.0.0.1:9876` 上有程序在监听：

```text
  [OPT|OK  ] Blender (2.5D / 3D)        <Blender 的路径>
  [OPT|OK  ] Blender MCP (live)         listening on 127.0.0.1:9876 (interactive look-dev ready)
```

`Blender MCP (live)` 这一行只是试着连一下 `9876` 端口，不检查 AI 客户端的配置；方案 A 要确认桥接真能和 Blender 对话，用上面的 `python -X utf8 scripts/blender/mcp_bridge.py --check`。第二行括号里的 `interactive look-dev ready` 是脚本沿用的旧说法，只表示端口连得上；灯光和画面效果都在页面里看。这两行都是可选项（`OPT`）：显示 `[OPT|WARN]` 只表示没找到 Blender，或者 MCP 没在运行，其余检查不受影响。

### 建模时的分工

- **边建模边看**：用开着的 Blender MCP，只做建模，比如捏形、倒角、展 UV，你在旁边看着。灯光、机位和布局等 glb 载进页面以后，在页面里定，也在页面里看效果。
- **跑建模脚本、导出 glb**：走后台的无头队列，不会卡住你开着的 Blender 窗口。
  ```bash
  python -X utf8 scripts/run_queue.py blender -- blender -b --python <建模脚本.py>
  ```
  [`scripts/run_queue.py`](../scripts/run_queue.py) 默认最多同时跑 2 个 Blender 任务，每个都等到有 4 GB 空闲内存才开始。命令里的 `blender` 要在 PATH 上，否则换成 Blender 的完整路径。没开 Blender 窗口或没装 MCP 时，建模脚本照样能在后台跑。
- **Blender 不渲任何一帧**：装没装 Blender，镜头都在页面里渲。

完整的规则在 [`references/3d.md`](../references/3d.md) 的 §5d。

## 免费 3D 素材库

这一节不需要 Blender。[`scripts/assets3d.py`](../scripts/assets3d.py)（纯 Python 标准库）直连 4 个免费 3D 素材库，下载的文件自动缓存到 `~/.cache/chiaki-video/assets3d`（可用 `CHIAKI_ASSETS3D` 改路径），并登记作者和许可协议，供片尾鸣谢用。模型默认下载 glTF，直接在页面里载入；BlenderKit 上只有 `.blend` 文件的素材，才要用 Blender 转成 glb。

- Poly Haven、ambientCG：不用注册，全部是 CC0。
- Sketchfab、BlenderKit：搜索不用登录，下载要用你自己的免费 Token。

```bash
# 1. 搜索。模型（--kind model）查 Poly Haven、Sketchfab 和 BlenderKit
#    加了 --license cc0,by，BlenderKit 上免版税（royalty-free）许可的模型会被滤掉；去掉这个参数才看得到
python -X utf8 scripts/assets3d.py search all "studio lamp" --kind model --license cc0,by
#    材质（--kind texture）和 HDRI（--kind hdri）查 Poly Haven、ambientCG 和 BlenderKit
python -X utf8 scripts/assets3d.py search all "wood floor" --kind texture
python -X utf8 scripts/assets3d.py search all "studio" --kind hdri

# 2. 下载 HDRI / PBR 材质 / 3D 模型，并记进工程的鸣谢清单
python -X utf8 scripts/assets3d.py get polyhaven studio_small_09 --res 2k --project <工程文件夹>
python -X utf8 scripts/assets3d.py get ambientcg WoodFloor051 --res 2k --project <工程文件夹>

# 3. 导出本片用到的全部 3D 素材的片尾鸣谢
python -X utf8 scripts/assets3d.py credits <工程文件夹>
```

- **在页面里用**：下载的模型用 `T3.three.loadGLB` 载入（在 [`assets/template/lib/three_kit.js`](../assets/template/lib/three_kit.js) 里，要先加载 [`assets/template/lib/three/GLTFLoader.classic.js`](../assets/template/lib/three/GLTFLoader.classic.js)；示例见 [`assets/examples/gltf_demo/`](../assets/examples/gltf_demo/)），HDRI 用作场景的环境，2D 抠图卡片用 [`assets/template/lib/card3d.js`](../assets/template/lib/card3d.js)。
- **在 Blender 建模脚本里用**：[`scripts/blender/asset_lib.py`](../scripts/blender/asset_lib.py) 提供 `AL.find(...)`、`AL.use_hdri(...)`、`AL.pbr_material(...)`、`AL.import_model(...)`。
- **Sketchfab 和 BlenderKit 的 Token**（可选）：搜索不用登录，下载才要。把你自己的免费 Token 写进素材库文件夹里的 `tokens.json`，内容是 `{"sketchfab": "...", "blenderkit": "..."}`；素材库文件夹默认是 `~/.cache/chiaki-video/assets3d/`，设了 `CHIAKI_ASSETS3D` 就是它指向的文件夹。Token 由你本人填写，不交给 Agent 代填。也可以改设环境变量 `SKETCHFAB_TOKEN` / `BLENDERKIT_API_KEY`。

## AI 抠图与深度图

这一节也不需要 Blender。[`scripts/vision/cutout.py`](../scripts/vision/cutout.py)（MIT，2K 抠图）、[`scripts/vision/part_cutout.py`](../scripts/vision/part_cutout.py)（19 类动漫部位、头发单层精拆）和 [`scripts/vision/depth.py`](../scripts/vision/depth.py)（16-bit 深度图）都是可选工具：前两个出 2D 图层，深度图给页面里的浮雕用。要用它们，推荐运行 [`scripts/setup_env.py`](../scripts/setup_env.py) 的 `full` 档，大约多占 1.5–3 GB：

```bash
python -X utf8 scripts/setup_env.py --profile full --venv "<文件夹>"
```

`--venv "<文件夹>"` 可以换成 `--current-python`，装进当前的 Python；`--venv`、`--current-python` 和只配路径不装包的 `--skip-pip` 三个里一个都不给，脚本会直接退出。再加上 `--hf-home "<文件夹>"`，可以把模型缓存放到 C 盘之外。Windows 和 Linux 上检测到 N 卡时，脚本自动安装 CUDA `cu128` 版 PyTorch。也可以手动安装：

```bash
# Windows / Linux，NVIDIA 显卡（推荐）：先装 CUDA 版 PyTorch，再装视觉包
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128
pip install "transformers<5" "huggingface_hub<1" timm einops kornia
```
