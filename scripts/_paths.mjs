// 本机的 Chrome 和 ffmpeg 放在哪：环境变量 → ~/.chiaki-video/config.json → 常见位置。和 _paths.py 同一份设置。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
let conf = {}; try { conf = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.chiaki-video', 'config.json'), 'utf8')); } catch {}
export const get = (key) => (process.env['CHIAKI_' + key.toUpperCase()] || conf[key] || '').trim();
const first = (...list) => list.find((p) => p && fs.existsSync(p));
export const CHROME = first(get('chrome'), ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d, 'Google/Chrome/Application/chrome.exe')),
  ...[process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES].filter(Boolean).map((d) => path.join(d, 'Microsoft/Edge/Application/msedge.exe')),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge') || '';
/** the browser, or a plain sentence saying how to get one */
export function needChrome() { if (!CHROME) { console.error('找不到 Chrome 或 Edge：装好，或运行 python -X utf8 scripts/_paths.py set chrome 完整路径'); process.exit(1); } return CHROME; }
/** what the browser needs to use the graphics card, by system */
export const GPU_FLAGS = [...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), '--enable-gpu-rasterization', '--ignore-gpu-blocklist'];
export function findFfmpeg() {
  const own = first(get('ffmpeg')); if (own) return own;
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg', hit = first(...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, exe))); if (hit) return hit;
  const dir = path.join(get('pylibs') || '?', 'imageio_ffmpeg', 'binaries');
  try { const f = fs.readdirSync(dir).find((n) => /^ffmpeg/i.test(n)); if (f) return path.join(dir, f); } catch {}
  for (const py of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {   // the one pip installed with requirements.txt
    try { const f = (spawnSync(py, ['-c', 'import imageio_ffmpeg as f; print(f.get_ffmpeg_exe())'], { encoding: 'utf8', windowsHide: true }).stdout || '').trim(); if (f && fs.existsSync(f)) return f; } catch {}
  }
  return 'ffmpeg';
}
