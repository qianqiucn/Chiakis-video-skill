// Atomic one-command film delivery pipeline (Task G): renders 2K silent parts, verifies frame counts,
// joins parts, encodes float master WAV -> 48 kHz / 24-bit FLAC and muxes without -shortest into the
// 2K master, encodes the Bilibili upload copy (HEVC + copied FLAC <= 199 MiB) and 720p phone copy
// (AAC 192k), runs native_check (report-only), contact sheet, loudness/true-peak measurement, and
// 16x9 luma re-render spot-check, then writes delivery_report.md and delivery_report.json.
//
// Run through scripts/run_queue.py web --lane delivery:
//   python -I -B -X utf8 scripts/run_queue.py web --lane delivery -- node scripts/deliver.mjs <deliver.json> [--dry] [--force] [--cpu]
//
// Task JSON format (relative paths resolved against deliver.json's directory):
//   {
//     "name": "片名", "outDir": "out", "fps": 24, "grain": true,
//     "master": "work/master.wav", "maxMb": 480,
//     "parts": [ { "page": "web/index.html", "start": 0, "end": 70 } ]
//   }
//   Optional fields: part.query, part.allow, part.expectedFrames (or part.frames), top-level expectedFrames.
//
// Safety & atomicity:
//   - All deliverables and reports are written to *.part.* first and atomically renamed on success.
//   - Refuses to overwrite existing <name>_2K.mp4 / <name>_投稿版.mp4 / <name>_720p.mp4 unless --force.
//   - Never deletes any previous version's deliverables (only cleans its own _deliver_tmp/ folder).
//   - Uses ffmpeg -i only (no ffprobe dependency).
//   - Encoders: NVENC (hevc_nvenc, h264_nvenc) where a one-frame test encode on it succeeds, else libx265 (two passes,
//     to land on the upload bitrate) and libx264; --cpu forces the software encoders and renders the parts with --cpu.
//   - Never falls back to AAC if ffmpeg refuses FLAC in MP4.
//   - --dry prints the exact command sequence matching real execution without writing any file (exit 0).
//
// Exit codes:
//   0 = all hard checks passed
//   2 = deliverables and reports written, but one or more hard checks failed
//   1 = usage/config error, missing input, refused overwrite, or fatal render/ffmpeg error
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { findFfmpeg, encoderWorks } from './_cdp.mjs';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const NODE_BIN = process.execPath.replace(/\\/g, '/');
const UPLOAD_MAX_BYTES = 199 * 1024 * 1024;
const PHONE_WARN_BYTES = 30 * 1024 * 1024;
const GRAY_W = 160;
const GRAY_H = 90;
const CELL_ROWS = 9;
const CELL_COLS = 16;
const RERENDER_DIFF_FLAG = 6;
const DEFAULT_FLAC_MBPS = 1.81;

const USAGE = [
  'usage: python -I -B -X utf8 scripts/run_queue.py web --lane delivery -- \\',
  '         node scripts/deliver.mjs <deliver.json> [--dry] [--force] [--cpu] [--expect-frames N] [--self-test]',
  '  --dry             print the exact commands that would execute; write no files; exit 0',
  '  --force           allow overwriting existing <name>_2K.mp4 / <name>_投稿版.mp4 / <name>_720p.mp4',
  '  --cpu             encode in software (libx265 / libx264) even where NVENC works; the parts render with --cpu',
  '  --expect-frames N optional total expected frame count assertion (hard check)',
  '  --self-test       run pure unit checks (no Chrome / no media written)',
  '  exit:             0 = all hard checks pass; 2 = files written but hard check failed; 1 = fatal error',
].join('\n');

export const toPosix = (p) => String(p).replace(/\\/g, '/');
const pad2 = (n) => String(n).padStart(2, '0');
const pad6 = (n) => String(n).padStart(6, '0');

