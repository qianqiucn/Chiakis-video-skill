// 本机的 Chrome 和 ffmpeg 放在哪：环境变量 → ~/.chiaki-video/config.json → 常见位置。和 _paths.py 同一份设置。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
let conf = {}; try { conf = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.chiaki-video', 'config.json'), 'utf8')); } catch {}
export const get = (key) => (process.env['CHIAKI_' + key.toUpperCase()] || conf[key] || '').trim();
const first = (...list) => list.find((p) => p && fs.existsSync(p));
export const CHROME = first(get('chrome'), ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d, 'Google/Chrome/Application/chrome.exe')),
  ...[process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES].filter(Boolean).map((d) => path.join(d, 'Microsoft/Edge/Application/msedge.exe')),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium') || 'chrome';
export function findFfmpeg() {
  const own = first(get('ffmpeg')); if (own) return own;
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg', hit = first(...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, exe))); if (hit) return hit;
  const dir = path.join(get('pylibs') || '?', 'imageio_ffmpeg', 'binaries');
  try { const f = fs.readdirSync(dir).find((n) => /^ffmpeg/i.test(n)); if (f) return path.join(dir, f); } catch {}
  return 'ffmpeg';
}
