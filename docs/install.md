# 安装说明

[README](../README.md) 的三步够用时，不必读这一页。macOS 和 Linux 上，`python` 可能要写成 `python3`。

## 装到哪

| 命令 | 装到 |
|---|---|
| `python -X utf8 scripts/install.py claude` | `~/.claude/skills/chiaki-video` |
| `python -X utf8 scripts/install.py codex` | `~/.codex/skills/chiaki-video` |
| `python -X utf8 scripts/install.py antigravity` | `~/.gemini/config/plugins/chiaki-video` |
| `python -X utf8 scripts/install.py 某个文件夹` | `某个文件夹/chiaki-video` |

- 可以一次写几个，例如 `install.py claude codex`。
- 加 `--dry-run` 只说要装到哪，不动磁盘。
- `install.py --check` 只看这台电脑缺什么。
- 没有 git，在仓库页面点「Code」再点「Download ZIP」，解压后运行同一行。

Agent 要能在你的电脑上运行命令、读写文件。只能聊天的网页版用不了。

## 要有的东西

| 东西 | 做什么用 | 怎么装 |
|---|---|---|
| Node.js 22 以上 | 渲染、审片室 | https://nodejs.org |
| Python 3.10 以上 | 开片、量拍、素材库 | https://www.python.org |
| Chrome 或 Edge | 逐格截图 | 装好就行，会自己找到 |
| Python 包和 FFmpeg | 编码、量画面、处理字体 | `python -m pip install -r requirements.txt`，里面带着 FFmpeg |
| Blender（可选） | 要实体质感的 3D | https://www.blender.org |
| torch、transformers（可选） | 抠图、算深度 | 用到时 Agent 会问你 |

装在不常见的地方，告诉它在哪：

```bash
python -X utf8 scripts/_paths.py                       # 现在各样东西找到了哪
python -X utf8 scripts/_paths.py set ffmpeg 完整路径
```

内存紧的电脑，渲染会先等空出来再开始；同一时间只开一个浏览器渲染，别的排队。

## 你自己的东西

都在 `~/.chiaki-video/`，更新和重装不会动：

| 文件 | 是什么 |
|---|---|
| `我的要求.md`、`我的品味.md` | 你说过「以后都这样」的 |
| `config.json` | 工具放在哪、默认怎么分工 |
| `packs/` | 你自己加的片种 |
| `library/`、`fonts/` | 下载过的素材和字体 |
| `keys/` | 你自己填的密钥，Agent 不读出来 |

## 更新和卸载

- **更新**：在仓库里运行 `git pull`，再运行一次同样的安装命令。素材库用 `python -X utf8 scripts/library.py update`。
- **卸载**：删掉上面表里的那个 `chiaki-video` 文件夹。连自己的设置和素材也不要了，再删 `~/.chiaki-video/`。做过的片子在你自己的文件夹里，不受影响。

## 从 2.x 过来

R2 用新的名字 `chiaki-video`，不会盖掉旧的 `chiakis-video-skill`。旧的不用了，把这些挪走：

- Claude Code：`~/.claude/skills/chiakis-video-skill`、`~/.claude/commands/chiaki.md`、`~/.claude/agents/` 里的 `chiaki-writer.md`、`chiaki-builder.md`、`chiaki-reviewer.md`
- Codex：`~/.codex/skills/chiakis-video-skill`、`~/.codex/skills/chiaki`
- Antigravity：`~/.gemini/config/plugins/chiakis-video-skill`

想继续用旧版，切到标签 `v2.1.1`，照那一版的 README 装。