export function quoteArg(arg) {
  const s = String(arg);
  if (s === '') return '""';
  if (/^[A-Za-z0-9_./:=,+\-@]+$/.test(s)) return s;
  return '"' + s.replace(/(["\\])/g, '\\$1') + '"';
}

export function formatCmd(argv) {
  return argv.map(quoteArg).join(' ');
}

export function expectedPartFrames(start, end, fps) {
  return Math.round(end * fps) - Math.round(start * fps);
}

export function splitPartMaxMb(maxMb, partDur, totalDur) {
  if (!(totalDur > 0)) return Math.max(10, Math.round(maxMb));
  return Math.max(10, Math.round((maxMb * partDur) / totalDur));
}

/** Upload video bitrate formula from references/production.md «Delivery to a phone». */
export function computeUploadBitrateMbps(totalSec, flacMbps = DEFAULT_FLAC_MBPS) {
  const flac = Number.isFinite(flacMbps) && flacMbps > 0 ? flacMbps : DEFAULT_FLAC_MBPS;
  const raw = (199 * 8.39) / totalSec - flac - 0.1;
  return Math.min(6.7, Math.max(0.5, raw));
}

// Encoder choice. Each NVENC probe carries the options its real encode uses, so an older driver that lacks a preset
// fails the probe rather than the delivery.
export const NVENC_PROBE = {
  upload: ['-c:v', 'hevc_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-multipass', 'fullres', '-profile:v', 'main'],
  phone: ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-pix_fmt', 'yuv420p'],
};
export function pickEncoders(works, { cpu = false } = {}) {
  return {
    upload: !cpu && works(NVENC_PROBE.upload) ? 'hevc_nvenc' : 'libx265',
    phone: !cpu && works(NVENC_PROBE.phone) ? 'h264_nvenc' : 'libx264',
  };
}

// The upload copy's video options. NVENC holds the bitrate in one multipass run; libx265 takes two passes to land on
// it, and both passes must carry the same rate and GOP options (x265 refuses a second pass whose keyint differs).
export function uploadVideoArgs(encoder, bvMbps) {
  const rate = ['-b:v', `${bvMbps.toFixed(2)}M`, '-maxrate', '10M', '-bufsize', '14M'];
  if (encoder === 'hevc_nvenc') {
    return ['-c:v', 'hevc_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-multipass', 'fullres', ...rate,
      '-spatial-aq', '1', '-temporal-aq', '1', '-profile:v', 'main', '-tag:v', 'hvc1', '-g', '120'];
  }
  return ['-c:v', 'libx265', '-preset', 'medium', ...rate, '-profile:v', 'main', '-pix_fmt', 'yuv420p',
    '-tag:v', 'hvc1', '-g', '120', '-x265-params', 'log-level=error'];
}

export function phoneVideoArgs(encoder) {
  return encoder === 'h264_nvenc'
    ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', '24', '-b:v', '0', '-maxrate', '2.5M', '-bufsize', '5M', '-pix_fmt', 'yuv420p']
    : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-maxrate', '2.5M', '-bufsize', '5M', '-pix_fmt', 'yuv420p'];
}

export function sampleFramesEvery2s(start, end, fps) {
  const f0 = Math.round(start * fps);
  const f1 = Math.round(end * fps) - 1;
  const step = Math.max(1, Math.round(2 * fps));
  const out = [];
  for (let f = f0; f <= f1; f += step) out.push(f);
  return out;
}

export function computeSheetGrid(totalFrames, fps) {
  const step = Math.max(1, Math.round(2 * fps));
  const count = Math.max(1, Math.floor(Math.max(0, totalFrames - 1) / step) + 1);
  const cols = count <= 6 ? count : Math.min(10, Math.ceil(Math.sqrt(count)));
  const rows = Math.ceil(count / cols);
  const tileW = cols <= 4 ? 480 : (cols <= 6 ? 320 : 240);
  return { step, count, cols, rows, tileW };
}

export function parseFrameCount(stderr) {
  let last = null;
  const re = /frame=\s*(\d+)/g;
  let m;
  while ((m = re.exec(String(stderr || '')))) last = Number(m[1]);
  return last;
}

export function parseHmsToSeconds(hms) {
  const m = /(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(hms || ''));
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export function parseFfmpegInfo(stderr) {
  const text = String(stderr || '');
  const durM = /Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)(?:,\s*start:\s*([+-]?\d+(?:\.\d+)?))?(?:,\s*bitrate:\s*(\d+)\s*kb\/s)?/i.exec(text);
  const videoLine = text.split(/\r?\n/).find((l) => /Stream\s+#\d+:\d+.*:\s*Video:/i.test(l)) || '';
  const audioLine = text.split(/\r?\n/).find((l) => /Stream\s+#\d+:\d+.*:\s*Audio:/i.test(l)) || '';

  const vCodecM = /Video:\s*([^,(]+)/i.exec(videoLine);
  const vResM = /,\s*(\d{2,5}x\d{2,5})\b/.exec(videoLine);
  const vFpsM = /,\s*(\d+(?:\.\d+)?)\s*fps\b/i.exec(videoLine);
  const vBrM = /,\s*(\d+)\s*kb\/s\b/i.exec(videoLine);

  const aCodecM = /Audio:\s*([^,(]+)/i.exec(audioLine);
  const aRateM = /\b(\d+)\s*Hz\b/i.exec(audioLine);
  const aBitM = /\b(\d+)\s*bit\b/i.exec(audioLine);
  const aBrM = /,\s*(\d+)\s*kb\/s\b/i.exec(audioLine);

  return {
    durationSec: durM ? parseHmsToSeconds(durM[1]) : null,
    durationRaw: durM ? durM[1] : null,
    bitrateKbps: durM && durM[3] ? Number(durM[3]) : null,
    videoLine: videoLine.trim(),
    audioLine: audioLine.trim(),
    video: videoLine ? {
      codec: vCodecM ? vCodecM[1].trim() : null,
      resolution: vResM ? vResM[1] : null,
      fps: vFpsM ? Number(vFpsM[1]) : null,
      bitrateKbps: vBrM ? Number(vBrM[1]) : null,
    } : null,
    audio: audioLine ? {
      codec: aCodecM ? aCodecM[1].trim() : null,
      sampleRateHz: aRateM ? Number(aRateM[1]) : null,
      bitDepth: aBitM ? Number(aBitM[1]) : null,
      bitrateKbps: aBrM ? Number(aBrM[1]) : null,
    } : null,
    hasFlac48k24bit: Boolean(
      audioLine &&
      /\bflac\b/i.test(audioLine) &&
      /\b48000\s*Hz\b/i.test(audioLine) &&
      /\b24\s*bit\b/i.test(audioLine)
    ),
  };
}

export function parseAudioDuration(stderr, sampleRateHz = 48000) {
  const text = String(stderr || '');
  let timeSec = null;
  const timeRe = /time=(\d+:\d+:\d+(?:\.\d+)?)/g;
  let m;
  while ((m = timeRe.exec(text))) timeSec = parseHmsToSeconds(m[1]);

  let samples = null;
  const sampRe = /Number of samples:\s*(\d+)/gi;
  while ((m = sampRe.exec(text))) samples = Number(m[1]);

  if (samples != null && Number.isFinite(sampleRateHz) && sampleRateHz > 0) {
    const bySamples = samples / sampleRateHz;
    if (timeSec == null || Math.abs(bySamples - timeSec) <= 0.05) {
      return { durationSec: bySamples, samples, timeSec, method: 'astats_samples' };
    }
  }
  return { durationSec: timeSec, samples, timeSec, method: 'ffmpeg_time' };
}

export function parseMd5(stdout) {
  const m = /MD5=([0-9a-fA-F]{32})/.exec(String(stdout || ''));
  return m ? m[1].toLowerCase() : null;
}

export function parsePsnr(stderr) {
  const text = String(stderr || '');
  const re = /PSNR\s+y:([^\s]+)\s+u:([^\s]+)\s+v:([^\s]+)\s+average:([^\s]+)\s+min:([^\s]+)\s+max:([^\s]+)/g;
  let m;
  let last = null;
  while ((m = re.exec(text))) last = m;
  if (!last) return null;
  const num = (s) => (/^inf$/i.test(s) ? Infinity : Number(s));
  return {
    y: num(last[1]),
    u: num(last[2]),
    v: num(last[3]),
    average: num(last[4]),
    min: num(last[5]),
    max: num(last[6]),
    raw: last[0],
  };
}

export function parseEbur128(stderr) {
  const text = String(stderr || '');
  const iM = /Integrated loudness:\s*\r?\n\s*I:\s*([+-]?\d+(?:\.\d+)?)\s*LUFS/i.exec(text);
  const lraM = /Loudness range:\s*\r?\n\s*LRA:\s*([+-]?\d+(?:\.\d+)?)\s*LU/i.exec(text);
  const peakM = /True peak:\s*\r?\n\s*Peak:\s*([+-]?\d+(?:\.\d+)?)\s*dB(?:FS|TP)/i.exec(text);
  return {
    integratedLufs: iM ? Number(iM[1]) : null,
    lraLu: lraM ? Number(lraM[1]) : null,
    truePeakDbtp: peakM ? Number(peakM[1]) : null,
  };
}

/** Exact compare_spans.py 16x9 cell mean luma comparison on two 160x90 uint8 gray frames. */
export function compareGray16x9(bufA, bufB) {
  const expected = GRAY_W * GRAY_H;
  if (!Buffer.isBuffer(bufA) || !Buffer.isBuffer(bufB) || bufA.length !== expected || bufB.length !== expected) {
    throw new Error(`compareGray16x9 expects two ${expected}-byte buffers (got ${bufA?.length}, ${bufB?.length})`);
  }
  const cellH = GRAY_H / CELL_ROWS; // 10
  const cellW = GRAY_W / CELL_COLS; // 10
  const cellN = cellH * cellW;      // 100
  let sumA = 0;
  let sumB = 0;
  let maxCell = 0;
  let worstRow = 0;
  let worstCol = 0;

  for (let r = 0; r < CELL_ROWS; r++) {
    for (let c = 0; c < CELL_COLS; c++) {
      let cA = 0;
      let cB = 0;
      const y0 = r * cellH;
      const x0 = c * cellW;
      for (let dy = 0; dy < cellH; dy++) {
        const rowOff = (y0 + dy) * GRAY_W + x0;
        for (let dx = 0; dx < cellW; dx++) {
          cA += bufA[rowOff + dx];
          cB += bufB[rowOff + dx];
        }
      }
      sumA += cA;
      sumB += cB;
      const diff = Math.abs(cB / cellN - cA / cellN);
      if (diff > maxCell) {
        maxCell = diff;
        worstRow = r;
        worstCol = c;
      }
    }
  }
  const meanA = sumA / expected;
  const meanB = sumB / expected;
  return {
    meanA: +meanA.toFixed(4),
    meanB: +meanB.toFixed(4),
    dMean: +(meanB - meanA).toFixed(4),
    maxCell: +maxCell.toFixed(4),
    worstCell: [worstRow, worstCol],
  };
}

export function validateConfig(raw, cfgDir, cliExpectFrames = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('deliver.json root must be a JSON object');
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) throw new Error('deliver.json: missing or empty "name"');
  if (/[\\/:*?"<>|]/.test(name)) throw new Error(`deliver.json: "name" contains illegal filename characters: ${name}`);

  const outDir = path.resolve(cfgDir, typeof raw.outDir === 'string' && raw.outDir.trim() ? raw.outDir : 'out');
  const fps = raw.fps == null ? 24 : Number(raw.fps);
  if (!Number.isFinite(fps) || fps <= 0) throw new Error(`deliver.json: invalid "fps": ${raw.fps}`);

  const grain = Boolean(raw.grain);
  const maxMb = raw.maxMb == null ? 480 : Number(raw.maxMb);
  if (!Number.isFinite(maxMb) || maxMb <= 0) throw new Error(`deliver.json: invalid "maxMb": ${raw.maxMb}`);

  if (typeof raw.master !== 'string' || !raw.master.trim()) {
    throw new Error('deliver.json: missing or empty "master" audio path');
  }
  const masterPath = path.resolve(cfgDir, raw.master);

  if (!Array.isArray(raw.parts) || raw.parts.length === 0) {
    throw new Error('deliver.json: "parts" must be a non-empty array');
  }

  let totalFormulaFrames = 0;
  let globalOffset = 0;
  const parts = raw.parts.map((p, idx) => {
    if (!p || typeof p !== 'object') throw new Error(`deliver.json: parts[${idx}] must be an object`);
    if (typeof p.page !== 'string' || !p.page.trim()) throw new Error(`deliver.json: parts[${idx}].page is required`);
    const pagePath = path.resolve(cfgDir, p.page);
    const start = Number(p.start);
    const end = Number(p.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      throw new Error(`deliver.json: parts[${idx}] invalid range start=${p.start} end=${p.end}`);
    }
    const formulaFrames = expectedPartFrames(start, end, fps);
    if (!(formulaFrames > 0)) {
      throw new Error(`deliver.json: parts[${idx}] produces 0 frames (start=${start}, end=${end}, fps=${fps})`);
    }
    const declRaw = p.expectedFrames ?? p.frames ?? null;
    let declaredFrames = null;
    if (declRaw != null) {
      const n = Number(declRaw);
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`deliver.json: parts[${idx}].expectedFrames must be a positive integer (got ${declRaw})`);
      }
      declaredFrames = n;
    }
    const query = typeof p.query === 'string' ? p.query : '';
    const allow = p.allow == null ? [] : (Array.isArray(p.allow) ? p.allow.map(String) : [String(p.allow)]);
    const sampleFrames = sampleFramesEvery2s(start, end, fps);
    const f0 = Math.round(start * fps);
    const rec = {
      index: idx,
      tag: `part_${pad2(idx + 1)}`,
      pagePath,
      start,
      end,
      f0,
      formulaFrames,
      declaredFrames,
      durSec: formulaFrames / fps,
      globalStartFrame: globalOffset,
      query,
      allow,
      sampleFrames,
    };
    totalFormulaFrames += formulaFrames;
    globalOffset += formulaFrames;
    return rec;
  });

  let declaredTotalFrames = null;
  if (cliExpectFrames != null) {
    if (!Number.isInteger(cliExpectFrames) || cliExpectFrames <= 0) {
      throw new Error(`invalid --expect-frames value: ${cliExpectFrames}`);
    }
    declaredTotalFrames = cliExpectFrames;
  } else if (raw.expectedFrames != null) {
    const n = Number(raw.expectedFrames);
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`deliver.json: expectedFrames must be a positive integer (got ${raw.expectedFrames})`);
    }
    declaredTotalFrames = n;
  } else if (parts.some((p) => p.declaredFrames != null)) {
    declaredTotalFrames = parts.reduce((s, p) => s + (p.declaredFrames ?? p.formulaFrames), 0);
  }

  return {
    name,
    outDir,
    fps,
    grain,
    maxMb,
    masterPath,
    parts,
    totalFormulaFrames,
    totalDurSec: totalFormulaFrames / fps,
    declaredTotalFrames,
  };
}

function buildPaths(cfg) {
  const tmpDir = path.join(cfg.outDir, '_deliver_tmp');
  const partPaths = cfg.parts.map((p) => ({
    baseOut: path.join(tmpDir, `${p.tag}.mp4`),
    rendered2k: path.join(tmpDir, `${p.tag}_2k.mp4`),
    nativeJson: path.join(tmpDir, `native_${p.tag}.json`),
    recheckDir: path.join(tmpDir, `recheck_${p.tag}`),
  }));
  const multiPart = cfg.parts.length > 1;
  const concatList = path.join(tmpDir, 'concat.txt');
  const joinedPart = path.join(tmpDir, 'joined.part.mp4');
  const joinedVideo = multiPart ? path.join(tmpDir, 'joined.mp4') : partPaths[0].rendered2k;
  const tmpFlac = path.join(tmpDir, 'master.flac');
  const x265Log = path.join(tmpDir, 'x265_upload');

  const masterOut = path.join(cfg.outDir, `${cfg.name}_2K.mp4`);
  const masterPart = path.join(cfg.outDir, `${cfg.name}_2K.part.mp4`);
  const uploadOut = path.join(cfg.outDir, `${cfg.name}_投稿版.mp4`);
  const uploadPart = path.join(cfg.outDir, `${cfg.name}_投稿版.part.mp4`);
  const phoneOut = path.join(cfg.outDir, `${cfg.name}_720p.mp4`);
  const phonePart = path.join(cfg.outDir, `${cfg.name}_720p.part.mp4`);
  const sheetOut = path.join(cfg.outDir, `${cfg.name}_sheet.jpg`);
  const sheetPart = path.join(cfg.outDir, `${cfg.name}_sheet.part.jpg`);
  const reportMdOut = path.join(cfg.outDir, 'delivery_report.md');
  const reportMdPart = path.join(cfg.outDir, 'delivery_report.part.md');
  const reportJsonOut = path.join(cfg.outDir, 'delivery_report.json');
  const reportJsonPart = path.join(cfg.outDir, 'delivery_report.part.json');

  return {
    tmpDir,
    partPaths,
    multiPart,
    concatList,
    joinedPart,
    joinedVideo,
    tmpFlac,
    x265Log,
    masterOut,
    masterPart,
    uploadOut,
    uploadPart,
    phoneOut,
    phonePart,
    sheetOut,
    sheetPart,
    reportMdOut,
    reportMdPart,
    reportJsonOut,
    reportJsonPart,
  };
}

function buildCommands(cfg, paths, ff, { encoders, cpu = false, flacMbps = DEFAULT_FLAC_MBPS }) {
  const cmds = [];
  const add = (id, argv, meta = {}) => cmds.push({ id, argv, cmd: formatCmd(argv), ...meta });

  // Step 1: silent 2K render per part
  for (const p of cfg.parts) {
    const pp = paths.partPaths[p.index];
    const partMaxMb = splitPartMaxMb(cfg.maxMb, p.durSec, cfg.totalDurSec);
    const argv = [
      NODE_BIN,
      toPosix(path.join(SCRIPTS_DIR, 'render_fast.mjs')),
      toPosix(p.pagePath),
      String(p.start),
      String(p.end),
      toPosix(pp.baseOut),
      '--fps', String(cfg.fps),
      '--2k',
      '--max-mb', String(partMaxMb),
    ];
    if (cfg.grain) argv.push('--grain');
    if (cpu) argv.push('--cpu');
    if (p.query) argv.push('--query', p.query);
    add(`step1_render_${p.tag}`, argv, { step: 1, partIndex: p.index, partMaxMb });
  }

  // Step 2: frame count per part
  for (const p of cfg.parts) {
    const pp = paths.partPaths[p.index];
    add(`step2_count_${p.tag}`, [
      ff, '-hide_banner', '-i', toPosix(pp.rendered2k), '-map', '0:v', '-c', 'copy', '-f', 'null', '-',
    ], { step: 2, partIndex: p.index });
  }

  // Step 3: concat when multi-part
  if (paths.multiPart) {
    add('step3_concat', [
      ff, '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'concat', '-safe', '0', '-i', toPosix(paths.concatList),
      '-c', 'copy', toPosix(paths.joinedPart),
    ], { step: 3 });
  }

  // Step 4: inspect master WAV, encode 48kHz/24bit FLAC, mux into 2K master (NO -shortest)
  add('step4a_inspect_master_wav', [ff, '-hide_banner', '-i', toPosix(cfg.masterPath)], { step: 4 });
  add('step4b_encode_flac', [
    ff, '-hide_banner', '-y', '-i', toPosix(cfg.masterPath),
    '-af', 'aresample=48000:filter_type=kaiser:kaiser_beta=12:filter_size=128:phase_shift=14:cutoff=0.97',
    '-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24',
    toPosix(paths.tmpFlac),
  ], { step: 4 });
  add('step4c_mux_2k_master', [
    ff, '-hide_banner', '-y',
    '-i', toPosix(paths.joinedVideo),
    '-i', toPosix(paths.tmpFlac),
    '-map', '0:v', '-map', '1:a',
    '-c:v', 'copy', '-c:a', 'copy',
    '-movflags', '+faststart',
    toPosix(paths.masterPart),
  ], { step: 4 });

  // Step 5: verify 2K master (frames, stream spec, audio duration, audio MD5)
  add('step5a_master_frames', [
    ff, '-hide_banner', '-i', toPosix(paths.masterOut), '-map', '0:v', '-c', 'copy', '-f', 'null', '-',
  ], { step: 5 });
  add('step5b_master_info', [ff, '-hide_banner', '-i', toPosix(paths.masterOut)], { step: 5 });
  add('step5c_master_audio_dur', [
    ff, '-hide_banner', '-i', toPosix(paths.masterOut), '-map', '0:a', '-af', 'astats=metadata=0:reset=0', '-f', 'null', '-',
  ], { step: 5 });
  add('step5d_flac_md5', [
    ff, '-hide_banner', '-loglevel', 'error', '-i', toPosix(paths.tmpFlac), '-map', '0:a', '-f', 'md5', '-',
  ], { step: 5 });
  add('step5d_master_audio_md5', [
    ff, '-hide_banner', '-loglevel', 'error', '-i', toPosix(paths.masterOut), '-map', '0:a', '-f', 'md5', '-',
  ], { step: 5 });

  // Step 6: Bilibili upload copy (HEVC: NVENC, or libx265 in two passes; copied FLAC, -g 120) + inspect + PSNR
  const bvMbps = computeUploadBitrateMbps(cfg.totalDurSec, flacMbps);
  const vUpload = uploadVideoArgs(encoders.upload, bvMbps);
  const twoPass = encoders.upload === 'libx265' ? ['-passlogfile', toPosix(paths.x265Log)] : null;
  if (twoPass) {
    add('step6a0_upload_pass1', [
      ff, '-hide_banner', '-y', '-i', toPosix(paths.masterOut),
      '-map', '0:v', '-an', ...vUpload, '-pass', '1', ...twoPass, '-f', 'null', '-',
    ], { step: 6, bvMbps });
  }
  add('step6a_encode_upload', [
    ff, '-hide_banner', '-y', '-i', toPosix(paths.masterOut),
    '-map', '0:v', '-map', '0:a',
    ...vUpload,
    ...(twoPass ? ['-pass', '2', ...twoPass] : []),
    '-c:a', 'copy', '-movflags', '+faststart',
    toPosix(paths.uploadPart),
  ], { step: 6, bvMbps });
  add('step6b_upload_info', [ff, '-hide_banner', '-i', toPosix(paths.uploadOut)], { step: 6 });
  add('step6c_upload_frames', [
    ff, '-hide_banner', '-i', toPosix(paths.uploadOut), '-map', '0:v', '-c', 'copy', '-f', 'null', '-',
  ], { step: 6 });
  add('step6d_upload_psnr', [
    ff, '-hide_banner', '-i', toPosix(paths.uploadOut), '-i', toPosix(paths.masterOut), '-lavfi', 'psnr', '-f', 'null', '-',
  ], { step: 6 });

  // Step 7: 720p phone copy (AAC 192k, BT.709; > 30 MB report-only)
  const v720 = phoneVideoArgs(encoders.phone);
  add('step7a_encode_phone', [
    ff, '-hide_banner', '-y', '-i', toPosix(paths.masterOut),
    '-map', '0:v', '-map', '0:a',
    '-vf', 'scale=1280:720:flags=lanczos,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    ...v720,
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart',
    toPosix(paths.phonePart),
  ], { step: 7 });
  add('step7b_phone_info', [ff, '-hide_banner', '-i', toPosix(paths.phoneOut)], { step: 7 });
  add('step7c_phone_frames', [
    ff, '-hide_banner', '-i', toPosix(paths.phoneOut), '-map', '0:v', '-c', 'copy', '-f', 'null', '-',
  ], { step: 7 });

  // Step 8: native_check (report-only) per part + 1-frame-per-2s contact sheet
  for (const p of cfg.parts) {
    const pp = paths.partPaths[p.index];
    const argv = [
      NODE_BIN,
      toPosix(path.join(SCRIPTS_DIR, 'native_check.mjs')),
      toPosix(p.pagePath),
      p.sampleFrames.join(','),
      '--scale', '1.3333333',
      '--fps', String(cfg.fps),
      '--json', toPosix(pp.nativeJson),
    ];
    if (p.query) argv.push('--query', p.query);
    for (const a of p.allow) argv.push('--allow', a);
    add(`step8a_native_check_${p.tag}`, argv, { step: 8, partIndex: p.index });
  }
  const grid = computeSheetGrid(cfg.totalFormulaFrames, cfg.fps);
  add('step8b_contact_sheet', [
    ff, '-hide_banner', '-loglevel', 'error', '-y',
    '-i', toPosix(paths.masterOut),
    '-vf', `select='not(mod(n,${grid.step}))',scale=${grid.tileW}:-2,tile=${grid.cols}x${grid.rows}`,
    '-fps_mode', 'vfr', '-frames:v', '1', '-q:v', '3',
    toPosix(paths.sheetPart),
  ], { step: 8, grid });

  // Step 9: master loudness & true peak (report-only)
  add('step9_ebur128', [
    ff, '-hide_banner', '-i', toPosix(paths.masterOut), '-af', 'ebur128=peak=true', '-f', 'null', '-',
  ], { step: 9 });

  // Step 9b: re-render spot-check (report-only, 16x9 cell luma diff)
  const sampleEntries = [];
  for (const p of cfg.parts) {
    const pp = paths.partPaths[p.index];
    const argv = [
      NODE_BIN,
      toPosix(path.join(SCRIPTS_DIR, 'snap_clean.mjs')),
      toPosix(p.pagePath),
      toPosix(pp.recheckDir),
      p.sampleFrames.join(','),
      '--fps', String(cfg.fps),
      '--scale', '1.3333333',
      '--png',
    ];
    if (p.query) argv.push('--query', p.query);
    add(`step9b_snap_${p.tag}`, argv, { step: '9b', partIndex: p.index });

    for (const pageFrame of p.sampleFrames) {
      const filmFrame = p.globalStartFrame + (pageFrame - p.f0);
      sampleEntries.push({
        partIndex: p.index,
        tag: p.tag,
        pageFrame,
        filmFrame,
        pngPath: path.join(pp.recheckDir, `f${pad6(pageFrame)}.png`),
      });
    }
  }
  const selectExpr = sampleEntries.map((e) => `eq(n,${e.filmFrame})`).join('+');
  add('step9b_extract_master_gray', [
    ff, '-hide_banner', '-loglevel', 'error',
    '-i', toPosix(paths.masterOut),
    '-vf', `select='${selectExpr}',scale=${GRAY_W}:${GRAY_H}:flags=area,format=gray`,
    '-fps_mode', 'vfr', '-f', 'rawvideo', '-',
  ], { step: '9b', sampleEntries });

  for (const e of sampleEntries) {
    add(`step9b_decode_snap_f${e.filmFrame}`, [
      ff, '-hide_banner', '-loglevel', 'error',
      '-i', toPosix(e.pngPath),
      '-vf', `scale=${GRAY_W}:${GRAY_H}:flags=area,format=gray`,
      '-f', 'rawvideo', '-',
    ], { step: '9b', sampleEntry: e });
  }

  return cmds;
}

function execCmd(argv, { encoding = 'utf8', maxBuffer = 32 * 1024 * 1024 } = {}) {
  const [bin, ...args] = argv;
  const r = spawnSync(bin, args, { encoding, maxBuffer });
  if (r.error) throw new Error(`failed to launch ${bin}: ${r.error.message}`);
  return r;
}

function fmtBytes(n) {
  if (n == null || !Number.isFinite(n)) return 'N/A';
  return `${n} B (${(n / (1024 * 1024)).toFixed(2)} MiB)`;
}

function fmtOpt(v, digits = 2, suffix = '') {
  if (v == null) return 'N/A';
  if (v === Infinity) return 'Inf' + suffix;
  return Number.isFinite(v) ? `${v.toFixed(digits)}${suffix}` : 'N/A';
}

function renderMarkdownReport(rep) {
  const lines = [];
  lines.push(`# Delivery Report — ${rep.name}`);
  lines.push('');
  lines.push(`- 配置文件：\`${rep.configPath}\``);
  lines.push(`- 输出目录：\`${rep.outDir}\``);
  lines.push(`- 帧率 / 颗粒：${rep.fps} fps / grain=${rep.grain}`);
  lines.push(`- 退出码：**${rep.exitCode}**（${rep.exitCode === 0 ? '硬检查全过' : '产物已写出但有硬检查未过'}）`);
  lines.push(`- 耗时：${rep.elapsedSec.toFixed(2)} s`);
  lines.push('');

  lines.push('## 1. 交付产物');
  lines.push('');
  lines.push('| 产物 | 路径 | 大小 | 视频编码 / 分辨率 | 音频编码 | 帧数 | 时长 (s) |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const a of rep.artifacts) {
    const vStr = a.video ? `${a.video.codec || '-'} ${a.video.resolution || '-'}` : '-';
    const aStr = a.audio
      ? `${a.audio.codec || '-'} ${a.audio.sampleRateHz ? a.audio.sampleRateHz + ' Hz' : ''}${a.audio.bitDepth ? ' ' + a.audio.bitDepth + ' bit' : ''}`.trim()
      : '-';
    lines.push(
      `| ${a.label} | \`${a.path}\` | ${fmtBytes(a.sizeBytes)} | ${vStr} | ${aStr} | ${a.frames ?? '-'} | ${fmtOpt(a.durationSec, 3)} |`
    );
  }
  lines.push('');

  lines.push('## 2. 硬检查项（决定退出码）');
  lines.push('');
  lines.push('| 检查项 | 结果 | 实测详情 |');
  lines.push('|---|---|---|');
  for (const c of rep.hardChecks) {
    lines.push(`| ${c.id} | ${c.passed ? 'PASS' : 'FAIL'} | ${c.detail} |`);
  }
  lines.push('');

  lines.push('## 3. 分段渲染与帧数核对（步骤 1–3）');
  lines.push('');
  lines.push('| 段 | 页面 | 起止 (s) | --max-mb | 公式期望帧 | 声明期望帧 | 实测帧数 | render_fast 退出码 | 状态 |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const p of rep.parts) {
    lines.push(
      `| ${p.tag} | \`${p.page}\` | ${p.start}–${p.end} | ${p.partMaxMb} | ${p.formulaFrames} | ${p.declaredFrames ?? '-'} | ${p.actualFrames ?? 'N/A'} | ${p.renderExitCode} | ${p.frameCheckPassed && p.renderExitCode === 0 ? 'PASS' : 'FAIL'} |`
    );
  }
  lines.push('');

  lines.push('## 4. 母带与 2K 母版核对（步骤 4–5）');
  lines.push('');
  lines.push(`- 原始母带：\`${rep.master.sourcePath}\`（采样率：${rep.master.sourceSampleRateHz ?? 'N/A'} Hz${rep.master.upsampledFromHz ? `；已由 ${rep.master.upsampledFromHz} Hz 无抖动 Kaiser 重采样至 48000 Hz` : ''}）`);
  lines.push(`- 2K 母版帧数：${rep.master.frames ?? 'N/A'}（期望 ${rep.master.expectedTotalFrames}，分段合计 ${rep.master.sumPartActualFrames}）`);
  lines.push(`- 画面时长：${fmtOpt(rep.master.videoDurationSec, 6, ' s')}；音频时长：${fmtOpt(rep.master.audioDurationSec, 6, ' s')}（差值 ${fmtOpt(rep.master.avDiffSec, 6, ' s')}，上限 ${(1 / rep.fps).toFixed(6)} s）`);
  lines.push(`- 音频 MD5：FLAC=\`${rep.master.flacMd5 || 'N/A'}\`，MP4=\`${rep.master.mp4AudioMd5 || 'N/A'}\`（${rep.master.md5Match ? '一致' : '不一致'}）`);
  lines.push(`- \`ffmpeg -i\` 音频行：\`${rep.master.audioStreamLine || 'N/A'}\``);
  lines.push('');

  lines.push('## 5. 投稿版与手机版指标（步骤 6–7）');
  lines.push('');
  lines.push(`- 编码器：投稿版 \`${rep.upload.encoder}\`，手机版 \`${rep.phone.encoder}\`（NVENC 试编一帧成功才用；否则或加了 --cpu 时用软件编码，libx265 两遍）`);
  lines.push(`- 投稿版码率计算：FLAC 实测 ${fmtOpt(rep.upload.flacMbps, 3, ' Mbps')} → 视频目标码率 \`${rep.upload.targetVideoMbps.toFixed(2)}M\``);
  lines.push(`- 投稿版大小：${fmtBytes(rep.upload.sizeBytes)}（硬线 ≤ 199 MiB：${rep.upload.under199MiB ? 'PASS' : 'FAIL'}）`);
  lines.push(`- 投稿版对 2K 母版 PSNR（只报数）：${rep.upload.psnr ? `average=${fmtOpt(rep.upload.psnr.average, 4, ' dB')} (y=${fmtOpt(rep.upload.psnr.y, 2)}, u=${fmtOpt(rep.upload.psnr.u, 2)}, v=${fmtOpt(rep.upload.psnr.v, 2)}, min=${fmtOpt(rep.upload.psnr.min, 2)}, max=${fmtOpt(rep.upload.psnr.max, 2)})` : 'N/A'}`);
  lines.push(`- 手机版 720p 大小（只报数）：${fmtBytes(rep.phone.sizeBytes)}（> 30 MiB：${rep.phone.over30MiB ? '是（按规矩仅报数不改码率）' : '否'}）`);
  lines.push('');

  lines.push('## 6. native_check 原生分辨率检查（步骤 8，只报数不算硬检查）');
  lines.push('');
  lines.push(`- 抽查总帧数：${rep.nativeCheck.totalFramesChecked}；整帧等于放大（PSNR ≥ 60 dB）帧数：${rep.nativeCheck.upscaledFrames}；低于倍率画布条目数：${rep.nativeCheck.belowScaleCanvases.length}`);
  if (rep.nativeCheck.belowScaleCanvases.length > 0) {
    lines.push('');
    lines.push('| 段 | 帧 | 段落 | 类名 | 像素/CSS | 倍率 | 占舞台面积比 | 已豁免 |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const c of rep.nativeCheck.belowScaleCanvases) {
      lines.push(
        `| ${c.partTag} | f${c.frame} | ${c.seg} | ${c.cls || '-'} | ${c.bw}x${c.bh} / ${c.cw}x${c.ch} | ${c.ratio.toFixed(3)}x | ${(c.area * 100).toFixed(2)}% | ${c.allowed ? '是' : '否'} |`
      );
    }
  } else {
    lines.push('- 无低于目标倍率的可见画布。');
  }
  lines.push('');

  lines.push('## 7. 母带响度与真峰值（步骤 9，只报数）');
  lines.push('');
  lines.push(`- Integrated loudness：${fmtOpt(rep.loudness.integratedLufs, 2, ' LUFS')}`);
  lines.push(`- Loudness range (LRA)：${fmtOpt(rep.loudness.lraLu, 2, ' LU')}`);
  lines.push(`- True peak：${fmtOpt(rep.loudness.truePeakDbtp, 2, ' dBTP')}`);
  lines.push('');

  lines.push('## 8. 复渲抽查（步骤 9b，只报数，16×9 分格亮度差）');
  lines.push('');
  lines.push(`- 抽查帧数：${rep.rerenderCheck.frames.length}；全局最大格差：${fmtOpt(rep.rerenderCheck.overallMaxCell, 2)}；\`maxCell > ${RERENDER_DIFF_FLAG}\` 帧数：${rep.rerenderCheck.over6Frames.length}`);
  lines.push('');
  lines.push('| 全片帧 | 段 | 页内帧 | 母版均亮 | 复渲均亮 | Δ均亮 | 最大格差 | 最差格 (r,c) | 超阈值 (>6) |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const f of rep.rerenderCheck.frames) {
    lines.push(
      `| f${f.filmFrame} | ${f.partTag} | f${f.pageFrame} | ${f.meanMaster.toFixed(2)} | ${f.meanSnap.toFixed(2)} | ${f.dMean.toFixed(2)} | ${f.maxCell.toFixed(2)} | (${f.worstCell[0]},${f.worstCell[1]}) | ${f.over6 ? '**YES**' : 'no'} |`
    );
  }
  lines.push('');
  if (rep.rerenderCheck.over6Frames.length > 0) {
    lines.push(`### 单独列出：maxCell > ${RERENDER_DIFF_FLAG} 的帧`);
    lines.push('');
    for (const f of rep.rerenderCheck.over6Frames) {
      lines.push(`- f${f.filmFrame}（${f.partTag} f${f.pageFrame}）：maxCell = ${f.maxCell.toFixed(2)}，worstCell = (${f.worstCell[0]},${f.worstCell[1]})，dMean = ${f.dMean.toFixed(2)}`);
    }
    lines.push('');
  } else {
    lines.push(`- \`maxCell > ${RERENDER_DIFF_FLAG}\` 的帧：无。`);
    lines.push('');
  }

  lines.push('## 9. 实际执行命令清单');
  lines.push('');
  for (let i = 0; i < rep.commands.length; i++) {
    const c = rep.commands[i];
    lines.push(`${i + 1}. \`${c.id}\`: \`${c.cmd}\``);
  }
  lines.push('');
  return lines.join('\n');
}

function parseCli(argv) {
  const opts = { config: null, dry: false, force: false, cpu: false, expectFrames: null, help: false, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--dry') opts.dry = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--cpu') opts.cpu = true;
    else if (a === '--expect-frames') {
      if (i + 1 >= argv.length) throw new Error('missing value for --expect-frames');
      opts.expectFrames = Number(argv[++i]);
    } else if (a.startsWith('-')) {
      throw new Error(`unknown option: ${a}`);
    } else if (!opts.config) {
      opts.config = a;
    } else {
      throw new Error(`unexpected argument: ${a}`);
    }
  }
  return opts;
}

function runSelfTest() {
  // 1. Frame count formula & part max-mb split
  assert.equal(expectedPartFrames(0, 3, 24), 72);
  assert.equal(expectedPartFrames(0, 109.9167, 24), 2638);
  assert.equal(expectedPartFrames(0, 106.8334, 24), 2564);
  assert.equal(splitPartMaxMb(480, 3, 6), 240);
  assert.equal(splitPartMaxMb(480, 1, 200), 10);

  // 2. Upload bitrate formula (production.md «Delivery to a phone»)
  assert.equal(+computeUploadBitrateMbps(6, 1.81).toFixed(2), 6.7);
  assert.equal(+computeUploadBitrateMbps(180, 1.81).toFixed(2), 6.7);
  // 4:17 = 257s -> (199*8.39)/257 - 1.81 - 0.1 = 4.5865 -> ~4.59M
  const br257 = computeUploadBitrateMbps(257, 1.81);
  assert.ok(Math.abs(br257 - ((199 * 8.39) / 257 - 1.81 - 0.1)) < 1e-9);
  assert.equal(computeUploadBitrateMbps(5000, 1.81), 0.5);

  // 3. 2s sampling & contact sheet grid
  assert.deepEqual(sampleFramesEvery2s(0, 3, 24), [0, 48]);
  assert.deepEqual(sampleFramesEvery2s(0, 6, 24), [0, 48, 96]);
  assert.deepEqual(computeSheetGrid(144, 24), { step: 48, count: 3, cols: 3, rows: 1, tileW: 480 });

  // 4. ffmpeg output parsers
  assert.equal(parseFrameCount('frame=   48 fps=0.0 q=-1.0\nframe=   72 fps=0.0'), 72);
  const sampleInfo = [
    "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'x_2K.mp4':",
    '  Duration: 00:00:06.00, start: 0.000000, bitrate: 3094 kb/s',
    '  Stream #0:0[0x1](und): Video: h264 (High) (avc1), yuv420p(tv, bt709), 2560x1440, 2655 kb/s, 24 fps',
    '  Stream #0:1[0x2](und): Audio: flac (fLaC / 0x43614C66), 48000 Hz, stereo, s32 (24 bit), 429 kb/s (default)',
  ].join('\n');
  const parsed = parseFfmpegInfo(sampleInfo);
  assert.equal(parsed.durationSec, 6);
  assert.equal(parsed.hasFlac48k24bit, true);
  assert.equal(parsed.video.resolution, '2560x1440');
  assert.equal(parsed.audio.bitrateKbps, 429);

  const aDur = parseAudioDuration('[Parsed_astats_0] Number of samples: 288000\nsize=N/A time=00:00:06.00', 48000);
  assert.equal(aDur.durationSec, 6);
  assert.equal(aDur.method, 'astats_samples');

  assert.equal(parseMd5('MD5=9945e5380a04d78cdfd1ce3d5962ce6c\n'), '9945e5380a04d78cdfd1ce3d5962ce6c');
  const psnr = parsePsnr('[Parsed_psnr_0] PSNR y:54.66 u:52.95 v:51.29 average:53.60 min:50.24 max:57.46');
  assert.equal(psnr.average, 53.6);
  const eb = parseEbur128('  Integrated loudness:\n    I:         -14.0 LUFS\n  Loudness range:\n    LRA:         3.2 LU\n  True peak:\n    Peak:      -5.5 dBFS\n');
  assert.equal(eb.integratedLufs, -14.0);
  assert.equal(eb.lraLu, 3.2);
  assert.equal(eb.truePeakDbtp, -5.5);

  // 5. 16x9 luma grid diff
  const bufA = Buffer.alloc(GRAY_W * GRAY_H, 100);
  const bufB = Buffer.alloc(GRAY_W * GRAY_H, 100);
  for (let dy = 0; dy < 10; dy++) {
    for (let dx = 0; dx < 10; dx++) {
      bufB[(2 * 10 + dy) * GRAY_W + (5 * 10 + dx)] = 112; // cell (2, 5) differs by +12
    }
  }
  const cmp = compareGray16x9(bufA, bufB);
  assert.equal(cmp.maxCell, 12);
  assert.deepEqual(cmp.worstCell, [2, 5]);

  // 6. Encoder choice: NVENC only where its probe encodes; --cpu always takes the software path; the two x265 passes
  //    share every option (x265 refuses a second pass whose keyint differs from the first)
  assert.deepEqual(pickEncoders(() => true), { upload: 'hevc_nvenc', phone: 'h264_nvenc' });
  assert.deepEqual(pickEncoders(() => false), { upload: 'libx265', phone: 'libx264' });
  assert.deepEqual(pickEncoders(() => true, { cpu: true }), { upload: 'libx265', phone: 'libx264' });
  assert.deepEqual(pickEncoders((a) => a.includes('h264_nvenc')), { upload: 'libx265', phone: 'h264_nvenc' });
  const x265 = uploadVideoArgs('libx265', 4.5865);
  assert.equal(x265[x265.indexOf('-b:v') + 1], '4.59M');
  assert.equal(x265[x265.indexOf('-g') + 1], '120');
  assert.ok(!x265.some((a) => /nvenc/.test(a)));
  const nv = uploadVideoArgs('hevc_nvenc', 6.7);
  assert.deepEqual(nv.slice(0, 2), ['-c:v', 'hevc_nvenc']);
  assert.equal(nv[nv.indexOf('-b:v') + 1], '6.70M');
  assert.deepEqual(phoneVideoArgs('libx264').slice(0, 2), ['-c:v', 'libx264']);

  console.log('SELF-TEST PASSED (deliver.mjs: frame/bitrate/grid math, ffmpeg parsers, 16x9 cell diff, encoder choice)');
}

async function main() {
  let cli;
  try {
    cli = parseCli(process.argv.slice(2));
  } catch (err) {
    console.error('deliver:', err.message);
    console.log(USAGE);
    process.exit(1);
  }
  if (cli.selfTest) {
    runSelfTest();
    process.exit(0);
  }
  if (cli.help) {
    console.log(USAGE);
    process.exit(0);
  }
  if (!cli.config) {
    console.error('deliver: missing <deliver.json>');
    console.log(USAGE);
    process.exit(1);
  }

  const cfgPath = path.resolve(cli.config);
  if (!fs.existsSync(cfgPath) || !fs.statSync(cfgPath).isFile()) {
    console.error(`deliver: config file not found: ${cfgPath}`);
    process.exit(1);
  }

  let rawCfg;
  try {
    rawCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  } catch (err) {
    console.error(`deliver: invalid JSON in ${cfgPath}: ${err.message}`);
    process.exit(1);
  }

  let cfg;
  try {
    cfg = validateConfig(rawCfg, path.dirname(cfgPath), cli.expectFrames);
  } catch (err) {
    console.error(`deliver: ${err.message}`);
    process.exit(1);
  }

  // Validate input files exist before writing anything
  if (!fs.existsSync(cfg.masterPath) || !fs.statSync(cfg.masterPath).isFile()) {
    console.error(`deliver: master audio file not found: ${cfg.masterPath}`);
    process.exit(1);
  }
  for (const p of cfg.parts) {
    if (!fs.existsSync(p.pagePath) || !fs.statSync(p.pagePath).isFile()) {
      console.error(`deliver: part ${p.tag} page not found: ${p.pagePath}`);
      process.exit(1);
    }
  }

  const paths = buildPaths(cfg);

  // Overwrite protection (never overwrite existing deliverables unless --force; never delete old versions)
  const existingDeliverables = [paths.masterOut, paths.uploadOut, paths.phoneOut].filter((p) => fs.existsSync(p));
  if (!cli.dry && !cli.force && existingDeliverables.length > 0) {
    console.error('deliver: refusing to overwrite existing deliverable(s) (pass --force to overwrite):');
    for (const f of existingDeliverables) console.error('  ' + f);
    process.exit(1);
  }

  const ff = toPosix(findFfmpeg());
  const encoders = pickEncoders((args) => encoderWorks(ff, args), { cpu: cli.cpu });

  // Build deterministic dry plan
  const dryPlan = buildCommands(cfg, paths, ff, { encoders, cpu: cli.cpu, flacMbps: DEFAULT_FLAC_MBPS });

  if (cli.dry) {
    console.log(`# deliver.mjs --dry (${dryPlan.length} commands, no files written; encoders: upload ${encoders.upload}, 720p ${encoders.phone})`);
    for (let i = 0; i < dryPlan.length; i++) {
      const c = dryPlan[i];
      console.log(`[${i + 1}/${dryPlan.length}] ${c.id}: ${c.cmd}`);
    }
    process.exit(0);
  }

  if (!/(^|,)web:/.test(process.env.CHIAKI_QUEUE_HELD || process.env.QCRV_QUEUE_HELD || '')) {
    console.error('[deliver] warning: running outside scripts/run_queue.py web --lane delivery');
  }

  const t0 = Date.now();
  const executedCommands = [];
  const createdParts = [];
  let createdTmpDir = false;

  const runLogged = (stepObj, execOpts = {}) => {
    executedCommands.push({ index: executedCommands.length + 1, id: stepObj.id, argv: stepObj.argv, cmd: stepObj.cmd });
    console.log(`[deliver ${executedCommands.length}/${dryPlan.length}] ${stepObj.id}`);
    return execCmd(stepObj.argv, execOpts);
  };

  const findPlan = (id) => {
    const item = dryPlan.find((x) => x.id === id);
    if (!item) throw new Error(`internal error: planned step "${id}" not found`);
    return item;
  };

  const cleanupTempOnly = () => {
    if (createdTmpDir) {
      try { fs.rmSync(paths.tmpDir, { recursive: true, force: true }); } catch {}
    }
    for (const pf of createdParts) {
      try { if (fs.existsSync(pf)) fs.rmSync(pf, { force: true }); } catch {}
    }
  };

  try {
    fs.mkdirSync(cfg.outDir, { recursive: true });
    if (fs.existsSync(paths.tmpDir)) fs.rmSync(paths.tmpDir, { recursive: true, force: true });
    fs.mkdirSync(paths.tmpDir, { recursive: true });
    createdTmpDir = true;

    // ---- Step 1: silent 2K render per part ----
    const partResults = [];
    for (const p of cfg.parts) {
      const step = findPlan(`step1_render_${p.tag}`);
      const r = runLogged(step);
      if (r.stdout) process.stdout.write(r.stdout);
      if (r.stderr) process.stderr.write(r.stderr);
      if (r.status !== 0 && r.status !== 2) {
        throw new Error(`step1 (${p.tag}) render_fast.mjs failed with exit ${r.status}`);
      }
      const pp = paths.partPaths[p.index];
      if (!fs.existsSync(pp.rendered2k) || fs.statSync(pp.rendered2k).size === 0) {
        throw new Error(`step1 (${p.tag}) expected output missing: ${pp.rendered2k}`);
      }
      partResults.push({
        index: p.index,
        tag: p.tag,
        page: toPosix(p.pagePath),
        start: p.start,
        end: p.end,
        partMaxMb: step.partMaxMb,
        formulaFrames: p.formulaFrames,
        declaredFrames: p.declaredFrames,
        actualFrames: null,
        renderExitCode: r.status,
        frameCheckPassed: false,
      });
    }

    // ---- Step 2: count frames of each part (hard check) ----
    for (const p of cfg.parts) {
      const step = findPlan(`step2_count_${p.tag}`);
      const r = runLogged(step);
      if (r.status !== 0) {
        throw new Error(`step2 (${p.tag}) frame count failed (exit ${r.status}): ${(r.stderr || '').trim()}`);
      }
      const actual = parseFrameCount(r.stderr);
      const pr = partResults[p.index];
      pr.actualFrames = actual;
      const formulaOk = actual === pr.formulaFrames;
      const declaredOk = pr.declaredFrames == null ? true : actual === pr.declaredFrames;
      pr.frameCheckPassed = actual != null && formulaOk && declaredOk;
    }

    // ---- Step 3: concat multi-part silent 2K video ----
    if (paths.multiPart) {
      const concatBody = cfg.parts
        .map((p) => `file '${toPosix(paths.partPaths[p.index].rendered2k).replace(/'/g, "'\\''")}'`)
        .join('\n') + '\n';
      fs.writeFileSync(paths.concatList, concatBody, 'utf8');
      createdParts.push(paths.joinedPart);
      const r = runLogged(findPlan('step3_concat'));
      if (r.status !== 0 || !fs.existsSync(paths.joinedPart) || fs.statSync(paths.joinedPart).size === 0) {
        throw new Error(`step3 concat failed (exit ${r.status}): ${(r.stderr || '').trim()}`);
      }
      fs.renameSync(paths.joinedPart, paths.joinedVideo);
    }

    // ---- Step 4: inspect master WAV, encode 48kHz/24bit FLAC, mux into 2K master ----
    const rWavInfo = runLogged(findPlan('step4a_inspect_master_wav'));
    const wavInfo = parseFfmpegInfo(rWavInfo.stderr);
    const sourceSampleRateHz = wavInfo.audio?.sampleRateHz ?? null;
    const upsampledFromHz = sourceSampleRateHz && sourceSampleRateHz !== 48000 ? sourceSampleRateHz : null;

    const rFlac = runLogged(findPlan('step4b_encode_flac'));
    if (rFlac.status !== 0 || !fs.existsSync(paths.tmpFlac) || fs.statSync(paths.tmpFlac).size === 0) {
      throw new Error(`step4b FLAC encode failed (exit ${rFlac.status}): ${(rFlac.stderr || '').trim()}`);
    }

    createdParts.push(paths.masterPart);
    const rMux = runLogged(findPlan('step4c_mux_2k_master'));
    if (rMux.status !== 0 || !fs.existsSync(paths.masterPart) || fs.statSync(paths.masterPart).size === 0) {
      throw new Error(`step4c FLAC->MP4 mux failed (exit ${rMux.status}); refusing to fall back to AAC: ${(rMux.stderr || '').trim()}`);
    }
    fs.renameSync(paths.masterPart, paths.masterOut);

    // ---- Step 5: verify 2K master (4 hard checks) ----
    const rMFrames = runLogged(findPlan('step5a_master_frames'));
    if (rMFrames.status !== 0) {
      throw new Error(`step5a master frame count failed (exit ${rMFrames.status}): ${(rMFrames.stderr || '').trim()}`);
    }
    const masterFrames = parseFrameCount(rMFrames.stderr);

    const rMInfo = runLogged(findPlan('step5b_master_info'));
    const masterInfo = parseFfmpegInfo(rMInfo.stderr);

    const rMADur = runLogged(findPlan('step5c_master_audio_dur'));
    if (rMADur.status !== 0) {
      throw new Error(`step5c master audio duration probe failed (exit ${rMADur.status}): ${(rMADur.stderr || '').trim()}`);
    }
    const audioDurInfo = parseAudioDuration(rMADur.stderr, masterInfo.audio?.sampleRateHz || 48000);

    const rFlacMd5 = runLogged(findPlan('step5d_flac_md5'));
    const rMasterMd5 = runLogged(findPlan('step5d_master_audio_md5'));
    if (rFlacMd5.status !== 0 || rMasterMd5.status !== 0) {
      throw new Error(`step5d audio MD5 check failed (flac=${rFlacMd5.status}, mp4=${rMasterMd5.status})`);
    }
    const flacMd5 = parseMd5(rFlacMd5.stdout);
    const mp4AudioMd5 = parseMd5(rMasterMd5.stdout);
    const md5Match = Boolean(flacMd5 && mp4AudioMd5 && flacMd5 === mp4AudioMd5);

    const sumPartActualFrames = partResults.reduce((s, pr) => s + (pr.actualFrames || 0), 0);
    const expectedTotalFrames = cfg.declaredTotalFrames ?? cfg.totalFormulaFrames;
    const videoDurSec = masterFrames != null ? masterFrames / cfg.fps : null;
    const audioDurSec = audioDurInfo.durationSec;
    const avDiffSec = videoDurSec != null && audioDurSec != null ? Math.abs(audioDurSec - videoDurSec) : null;
    const maxAvDiffSec = 1 / cfg.fps;

    const check5a = masterFrames != null &&
      masterFrames === sumPartActualFrames &&
      masterFrames === cfg.totalFormulaFrames &&
      masterFrames === expectedTotalFrames;
    const check5b = avDiffSec != null && avDiffSec <= maxAvDiffSec + 1e-6;
    const check5c = md5Match;
    const check5d = masterInfo.hasFlac48k24bit;

    // ---- Step 6: Bilibili upload copy (HEVC NVENC + copied FLAC) ----
    const flacSizeBytes = fs.statSync(paths.tmpFlac).size;
    const measuredFlacMbps = masterInfo.audio?.bitrateKbps
      ? masterInfo.audio.bitrateKbps / 1000
      : (videoDurSec > 0 ? (flacSizeBytes * 8) / 1e6 / videoDurSec : DEFAULT_FLAC_MBPS);
    const realBvMbps = computeUploadBitrateMbps(videoDurSec || cfg.totalDurSec, measuredFlacMbps);
    const livePlan = buildCommands(cfg, paths, ff, { encoders, cpu: cli.cpu, flacMbps: measuredFlacMbps });
    const step6a = livePlan.find((x) => x.id === 'step6a_encode_upload');
    const step6pass1 = livePlan.find((x) => x.id === 'step6a0_upload_pass1');

    if (step6pass1) {
      const rPass1 = runLogged(step6pass1);
      if (rPass1.status !== 0) {
        throw new Error(`step6a0 upload first pass (libx265) failed (exit ${rPass1.status}): ${(rPass1.stderr || '').trim()}`);
      }
    }
    createdParts.push(paths.uploadPart);
    const rUpload = runLogged(step6a);
    if (rUpload.status !== 0 || !fs.existsSync(paths.uploadPart) || fs.statSync(paths.uploadPart).size === 0) {
      throw new Error(`step6a upload encode failed (exit ${rUpload.status}): ${(rUpload.stderr || '').trim()}`);
    }
    fs.renameSync(paths.uploadPart, paths.uploadOut);
    const uploadSizeBytes = fs.statSync(paths.uploadOut).size;
    const uploadUnder199MiB = uploadSizeBytes <= UPLOAD_MAX_BYTES;

    const rUpInfo = runLogged(findPlan('step6b_upload_info'));
    const uploadInfo = parseFfmpegInfo(rUpInfo.stderr);
    const rUpFrames = runLogged(findPlan('step6c_upload_frames'));
    const uploadFrames = rUpFrames.status === 0 ? parseFrameCount(rUpFrames.stderr) : null;

    const rPsnr = runLogged(findPlan('step6d_upload_psnr'));
    const uploadPsnr = rPsnr.status === 0 ? parsePsnr(rPsnr.stderr) : null;

    // ---- Step 7: 720p phone copy (AAC 192k) ----
    createdParts.push(paths.phonePart);
    const rPhone = runLogged(findPlan('step7a_encode_phone'));
    if (rPhone.status !== 0 || !fs.existsSync(paths.phonePart) || fs.statSync(paths.phonePart).size === 0) {
      throw new Error(`step7a 720p phone encode failed (exit ${rPhone.status}): ${(rPhone.stderr || '').trim()}`);
    }
    fs.renameSync(paths.phonePart, paths.phoneOut);
    const phoneSizeBytes = fs.statSync(paths.phoneOut).size;
    const phoneOver30MiB = phoneSizeBytes > PHONE_WARN_BYTES;

    const rPhInfo = runLogged(findPlan('step7b_phone_info'));
    const phoneInfo = parseFfmpegInfo(rPhInfo.stderr);
    const rPhFrames = runLogged(findPlan('step7c_phone_frames'));
    const phoneFrames = rPhFrames.status === 0 ? parseFrameCount(rPhFrames.stderr) : null;

    // ---- Step 8: native_check (report-only) + 1-frame-per-2s contact sheet ----
    const nativeParts = [];
    const belowScaleCanvases = [];
    let nativeTotalFrames = 0;
    let nativeUpscaledFrames = 0;
    for (const p of cfg.parts) {
      const pp = paths.partPaths[p.index];
      const rNc = runLogged(findPlan(`step8a_native_check_${p.tag}`));
      if (rNc.stdout) process.stdout.write(rNc.stdout);
      if (rNc.stderr) process.stderr.write(rNc.stderr);
      let ncJson = null;
      if (fs.existsSync(pp.nativeJson)) {
        try { ncJson = JSON.parse(fs.readFileSync(pp.nativeJson, 'utf8')); } catch {}
      }
      if (ncJson) {
        nativeTotalFrames += ncJson.summary?.frameCount || 0;
        nativeUpscaledFrames += ncJson.summary?.upscaledFrames || 0;
        for (const v of ncJson.violations || []) {
          belowScaleCanvases.push({ partTag: p.tag, page: toPosix(p.pagePath), ...v });
        }
        for (const a of ncJson.allowedBelow || []) {
          belowScaleCanvases.push({ partTag: p.tag, page: toPosix(p.pagePath), ...a });
        }
      }
      nativeParts.push({
        partTag: p.tag,
        page: toPosix(p.pagePath),
        exitCode: rNc.status,
        summary: ncJson?.summary || null,
        error: rNc.status === 1 ? (rNc.stderr || 'native_check exited 1').trim() : null,
      });
    }

    createdParts.push(paths.sheetPart);
    const rSheet = runLogged(findPlan('step8b_contact_sheet'));
    if (rSheet.status !== 0 || !fs.existsSync(paths.sheetPart) || fs.statSync(paths.sheetPart).size === 0) {
      throw new Error(`step8b contact sheet failed (exit ${rSheet.status}): ${(rSheet.stderr || '').trim()}`);
    }
    fs.renameSync(paths.sheetPart, paths.sheetOut);
    const sheetSizeBytes = fs.statSync(paths.sheetOut).size;

    // ---- Step 9: master loudness & true peak (report-only) ----
    const rEb = runLogged(findPlan('step9_ebur128'));
    const loudness = rEb.status === 0 ? parseEbur128(rEb.stderr) : { integratedLufs: null, lraLu: null, truePeakDbtp: null };

    // ---- Step 9b: re-render spot-check (report-only, 16x9 cell luma diff) ----
    for (const p of cfg.parts) {
      const rSnap = runLogged(findPlan(`step9b_snap_${p.tag}`));
      if (rSnap.stdout) process.stdout.write(rSnap.stdout);
      if (rSnap.stderr) process.stderr.write(rSnap.stderr);
      if (rSnap.status !== 0 && rSnap.status !== 2) {
        throw new Error(`step9b snap_clean (${p.tag}) failed with exit ${rSnap.status}`);
      }
    }

    const extractStep = findPlan('step9b_extract_master_gray');
    const sampleEntries = extractStep.sampleEntries;
    const frameBytes = GRAY_W * GRAY_H;
    const expectedRawLen = sampleEntries.length * frameBytes;
    const rMasterGray = runLogged(extractStep, { encoding: null, maxBuffer: Math.max(16 * 1024 * 1024, expectedRawLen + 4 * 1024 * 1024) });
    if (rMasterGray.status !== 0) {
      throw new Error(`step9b extract master gray failed (exit ${rMasterGray.status}): ${(rMasterGray.stderr || Buffer.alloc(0)).toString('utf8').trim()}`);
    }
    const masterGrayBuf = rMasterGray.stdout;
    if (!Buffer.isBuffer(masterGrayBuf) || masterGrayBuf.length !== expectedRawLen) {
      throw new Error(`step9b master gray size mismatch: got ${masterGrayBuf?.length ?? 0}, expected ${expectedRawLen}`);
    }

    const rerenderFrames = [];
    let overallMaxCell = 0;
    for (let i = 0; i < sampleEntries.length; i++) {
      const e = sampleEntries[i];
      const decodeStep = findPlan(`step9b_decode_snap_f${e.filmFrame}`);
      const rSnapGray = runLogged(decodeStep, { encoding: null, maxBuffer: frameBytes + 1024 * 1024 });
      if (rSnapGray.status !== 0 || !Buffer.isBuffer(rSnapGray.stdout) || rSnapGray.stdout.length !== frameBytes) {
        throw new Error(`step9b decode snap f${e.filmFrame} failed (exit ${rSnapGray.status}, bytes=${rSnapGray.stdout?.length ?? 0})`);
      }
      const mSlice = masterGrayBuf.subarray(i * frameBytes, (i + 1) * frameBytes);
      const cmp = compareGray16x9(mSlice, rSnapGray.stdout);
      if (cmp.maxCell > overallMaxCell) overallMaxCell = cmp.maxCell;
      rerenderFrames.push({
        filmFrame: e.filmFrame,
        partTag: e.tag,
        pageFrame: e.pageFrame,
        meanMaster: cmp.meanA,
        meanSnap: cmp.meanB,
        dMean: cmp.dMean,
        maxCell: cmp.maxCell,
        worstCell: cmp.worstCell,
        over6: cmp.maxCell > RERENDER_DIFF_FLAG,
      });
    }
    const over6Frames = rerenderFrames.filter((f) => f.over6);

    // ---- Aggregate hard checks ----
    const allPartRenderClean = partResults.every((pr) => pr.renderExitCode === 0);
    const allPartFramesOk = partResults.every((pr) => pr.frameCheckPassed);
    const hardChecks = [
      {
        id: 'step1_page_errors',
        passed: allPartRenderClean,
        detail: allPartRenderClean
          ? `全部 ${partResults.length} 段 render_fast.mjs 退出 0（无页面/渲染报错）`
          : `有分段页面报错：${partResults.filter((p) => p.renderExitCode !== 0).map((p) => `${p.tag}(exit=${p.renderExitCode})`).join(', ')}`,
      },
      {
        id: 'step2_part_frames',
        passed: allPartFramesOk,
        detail: partResults
          .map((p) => `${p.tag}: actual=${p.actualFrames}, formula=${p.formulaFrames}${p.declaredFrames != null ? `, declared=${p.declaredFrames}` : ''}`)
          .join('; '),
      },
      {
        id: 'step5a_master_frames',
        passed: check5a,
        detail: `master=${masterFrames}, sumParts=${sumPartActualFrames}, formulaTotal=${cfg.totalFormulaFrames}, expectedTotal=${expectedTotalFrames}`,
      },
      {
        id: 'step5b_av_duration',
        passed: check5b,
        detail: `video=${fmtOpt(videoDurSec, 6)}s, audio=${fmtOpt(audioDurSec, 6)}s, |diff|=${fmtOpt(avDiffSec, 6)}s <= ${(maxAvDiffSec).toFixed(6)}s`,
      },
      {
        id: 'step5c_audio_md5',
        passed: check5c,
        detail: `flac=${flacMd5 || 'N/A'}, mp4=${mp4AudioMd5 || 'N/A'}`,
      },
      {
        id: 'step5d_flac_spec',
        passed: check5d,
        detail: masterInfo.audioLine || '(no audio stream line)',
      },
      {
        id: 'step6a_upload_size',
        passed: uploadUnder199MiB,
        detail: `${uploadSizeBytes} B (${(uploadSizeBytes / (1024 * 1024)).toFixed(2)} MiB) <= 199 MiB (${UPLOAD_MAX_BYTES} B)`,
      },
    ];

    const allHardPassed = hardChecks.every((c) => c.passed);
    const exitCode = allHardPassed ? 0 : 2;
    const elapsedSec = (Date.now() - t0) / 1000;

    const masterSizeBytes = fs.statSync(paths.masterOut).size;
    const reportObj = {
      name: cfg.name,
      configPath: toPosix(cfgPath),
      outDir: toPosix(cfg.outDir),
      fps: cfg.fps,
      grain: cfg.grain,
      maxMb: cfg.maxMb,
      exitCode,
      allHardChecksPassed: allHardPassed,
      elapsedSec: +elapsedSec.toFixed(3),
      artifacts: [
        {
          role: 'master_2k',
          label: '2K 母版',
          path: toPosix(paths.masterOut),
          sizeBytes: masterSizeBytes,
          video: masterInfo.video,
          audio: masterInfo.audio,
          frames: masterFrames,
          durationSec: videoDurSec,
        },
        {
          role: 'upload_hevc',
          label: 'B 站投稿版',
          path: toPosix(paths.uploadOut),
          sizeBytes: uploadSizeBytes,
          video: uploadInfo.video,
          audio: uploadInfo.audio,
          frames: uploadFrames,
          durationSec: uploadInfo.durationSec,
        },
        {
          role: 'phone_720p',
          label: '手机版 720p',
          path: toPosix(paths.phoneOut),
          sizeBytes: phoneSizeBytes,
          video: phoneInfo.video,
          audio: phoneInfo.audio,
          frames: phoneFrames,
          durationSec: phoneInfo.durationSec,
        },
        {
          role: 'contact_sheet',
          label: '2 秒抽帧拼图',
          path: toPosix(paths.sheetOut),
          sizeBytes: sheetSizeBytes,
          video: null,
          audio: null,
          frames: findPlan('step8b_contact_sheet').grid.count,
          durationSec: null,
        },
      ],
      hardChecks,
      parts: partResults,
      master: {
        sourcePath: toPosix(cfg.masterPath),
        sourceSampleRateHz,
        upsampledFromHz,
        frames: masterFrames,
        sumPartActualFrames,
        formulaTotalFrames: cfg.totalFormulaFrames,
        expectedTotalFrames,
        videoDurationSec: videoDurSec,
        audioDurationSec: audioDurSec,
        audioDurationMethod: audioDurInfo.method,
        avDiffSec,
        maxAvDiffSec,
        flacMd5,
        mp4AudioMd5,
        md5Match,
        hasFlac48k24bit: check5d,
        audioStreamLine: masterInfo.audioLine,
      },
      upload: {
        path: toPosix(paths.uploadOut),
        sizeBytes: uploadSizeBytes,
        maxBytes: UPLOAD_MAX_BYTES,
        under199MiB: uploadUnder199MiB,
        encoder: encoders.upload,
        flacMbps: +measuredFlacMbps.toFixed(4),
        targetVideoMbps: +realBvMbps.toFixed(2),
        psnr: uploadPsnr ? {
          ...uploadPsnr,
          y: Number.isFinite(uploadPsnr.y) ? uploadPsnr.y : 999,
          u: Number.isFinite(uploadPsnr.u) ? uploadPsnr.u : 999,
          v: Number.isFinite(uploadPsnr.v) ? uploadPsnr.v : 999,
          average: Number.isFinite(uploadPsnr.average) ? uploadPsnr.average : 999,
          min: Number.isFinite(uploadPsnr.min) ? uploadPsnr.min : 999,
          max: Number.isFinite(uploadPsnr.max) ? uploadPsnr.max : 999,
        } : null,
      },
      phone: {
        path: toPosix(paths.phoneOut),
        encoder: encoders.phone,
        sizeBytes: phoneSizeBytes,
        warnBytes: PHONE_WARN_BYTES,
        over30MiB: phoneOver30MiB,
      },
      nativeCheck: {
        reportOnly: true,
        totalFramesChecked: nativeTotalFrames,
        upscaledFrames: nativeUpscaledFrames,
        belowScaleCanvases,
        parts: nativeParts,
      },
      loudness: {
        reportOnly: true,
        ...loudness,
      },
      rerenderCheck: {
        reportOnly: true,
        threshold: RERENDER_DIFF_FLAG,
        overallMaxCell: +overallMaxCell.toFixed(4),
        frames: rerenderFrames,
        over6Frames,
      },
      commands: executedCommands,
    };

    // ---- Step 10: write delivery_report.json & delivery_report.md atomically ----
    createdParts.push(paths.reportJsonPart, paths.reportMdPart);
    fs.writeFileSync(paths.reportJsonPart, JSON.stringify(reportObj, null, 2) + '\n', 'utf8');
    fs.renameSync(paths.reportJsonPart, paths.reportJsonOut);

    fs.writeFileSync(paths.reportMdPart, renderMarkdownReport(reportObj), 'utf8');
    fs.renameSync(paths.reportMdPart, paths.reportMdOut);

    // Clean only our own temporary directory
    if (createdTmpDir) {
      fs.rmSync(paths.tmpDir, { recursive: true, force: true });
      createdTmpDir = false;
    }

    console.log('');
    console.log(`deliver: ${cfg.name} -> ${cfg.outDir} (${elapsedSec.toFixed(1)} s)`);
    console.log(`  2K master : ${paths.masterOut} (${fmtBytes(masterSizeBytes)}, ${masterFrames} f)`);
    console.log(`  upload    : ${paths.uploadOut} (${fmtBytes(uploadSizeBytes)}, PSNR=${fmtOpt(uploadPsnr?.average, 2, ' dB')}, ${encoders.upload})`);
    console.log(`  phone 720p: ${paths.phoneOut} (${fmtBytes(phoneSizeBytes)}, ${encoders.phone})`);
    console.log(`  sheet     : ${paths.sheetOut} (${fmtBytes(sheetSizeBytes)})`);
    console.log(`  reports   : ${paths.reportMdOut} | ${paths.reportJsonOut}`);
    console.log(`  hardChecks: ${hardChecks.filter((c) => c.passed).length}/${hardChecks.length} PASS -> exit ${exitCode}`);
    process.exitCode = exitCode;
  } catch (err) {
    cleanupTempOnly();
    console.error('deliver: FATAL:', err?.message || String(err));
    process.exit(1);
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
