#!/usr/bin/env node
/**
 * scripts/shots_check.mjs — Validator, diff, Markdown exporter & format-preserving
 * round-trip serializer for T3 timeline `shots.js` (Schema v1).
 *
 * File format (`shots.js`):
 *   window.T3_SHOTS = {
 *     "version": 1,
 *     "fps": 24,
 *     "shots": [ { "id": "B22", "from": 728, "to": 760, ... } ],
 *     "cues":  { "drop": 199, "c01_beats": [795, 803, 811, 819] },
 *     "text":  { "b22_caption": { "str": "...", "lang": "zh", "role": "caption", "from": 740, "to": 790, "src": "" } },
 *     "tracks":{ "phrases": [ { "id": "P7", "from": 728, "to": 794, "label": "", "params": {} } ] }
 *   };
 *
 * Rules:
 *   - One `shots.js` per HTML page; 0-based inclusive closed ranges `[from, to]`.
 *   - Strict JSON after `window.T3_SHOTS = `.
 *   - Unknown keys at any level are preserved verbatim without error.
 *   - Read -> serialize round-trip is byte-for-byte identical (including unknown keys
 *     and exact key order) while reading live values from the `JSON.parse` object.
 *
 * CLI Usage:
 *   node scripts/shots_check.mjs <shots.js> [--frames <N>] [--page <index.html>] [--json]
 *   node scripts/shots_check.mjs --diff <old.js> <new.js>
 *   node scripts/shots_check.mjs --md <shots.js>            (or: <shots.js> --md)
 *   node scripts/shots_check.mjs --write <out.js> <in.js>
 *   node scripts/shots_check.mjs --roundtrip <shots.js>
 *   node scripts/shots_check.mjs --self-test
 *
 * Exit codes:
 *   0  Valid / round-trip byte-identical / diff or md succeeded / self-test passed
 *   2  Validation failed (errors printed line by line) or round-trip mismatch
 *   1  CLI usage error, I/O error, missing `window.T3_SHOTS =`, or JSON syntax error
 *
 * Module exports:
 *   parseShotsText, readShotsFile, serializeShots, writeShotsFile,
 *   parsePageConfigCues, readPageConfigCues,
 *   validateShots, diffShots, formatDiff, formatShotsMd
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KNOWN_TOP_KEYS = new Set(['version', 'fps', 'shots', 'cues', 'text', 'tracks']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// ---------------------------------------------------------------------------
// 1. Lexer / Parser for `window.T3_SHOTS = <JSON>;` + JSON layout metadata
// ---------------------------------------------------------------------------

function skipWsAndComments(src, start) {
  let i = start;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) {
        throw new SyntaxError(`Unterminated block comment at offset ${i}`);
      }
      i = end + 2;
      continue;
    }
    break;
  }
  return i;
}

function findBalancedJsonEnd(src, start) {
  const n = src.length;
  if (src[start] !== '{') {
    throw new SyntaxError(`Expected '{' at start of T3_SHOTS JSON (offset ${start})`);
  }
  let depth = 0;
  let i = start;
  while (i < n) {
    const ch = src[i];
    if (ch === '"') {
      i++;
      while (i < n) {
        const sc = src[i];
        if (sc === '\\') {
          i += 2;
        } else if (sc === '"') {
          i++;
          break;
        } else {
          i++;
        }
      }
      continue;
    }
    if (ch === '{' || ch === '[') {
      depth++;
    } else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  throw new SyntaxError(`Unterminated JSON object starting at offset ${start}`);
}

/**
 * Scan structural whitespace & key order of a valid RFC 8259 JSON string.
 * Stores ONLY layout tokens (whitespace, key order, and primitive number/string
 * escape hints), never whole-object raw blobs — serialization always reads live
 * values from `doc.data`.
 */
function scanJsonLayout(jsonText) {
  const n = jsonText.length;
  let pos = 0;

  function readWs() {
    const s = pos;
    while (pos < n) {
      const c = jsonText[pos];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') pos++;
      else break;
    }
    return jsonText.slice(s, pos);
  }

  function readStringToken() {
    const s = pos;
    if (jsonText[pos] !== '"') throw new SyntaxError(`Expected '"' at offset ${pos}`);
    pos++;
    while (pos < n) {
      const c = jsonText[pos];
      if (c === '\\') {
        pos += 2;
      } else if (c === '"') {
        pos++;
        return jsonText.slice(s, pos);
      } else {
        pos++;
      }
    }
    throw new SyntaxError(`Unterminated JSON string at offset ${s}`);
  }

  function parseValue() {
    const ch = jsonText[pos];
    if (ch === '{') return parseObject();
    if (ch === '[') return parseArray();
    if (ch === '"') {
      const raw = readStringToken();
      return { type: 'primitive', valueType: 'string', raw };
    }
    if (ch === 't' && jsonText.startsWith('true', pos)) {
      pos += 4;
      return { type: 'primitive', valueType: 'boolean', raw: 'true' };
    }
    if (ch === 'f' && jsonText.startsWith('false', pos)) {
      pos += 5;
      return { type: 'primitive', valueType: 'boolean', raw: 'false' };
    }
    if (ch === 'n' && jsonText.startsWith('null', pos)) {
      pos += 4;
      return { type: 'primitive', valueType: 'null', raw: 'null' };
    }
    // Number token
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(jsonText.slice(pos));
    if (m) {
      pos += m[0].length;
      return { type: 'primitive', valueType: 'number', raw: m[0] };
    }
    throw new SyntaxError(`Unexpected JSON token '${jsonText.slice(pos, pos + 16)}' at offset ${pos}`);
  }

  function parseObject() {
    pos++; // '{'
    const wsAfterOpen = readWs();
    if (jsonText[pos] === '}') {
      pos++;
      return { type: 'object', entries: [], innerWs: wsAfterOpen, closeWs: wsAfterOpen };
    }
    const entries = [];
    let wsBeforeKey = wsAfterOpen;
    while (pos < n) {
      const keyRaw = readStringToken();
      const key = JSON.parse(keyRaw);
      const wsAfterKey = readWs();
      if (jsonText[pos] !== ':') throw new SyntaxError(`Expected ':' at offset ${pos}`);
      pos++;
      const wsAfterColon = readWs();
      const valueLayout = parseValue();
      const wsAfterValue = readWs();
      const sep = jsonText[pos];
      if (sep === ',') {
        pos++;
        entries.push({ key, keyRaw, wsBeforeKey, wsAfterKey, wsAfterColon, valueLayout, wsBeforeComma: wsAfterValue });
        wsBeforeKey = readWs();
      } else if (sep === '}') {
        pos++;
        entries.push({ key, keyRaw, wsBeforeKey, wsAfterKey, wsAfterColon, valueLayout, wsBeforeComma: '' });
        return { type: 'object', entries, innerWs: '', closeWs: wsAfterValue };
      } else {
        throw new SyntaxError(`Expected ',' or '}' at offset ${pos}`);
      }
    }
    throw new SyntaxError('Unexpected end of JSON object');
  }

  function parseArray() {
    pos++; // '['
    const wsAfterOpen = readWs();
    if (jsonText[pos] === ']') {
      pos++;
      return { type: 'array', items: [], innerWs: wsAfterOpen, closeWs: wsAfterOpen };
    }
    const items = [];
    let wsBefore = wsAfterOpen;
    while (pos < n) {
      const valueLayout = parseValue();
      const wsAfterValue = readWs();
      const sep = jsonText[pos];
      if (sep === ',') {
        pos++;
        items.push({ wsBefore, valueLayout, wsBeforeComma: wsAfterValue });
        wsBefore = readWs();
      } else if (sep === ']') {
        pos++;
        items.push({ wsBefore, valueLayout, wsBeforeComma: '' });
        return { type: 'array', items, innerWs: '', closeWs: wsAfterValue };
      } else {
        throw new SyntaxError(`Expected ',' or ']' at offset ${pos}`);
      }
    }
    throw new SyntaxError('Unexpected end of JSON array');
  }

  readWs();
  const root = parseValue();
  readWs();
  return root;
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function detectIndent(jsonText) {
  const m = /\r?\n([ \t]+)"/.exec(jsonText);
  return m ? m[1] : '  ';
}

/**
 * Parse a `shots.js` source string into `{ data, meta }`.
 * `data` is produced by real `JSON.parse` so all known and unknown keys are
 * genuine JS properties; `meta` records prefix/suffix/eol/indent/layout for
 * exact byte-for-byte round-trip serialization.
 */
export function parseShotsText(raw) {
  if (typeof raw !== 'string') {
    throw new TypeError('parseShotsText expects a UTF-8 string');
  }
  let idx = raw.startsWith('\uFEFF') ? 1 : 0;
  idx = skipWsAndComments(raw, idx);

  const assignRe = /^(?:window|globalThis|self)\.T3_SHOTS\s*=\s*/;
  const m = assignRe.exec(raw.slice(idx));
  if (!m) {
    throw new SyntaxError('Missing `window.T3_SHOTS = ` assignment header');
  }
  const jsonStart = skipWsAndComments(raw, idx + m[0].length);
  if (jsonStart >= raw.length || raw[jsonStart] !== '{') {
    throw new SyntaxError(`Expected JSON object '{' after assignment (offset ${jsonStart})`);
  }
  const jsonEnd = findBalancedJsonEnd(raw, jsonStart);

  // Verify suffix only contains optional whitespace, optional single ';', and comments
  let tail = skipWsAndComments(raw, jsonEnd);
  if (raw[tail] === ';') {
    tail = skipWsAndComments(raw, tail + 1);
  }
  if (tail !== raw.length) {
    throw new SyntaxError(`Unexpected trailing tokens after T3_SHOTS JSON at offset ${tail}`);
  }

  const prefix = raw.slice(0, jsonStart);
  const jsonText = raw.slice(jsonStart, jsonEnd);
  const suffix = raw.slice(jsonEnd);

  const data = JSON.parse(jsonText);
  const layout = scanJsonLayout(jsonText);
  const eol = detectEol(raw);
  const indent = detectIndent(jsonText);

  return {
    data,
    meta: { prefix, suffix, eol, indent, layout },
  };
}

export function readShotsFile(filePath) {
  const abs = path.resolve(filePath);
  const raw = fs.readFileSync(abs, 'utf8');
  const parsed = parseShotsText(raw);
  return { ...parsed, filePath: abs };
}

// ---------------------------------------------------------------------------
// 2. Format-preserving live serializer (never caches raw blobs)
// ---------------------------------------------------------------------------

function normalizeEol(str, eol) {
  if (eol === '\r\n') return str.replace(/\r?\n/g, '\r\n');
  return str.replace(/\r\n/g, '\n');
}

function serializeValueWithLayout(val, layout, indentUnit, eol, depth) {
  if (val === null || typeof val === 'boolean') {
    return JSON.stringify(val);
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return 'null';
    if (
      layout &&
      layout.type === 'primitive' &&
      layout.valueType === 'number' &&
      Object.is(Number(layout.raw), val)
    ) {
      return layout.raw;
    }
    return JSON.stringify(val);
  }
  if (typeof val === 'string') {
    if (
      layout &&
      layout.type === 'primitive' &&
      layout.valueType === 'string' &&
      JSON.parse(layout.raw) === val
    ) {
      return layout.raw;
    }
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return serializeArrayWithLayout(val, layout && layout.type === 'array' ? layout : null, indentUnit, eol, depth);
  }
  if (typeof val === 'object') {
    return serializeObjectWithLayout(val, layout && layout.type === 'object' ? layout : null, indentUnit, eol, depth);
  }
  return 'null';
}

function fallbackJson(val, indentUnit, eol, depth) {
  const raw = JSON.stringify(val, null, indentUnit);
  if (raw === undefined) return 'null';
  const pad = indentUnit.repeat(depth);
  const shifted = depth > 0 ? raw.replace(/\n/g, '\n' + pad) : raw;
  return normalizeEol(shifted, eol);
}

function serializeObjectWithLayout(obj, layout, indentUnit, eol, depth) {
  // Own enumerable string keys whose values are JSON-serializable (skip undefined/function/symbol)
  const liveKeys = Object.keys(obj).filter((k) => {
    const v = obj[k];
    return v !== undefined && typeof v !== 'function' && typeof v !== 'symbol';
  });

  if (liveKeys.length === 0) {
    const inner = layout && layout.entries.length === 0 ? layout.innerWs : '';
    return `{${inner}}`;
  }

  if (!layout || layout.entries.length === 0) {
    return fallbackJson(obj, indentUnit, eol, depth);
  }

  const liveSet = new Set(liveKeys);
  const ordered = [];
  const seen = new Set();

  // First emit surviving keys in exact original layout order (even numeric-string keys!)
  for (const ent of layout.entries) {
    if (liveSet.has(ent.key) && !seen.has(ent.key)) {
      ordered.push({ key: ent.key, ent });
      seen.add(ent.key);
    }
  }
  // Then append any newly added keys in JS insertion order
  for (const k of liveKeys) {
    if (!seen.has(k)) {
      ordered.push({ key: k, ent: null });
      seen.add(k);
    }
  }

  // Template spacing for newly added keys, inferred from existing entries in the same object
  const sampleEnt = layout.entries[layout.entries.length - 1];
  const sampleFirstWs = layout.entries[0].wsBeforeKey;
  const newKeyWs = sampleEnt.wsBeforeKey || (eol + indentUnit.repeat(depth + 1));
  const newAfterKey = sampleEnt.wsAfterKey;
  const newAfterColon = sampleEnt.wsAfterColon;

  let out = '{';
  for (let i = 0; i < ordered.length; i++) {
    const { key, ent } = ordered[i];
    const isLast = i === ordered.length - 1;
    const wsBeforeKey = ent
      ? (i === 0 && !ent.wsBeforeKey.includes('\n') && sampleFirstWs.includes('\n') ? sampleFirstWs : ent.wsBeforeKey)
      : (i === 0 ? sampleFirstWs : newKeyWs);
    const keyToken = ent && JSON.parse(ent.keyRaw) === key ? ent.keyRaw : JSON.stringify(key);
    const wsAfterKey = ent ? ent.wsAfterKey : newAfterKey;
    const wsAfterColon = ent ? ent.wsAfterColon : newAfterColon;
    const valStr = serializeValueWithLayout(
      obj[key],
      ent ? ent.valueLayout : null,
      indentUnit,
      eol,
      depth + 1
    );
    out += wsBeforeKey + keyToken + wsAfterKey + ':' + wsAfterColon + valStr;
    if (!isLast) {
      out += (ent ? ent.wsBeforeComma : '') + ',';
    }
  }
  out += layout.closeWs + '}';
  return out;
}

function serializeArrayWithLayout(arr, layout, indentUnit, eol, depth) {
  if (arr.length === 0) {
    const inner = layout && layout.items.length === 0 ? layout.innerWs : '';
    return `[${inner}]`;
  }

  if (!layout || layout.items.length === 0) {
    return fallbackJson(arr, indentUnit, eol, depth);
  }

  const sampleFirstWs = layout.items[0].wsBefore;
  const sampleItem = layout.items[layout.items.length - 1];
  const newItemWs = sampleItem.wsBefore || (eol + indentUnit.repeat(depth + 1));

  let out = '[';
  for (let i = 0; i < arr.length; i++) {
    const item = i < layout.items.length ? layout.items[i] : null;
    const isLast = i === arr.length - 1;
    const wsBefore = item ? item.wsBefore : (i === 0 ? sampleFirstWs : newItemWs);
    const rawVal = arr[i];
    const elemVal = rawVal === undefined || typeof rawVal === 'function' || typeof rawVal === 'symbol' ? null : rawVal;
    const valStr = serializeValueWithLayout(
      elemVal,
      item ? item.valueLayout : null,
      indentUnit,
      eol,
      depth + 1
    );
    out += wsBefore + valStr;
    if (!isLast) {
      out += (item ? item.wsBeforeComma : '') + ',';
    }
  }
  out += layout.closeWs + ']';
  return out;
}

/**
 * Serialize a parsed shots document `{ data, meta }` (or plain `data` object)
 * back into a `shots.js` UTF-8 string.
 * Pass `{ format: 'standard' }` to force plain `JSON.stringify(data, null, indent)`
 * without layout metadata.
 */
export function serializeShots(parsed, opts = {}) {
  const hasWrapper = isPlainObject(parsed) && Object.prototype.hasOwnProperty.call(parsed, 'data') && isPlainObject(parsed.meta);
  const data = hasWrapper ? parsed.data : parsed;
  const meta = hasWrapper ? parsed.meta : {};
  const prefix = typeof meta.prefix === 'string' ? meta.prefix : 'window.T3_SHOTS = ';
  const eol = typeof meta.eol === 'string' ? meta.eol : '\n';
  const suffix = typeof meta.suffix === 'string' ? meta.suffix : `;${eol}`;
  const indent = typeof meta.indent === 'string' ? meta.indent : '  ';

  let jsonStr;
  if (opts.format !== 'standard' && meta.layout) {
    jsonStr = serializeValueWithLayout(data, meta.layout, indent, eol, 0);
  } else {
    jsonStr = normalizeEol(JSON.stringify(data, null, indent), eol);
  }
  return prefix + jsonStr + suffix;
}

export function writeShotsFile(filePath, parsed, opts = {}) {
  const out = serializeShots(parsed, opts);
  fs.writeFileSync(path.resolve(filePath), out, 'utf8');
  return out;
}

// ---------------------------------------------------------------------------
// 2b. Static parser for `<index.html>` `window.T3_CONFIG.cues` (`--page`)
// ---------------------------------------------------------------------------

function extractInlineScripts(htmlText) {
  const scripts = [];
  let i = 0;
  const n = htmlText.length;
  while (i < n) {
    if (htmlText.startsWith('<!--', i)) {
      const end = htmlText.indexOf('-->', i + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (htmlText[i] === '<' && /^<script\b/i.test(htmlText.slice(i, i + 10))) {
      const tagEnd = htmlText.indexOf('>', i);
      if (tagEnd < 0) break;
      const openTag = htmlText.slice(i, tagEnd + 1);
      const closeRe = /<\/script\s*>/gi;
      closeRe.lastIndex = tagEnd + 1;
      const cm = closeRe.exec(htmlText);
      const bodyEnd = cm ? cm.index : n;
      const hasSrc = /\bsrc\s*=/i.test(openTag);
      if (!hasSrc) {
        scripts.push(htmlText.slice(tagEnd + 1, bodyEnd));
      }
      i = cm ? cm.index + cm[0].length : n;
      continue;
    }
    i++;
  }
  return scripts;
}

function skipJsStringOrComment(src, i) {
  const ch = src[i];
  const n = src.length;
  if (ch === '/' && src[i + 1] === '/') {
    let j = i + 2;
    while (j < n && src[j] !== '\n') j++;
    return j;
  }
  if (ch === '/' && src[i + 1] === '*') {
    const end = src.indexOf('*/', i + 2);
    return end < 0 ? n : end + 2;
  }
  if (ch === '"' || ch === "'") {
    let j = i + 1;
    while (j < n) {
      if (src[j] === '\\') j += 2;
      else if (src[j] === ch) return j + 1;
      else j++;
    }
    return n;
  }
  if (ch === '`') {
    let j = i + 1;
    while (j < n) {
      if (src[j] === '\\') j += 2;
      else if (src[j] === '`') return j + 1;
      else j++;
    }
    return n;
  }
  return -1;
}

function findBalancedJsBraceEnd(src, start) {
  const n = src.length;
  if (src[start] !== '{') return -1;
  let depth = 0;
  let i = start;
  while (i < n) {
    const skipped = skipJsStringOrComment(src, i);
    if (skipped > i) {
      i = skipped;
      continue;
    }
    const c = src[i];
    if (c === '{' || c === '[' || c === '(') depth++;
    else if (c === '}' || c === ']' || c === ')') {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return -1;
}

function findTopLevelPropObject(objSrc, propName) {
  // objSrc starts with '{' and ends with '}'
  let i = 1;
  const n = objSrc.length - 1;
  let depth = 0;
  while (i < n) {
    const skipped = skipJsStringOrComment(objSrc, i);
    if (skipped > i) {
      i = skipped;
      continue;
    }
    const c = objSrc[i];
    if (c === '{' || c === '[' || c === '(') {
      depth++;
      i++;
      continue;
    }
    if (c === '}' || c === ']' || c === ')') {
      depth--;
      i++;
      continue;
    }
    if (depth === 0) {
      const rest = objSrc.slice(i, n);
      const km = /^(?:([A-Za-z_$][\w$]*)|"([^"\\]+)"|'([^'\\]+)')\s*:/u.exec(rest);
      if (km) {
        const key = km[1] || km[2] || km[3];
        const afterColon = skipWsAndComments(objSrc, i + km[0].length);
        if (key === propName && objSrc[afterColon] === '{') {
          const end = findBalancedJsBraceEnd(objSrc, afterColon);
          if (end > afterColon) return objSrc.slice(afterColon, end);
        }
        i = afterColon;
        continue;
      }
    }
    i++;
  }
  return null;
}

function evalJsCuesLiteral(objSrc) {
  const n = objSrc.length;
  let pos = 0;

  function skip() {
    pos = skipWsAndComments(objSrc, pos);
  }

  function readJsString() {
    const quote = objSrc[pos++];
    let out = '';
    while (pos < n) {
      const c = objSrc[pos++];
      if (c === quote) return out;
      if (c === '\\') {
        const esc = objSrc[pos++];
        if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else if (esc === 'u') {
          const hex = objSrc.slice(pos, pos + 4);
          out += String.fromCharCode(parseInt(hex, 16));
          pos += 4;
        } else {
          out += esc;
        }
      } else {
        out += c;
      }
    }
    throw new SyntaxError('Unterminated string literal in T3_CONFIG.cues');
  }

  function parsePrimary() {
    skip();
    if (pos >= n) throw new SyntaxError('Unexpected end of expression in T3_CONFIG.cues');
    const c = objSrc[pos];
    if (c === '(') {
      pos++;
      const v = parseAddSub();
      skip();
      if (objSrc[pos] !== ')') throw new SyntaxError(`Expected ')' in T3_CONFIG.cues at offset ${pos}`);
      pos++;
      return v;
    }
    if (c === '[') {
      pos++;
      const arr = [];
      skip();
      while (pos < n && objSrc[pos] !== ']') {
        arr.push(parseValue());
        skip();
        if (objSrc[pos] === ',') {
          pos++;
          skip();
        } else {
          break;
        }
      }
      if (objSrc[pos] !== ']') throw new SyntaxError(`Expected ']' in T3_CONFIG.cues at offset ${pos}`);
      pos++;
      return arr;
    }
    if (c === '"' || c === "'") return readJsString();
    if (/^true\b/.test(objSrc.slice(pos))) {
      pos += 4;
      return true;
    }
    if (/^false\b/.test(objSrc.slice(pos))) {
      pos += 5;
      return false;
    }
    if (/^null\b/.test(objSrc.slice(pos))) {
      pos += 4;
      return null;
    }
    const mathM = /^Math\.(round|floor|ceil|trunc|abs)\s*\(/.exec(objSrc.slice(pos));
    if (mathM) {
      pos += mathM[0].length;
      const arg = parseAddSub();
      skip();
      if (objSrc[pos] !== ')') throw new SyntaxError(`Expected ')' after Math.${mathM[1]} in T3_CONFIG.cues`);
      pos++;
      return Math[mathM[1]](arg);
    }
    const numM = /^(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(objSrc.slice(pos));
    if (numM) {
      pos += numM[0].length;
      return Number(numM[0]);
    }
    throw new SyntaxError(`Unsupported token in T3_CONFIG.cues near "${objSrc.slice(pos, pos + 20)}"`);
  }

  function parseUnary() {
    skip();
    if (objSrc[pos] === '+') {
      pos++;
      return +parseUnary();
    }
    if (objSrc[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parseMulDiv() {
    let left = parseUnary();
    while (true) {
      skip();
      const op = objSrc[pos];
      if (op === '*' || op === '/') {
        pos++;
        const right = parseUnary();
        left = op === '*' ? left * right : left / right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseAddSub() {
    let left = parseMulDiv();
    while (true) {
      skip();
      const op = objSrc[pos];
      if (op === '+' || op === '-') {
        pos++;
        const right = parseMulDiv();
        left = op === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseValue() {
    skip();
    const c = objSrc[pos];
    if (c === '[' || c === '"' || c === "'") return parsePrimary();
    if (/^(?:true|false|null)\b/.test(objSrc.slice(pos))) return parsePrimary();
    return parseAddSub();
  }

  skip();
  if (objSrc[pos] !== '{') throw new SyntaxError('Expected "{" for T3_CONFIG.cues');
  pos++;
  const out = {};
  skip();
  while (pos < n && objSrc[pos] !== '}') {
    let key;
    if (objSrc[pos] === '"' || objSrc[pos] === "'") {
      key = readJsString();
    } else {
      const km = /^(?:[A-Za-z_$][\w$]*|\d+)/.exec(objSrc.slice(pos));
      if (!km) throw new SyntaxError(`Expected cue key in T3_CONFIG.cues near "${objSrc.slice(pos, pos + 20)}"`);
      key = km[0];
      pos += km[0].length;
    }
    skip();
    if (objSrc[pos] !== ':') throw new SyntaxError(`Expected ':' after cue key "${key}" in T3_CONFIG.cues`);
    pos++;
    const val = parseValue();
    out[key] = val;
    skip();
    if (objSrc[pos] === ',') {
      pos++;
      skip();
    } else {
      break;
    }
  }
  if (objSrc[pos] !== '}') throw new SyntaxError('Expected closing "}" for T3_CONFIG.cues');
  return out;
}

/**
 * Statically extract `window.T3_CONFIG.cues` from an HTML page string.
 * Skips HTML comments and JS comments; evaluates integers, arrays, and simple
 * numeric expressions without `eval`. Returns `null` if no `T3_CONFIG.cues`
 * object is found.
 */
export function parsePageConfigCues(htmlText) {
  if (typeof htmlText !== 'string') {
    throw new TypeError('parsePageConfigCues expects an HTML string');
  }
  const scripts = extractInlineScripts(htmlText);
  let merged = null;

  for (const script of scripts) {
    let i = 0;
    const n = script.length;
    while (i < n) {
      const skipped = skipJsStringOrComment(script, i);
      if (skipped > i) {
        i = skipped;
        continue;
      }
      const rest = script.slice(i);
      const prevCh = i > 0 ? script[i - 1] : '';
      if (!/[\w$]/.test(prevCh)) {
        const directM = /^(?:(?:window|globalThis|self)\s*\.\s*)?T3_CONFIG\s*\.\s*cues\s*=\s*/.exec(rest);
        if (directM) {
          const objStart = skipWsAndComments(script, i + directM[0].length);
          if (script[objStart] === '{') {
            const objEnd = findBalancedJsBraceEnd(script, objStart);
            if (objEnd > objStart) {
              const parsed = evalJsCuesLiteral(script.slice(objStart, objEnd));
              merged = Object.assign(merged || {}, parsed);
              i = objEnd;
              continue;
            }
          }
        }
        const cfgM = /^(?:(?:window|globalThis|self)\s*\.\s*)?T3_CONFIG\s*=\s*/.exec(rest);
        if (cfgM) {
          const cfgStart = skipWsAndComments(script, i + cfgM[0].length);
          if (script[cfgStart] === '{') {
            const cfgEnd = findBalancedJsBraceEnd(script, cfgStart);
            if (cfgEnd > cfgStart) {
              const cuesSrc = findTopLevelPropObject(script.slice(cfgStart, cfgEnd), 'cues');
              if (cuesSrc) {
                const parsed = evalJsCuesLiteral(cuesSrc);
                merged = Object.assign(merged || {}, parsed);
              }
              i = cfgEnd;
              continue;
            }
          }
        }
      }
      i++;
    }
  }
  return merged;
}

export function readPageConfigCues(htmlPath) {
  const abs = path.resolve(htmlPath);
  const html = fs.readFileSync(abs, 'utf8');
  return parsePageConfigCues(html);
}

// ---------------------------------------------------------------------------
// 3. Schema v1 Validator (unknown keys allowed & ignored)
// ---------------------------------------------------------------------------

export function validateShots(data, opts = {}) {
  const errors = [];
  const err = (code, loc, message) => errors.push({ code, path: loc, message });

  if (!isPlainObject(data)) {
    err('INVALID_ROOT', '$', 'T3_SHOTS root must be a JSON object');
    return { ok: false, errors, summary: null };
  }

  if (data.version !== 1) {
    err('INVALID_VERSION', 'version', `version must be 1 (got ${JSON.stringify(data.version)})`);
  }

  // new_project.mjs marks the template's table it copies into a project; the film's own table does not carry the mark
  if (data.sample === true) {
    err('SAMPLE_TABLE', 'sample', "this is still the template's sample table: write the film's own shots, cues and text into it and remove \"sample\"");
  }

  if (typeof data.fps !== 'number' || !Number.isFinite(data.fps) || data.fps <= 0) {
    err('INVALID_FPS', 'fps', `fps must be a positive finite number (got ${JSON.stringify(data.fps)})`);
  }

  const explicitTotalFrames =
    Number.isInteger(opts.totalFrames) && opts.totalFrames > 0 ? opts.totalFrames : null;

  if (!Array.isArray(data.shots) || data.shots.length === 0) {
    err('INVALID_SHOTS', 'shots', 'shots must be a non-empty array');
    return { ok: false, errors, summary: null };
  }

  // Validate text table structure first so we can check shot.text references
  const hasTextObj = data.text !== undefined;
  if (hasTextObj && !isPlainObject(data.text)) {
    err('INVALID_TEXT_TABLE', 'text', 'text must be an object mapping text id -> entry');
  }
  const textMap = isPlainObject(data.text) ? data.text : {};

  const seenIds = new Map();
  const validRangeShots = [];
  let maxShotTo = -1;
  let minShotFrom = Infinity;
  let total3DFrames = 0;
  let total2DFrames = 0;

  for (let i = 0; i < data.shots.length; i++) {
    const s = data.shots[i];
    const loc = `shots[${i}]`;
    if (!isPlainObject(s)) {
      err('INVALID_SHOT', loc, 'shot entry must be an object');
      continue;
    }

    const idLabel = typeof s.id === 'string' && s.id.trim().length > 0 ? s.id : `#${i}`;
    if (typeof s.id !== 'string' || s.id.trim().length === 0) {
      err('INVALID_SHOT_ID', `${loc}.id`, 'shot.id must be a non-empty string');
    } else if (seenIds.has(s.id)) {
      err('DUPLICATE_SHOT_ID', `${loc}.id`, `duplicate shot id "${s.id}" (first seen at shots[${seenIds.get(s.id)}])`);
    } else {
      seenIds.set(s.id, i);
    }

    const fromIsInt = Number.isInteger(s.from);
    const toIsInt = Number.isInteger(s.to);
    if (!fromIsInt) {
      err('INVALID_FRAME', `${loc}.from`, `shot "${idLabel}" from must be an integer (got ${JSON.stringify(s.from)})`);
    } else if (s.from < 0) {
      err('OUT_OF_BOUNDS', `${loc}.from`, `shot "${idLabel}" from=${s.from} is out of bounds (< 0)`);
    }
    if (!toIsInt) {
      err('INVALID_FRAME', `${loc}.to`, `shot "${idLabel}" to must be an integer (got ${JSON.stringify(s.to)})`);
    } else if (s.to < 0) {
      err('OUT_OF_BOUNDS', `${loc}.to`, `shot "${idLabel}" to=${s.to} is out of bounds (< 0)`);
    }

    if (fromIsInt && toIsInt) {
      if (s.from > s.to) {
        err('INVALID_RANGE', loc, `shot "${idLabel}" has from (${s.from}) > to (${s.to})`);
      } else {
        if (explicitTotalFrames !== null && s.to >= explicitTotalFrames) {
          err(
            'OUT_OF_BOUNDS',
            `${loc}.to`,
            `shot "${idLabel}" to=${s.to} exceeds totalFrames-1 (${explicitTotalFrames - 1})`
          );
        }
        if (s.from >= 0) {
          if (s.from < minShotFrom) minShotFrom = s.from;
          if (s.to > maxShotTo) maxShotTo = s.to;
          const dur = s.to - s.from + 1;
          if (s.kind === '3D') total3DFrames += dur;
          else if (s.kind === '2D') total2DFrames += dur;
        }
        validRangeShots.push({ idx: i, id: idLabel, from: s.from, to: s.to });
      }
    }

    if (s.kind !== undefined && s.kind !== '2D' && s.kind !== '3D') {
      err('INVALID_KIND', `${loc}.kind`, `shot "${idLabel}" kind must be "2D" or "3D" (got ${JSON.stringify(s.kind)})`);
    }

    if (s.params !== undefined && !isPlainObject(s.params)) {
      err('INVALID_PARAMS', `${loc}.params`, `shot "${idLabel}" params must be an object`);
    }

    if (s.text !== undefined) {
      if (!Array.isArray(s.text)) {
        err('INVALID_TEXT_REF', `${loc}.text`, `shot "${idLabel}" text must be an array of text ids`);
      } else {
        for (let ti = 0; ti < s.text.length; ti++) {
          const tid = s.text[ti];
          if (typeof tid !== 'string' || tid.length === 0) {
            err('INVALID_TEXT_REF', `${loc}.text[${ti}]`, `shot "${idLabel}" text id must be a non-empty string`);
          } else if (!Object.prototype.hasOwnProperty.call(textMap, tid)) {
            err('MISSING_TEXT_REF', `${loc}.text[${ti}]`, `shot "${idLabel}" references missing text id "${tid}"`);
          }
        }
      }
    }
  }

  // Overlap check across all shots with valid [from, to]
  const sortedShots = [...validRangeShots].sort((a, b) => (a.from - b.from) || (a.to - b.to) || (a.idx - b.idx));
  for (let i = 1; i < sortedShots.length; i++) {
    const prev = sortedShots[i - 1];
    const cur = sortedShots[i];
    if (cur.from <= prev.to) {
      const ovEnd = Math.min(prev.to, cur.to);
      err(
        'SHOT_OVERLAP',
        `shots[${cur.idx}]`,
        `shot "${cur.id}" [${cur.from}..${cur.to}] overlaps with "${prev.id}" [${prev.from}..${prev.to}] on frames [${cur.from}..${ovEnd}]`
      );
    }
  }

  const totalFrames = explicitTotalFrames !== null ? explicitTotalFrames : (maxShotTo >= 0 ? maxShotTo + 1 : 0);
  const maxValidFrame = totalFrames - 1;

  // Validate shot.trans bounds now that maxValidFrame is known
  for (let i = 0; i < data.shots.length; i++) {
    const s = data.shots[i];
    if (!isPlainObject(s) || s.trans === undefined || s.trans === null) continue;
    const loc = `shots[${i}].trans`;
    const idLabel = typeof s.id === 'string' && s.id ? s.id : `#${i}`;
    const tr = s.trans;
    if (!isPlainObject(tr)) {
      err('INVALID_TRANS', loc, `shot "${idLabel}" trans must be an object { kind, from, to }`);
      continue;
    }
    if (typeof tr.kind !== 'string' || tr.kind.trim().length === 0) {
      err('INVALID_TRANS', `${loc}.kind`, `shot "${idLabel}" trans.kind must be a non-empty string`);
    }
    const tfInt = Number.isInteger(tr.from);
    const ttInt = Number.isInteger(tr.to);
    if (!tfInt) err('INVALID_FRAME', `${loc}.from`, `shot "${idLabel}" trans.from must be an integer`);
    if (!ttInt) err('INVALID_FRAME', `${loc}.to`, `shot "${idLabel}" trans.to must be an integer`);
    if (tfInt && tr.from < 0) err('OUT_OF_BOUNDS', `${loc}.from`, `shot "${idLabel}" trans.from=${tr.from} < 0`);
    if (ttInt && tr.to < 0) err('OUT_OF_BOUNDS', `${loc}.to`, `shot "${idLabel}" trans.to=${tr.to} < 0`);
    if (tfInt && ttInt) {
      if (tr.from > tr.to) {
        err('INVALID_RANGE', loc, `shot "${idLabel}" trans.from (${tr.from}) > trans.to (${tr.to})`);
      }
      if (maxValidFrame >= 0 && (tr.from > maxValidFrame || tr.to > maxValidFrame)) {
        err(
          'OUT_OF_BOUNDS',
          loc,
          `shot "${idLabel}" trans [${tr.from}..${tr.to}] exceeds film frame range [0..${maxValidFrame}]`
        );
      }
    }
  }

  // Validate top-level `text` entries
  if (isPlainObject(data.text)) {
    for (const [tid, entry] of Object.entries(data.text)) {
      const loc = `text.${tid}`;
      if (!isPlainObject(entry)) {
        err('INVALID_TEXT_ENTRY', loc, `text "${tid}" must be an object`);
        continue;
      }
      if (typeof entry.str !== 'string' || entry.str.length === 0) {
        err('INVALID_TEXT_ENTRY', `${loc}.str`, `text "${tid}" str must be a non-empty string`);
      }
      if (entry.lang !== undefined && typeof entry.lang !== 'string') {
        err('INVALID_TEXT_ENTRY', `${loc}.lang`, `text "${tid}" lang must be a string`);
      }
      if (entry.role !== undefined && typeof entry.role !== 'string') {
        err('INVALID_TEXT_ENTRY', `${loc}.role`, `text "${tid}" role must be a string`);
      }
      if (entry.src !== undefined && typeof entry.src !== 'string') {
        err('INVALID_TEXT_ENTRY', `${loc}.src`, `text "${tid}" src must be a string`);
      }
      const fInt = Number.isInteger(entry.from);
      const tInt = Number.isInteger(entry.to);
      if (!fInt) err('INVALID_FRAME', `${loc}.from`, `text "${tid}" from must be an integer`);
      if (!tInt) err('INVALID_FRAME', `${loc}.to`, `text "${tid}" to must be an integer`);
      if (fInt && entry.from < 0) err('OUT_OF_BOUNDS', `${loc}.from`, `text "${tid}" from=${entry.from} < 0`);
      if (tInt && entry.to < 0) err('OUT_OF_BOUNDS', `${loc}.to`, `text "${tid}" to=${entry.to} < 0`);
      if (fInt && tInt) {
        if (entry.from > entry.to) {
          err('INVALID_RANGE', loc, `text "${tid}" from (${entry.from}) > to (${entry.to})`);
        }
        if (maxValidFrame >= 0 && (entry.from > maxValidFrame || entry.to > maxValidFrame)) {
          err(
            'OUT_OF_BOUNDS',
            loc,
            `text "${tid}" [${entry.from}..${entry.to}] exceeds film frame range [0..${maxValidFrame}]`
          );
        }
      }
    }
  }

  // Validate top-level `cues`: each value is a number or array of numbers in [0, totalFrames]
  // (allowing end-of-film sentinel cue at totalFrames, e.g. end: 1680 when shots cover 0..1679)
  let cueCount = 0;
  if (data.cues !== undefined) {
    if (!isPlainObject(data.cues)) {
      err('INVALID_CUES', 'cues', 'cues must be an object');
    } else {
      for (const [name, val] of Object.entries(data.cues)) {
        cueCount++;
        const loc = `cues.${name}`;
        if (typeof val === 'number') {
          if (!Number.isFinite(val)) {
            err('INVALID_CUE', loc, `cue "${name}" must be a finite number`);
          } else if (val < 0 || val > totalFrames) {
            err('CUE_OUT_OF_BOUNDS', loc, `cue "${name}"=${val} is out of bounds [0..${totalFrames}]`);
          }
        } else if (Array.isArray(val)) {
          for (let ci = 0; ci < val.length; ci++) {
            const v = val[ci];
            if (typeof v !== 'number' || !Number.isFinite(v)) {
              err('INVALID_CUE', `${loc}[${ci}]`, `cue "${name}[${ci}]" must be a finite number (got ${JSON.stringify(v)})`);
            } else if (v < 0 || v > totalFrames) {
              err('CUE_OUT_OF_BOUNDS', `${loc}[${ci}]`, `cue "${name}[${ci}]"=${v} is out of bounds [0..${totalFrames}]`);
            }
          }
        } else {
          err('INVALID_CUE', loc, `cue "${name}" must be a number or number[]`);
        }
      }
      // Cross-check against page `window.T3_CONFIG.cues` when `--page <index.html>` is provided:
      // same-named keys with different values or types are errors; matching or one-sided keys pass.
      if (isPlainObject(opts.pageCues)) {
        for (const [name, shotsVal] of Object.entries(data.cues)) {
          if (!Object.prototype.hasOwnProperty.call(opts.pageCues, name)) continue;
          const pageVal = opts.pageCues[name];
          if (!stableEqual(pageVal, shotsVal)) {
            err(
              'CUE_PAGE_CONFLICT',
              `cues.${name}`,
              `cue "${name}" conflicts with page T3_CONFIG.cues (page=${JSON.stringify(pageVal)}, shots=${JSON.stringify(shotsVal)})`
            );
          }
        }
      }
    }
  }

  // Validate top-level `tracks`
  const trackCounts = {};
  if (data.tracks !== undefined) {
    if (!isPlainObject(data.tracks)) {
      err('INVALID_TRACKS', 'tracks', 'tracks must be an object mapping track name -> array');
    } else {
      for (const [tName, items] of Object.entries(data.tracks)) {
        const loc = `tracks.${tName}`;
        if (!Array.isArray(items)) {
          err('INVALID_TRACK', loc, `track "${tName}" must be an array`);
          continue;
        }
        trackCounts[tName] = items.length;
        const seenTrackIds = new Set();
        for (let ti = 0; ti < items.length; ti++) {
          const item = items[ti];
          const iloc = `${loc}[${ti}]`;
          if (!isPlainObject(item)) {
            err('INVALID_TRACK_ITEM', iloc, `track item ${iloc} must be an object`);
            continue;
          }
          const itemLabel = typeof item.id === 'string' && item.id.trim() ? item.id : `#${ti}`;
          if (typeof item.id !== 'string' || item.id.trim().length === 0) {
            err('INVALID_TRACK_ITEM', `${iloc}.id`, `track item ${iloc}.id must be a non-empty string`);
          } else if (seenTrackIds.has(item.id)) {
            err('DUPLICATE_TRACK_ITEM_ID', `${iloc}.id`, `duplicate id "${item.id}" in track "${tName}"`);
          } else {
            seenTrackIds.add(item.id);
          }
          const fInt = Number.isInteger(item.from);
          const tInt = Number.isInteger(item.to);
          if (!fInt) err('INVALID_FRAME', `${iloc}.from`, `track item "${tName}.${itemLabel}" from must be an integer`);
          if (!tInt) err('INVALID_FRAME', `${iloc}.to`, `track item "${tName}.${itemLabel}" to must be an integer`);
          if (fInt && item.from < 0) err('OUT_OF_BOUNDS', `${iloc}.from`, `track item "${tName}.${itemLabel}" from=${item.from} < 0`);
          if (tInt && item.to < 0) err('OUT_OF_BOUNDS', `${iloc}.to`, `track item "${tName}.${itemLabel}" to=${item.to} < 0`);
          if (fInt && tInt) {
            if (item.from > item.to) {
              err('INVALID_RANGE', iloc, `track item "${tName}.${itemLabel}" from (${item.from}) > to (${item.to})`);
            }
            if (maxValidFrame >= 0 && (item.from > maxValidFrame || item.to > maxValidFrame)) {
              err(
                'OUT_OF_BOUNDS',
                iloc,
                `track item "${tName}.${itemLabel}" [${item.from}..${item.to}] exceeds film frame range [0..${maxValidFrame}]`
              );
            }
          }
          if (item.label !== undefined && typeof item.label !== 'string') {
            err('INVALID_TRACK_ITEM', `${iloc}.label`, `track item "${tName}.${itemLabel}" label must be a string`);
          }
          if (item.params !== undefined && !isPlainObject(item.params)) {
            err('INVALID_PARAMS', `${iloc}.params`, `track item "${tName}.${itemLabel}" params must be an object`);
          }
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      version: data.version,
      fps: data.fps,
      shotCount: data.shots.length,
      minFrame: minShotFrom === Infinity ? null : minShotFrom,
      maxFrame: maxShotTo >= 0 ? maxShotTo : null,
      totalFrames,
      frames3D: total3DFrames,
      frames2D: total2DFrames,
      cueCount,
      textCount: Object.keys(textMap).length,
      tracks: trackCounts,
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Structured Diff (`--diff <old.js> <new.js>`)
// ---------------------------------------------------------------------------

function unwrapData(docOrData) {
  return isPlainObject(docOrData) && Object.prototype.hasOwnProperty.call(docOrData, 'data') && isPlainObject(docOrData.meta)
    ? docOrData.data
    : docOrData;
}

function stableEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!stableEqual(a[i], b[i])) return false;
    return true;
  }
  if (typeof a === 'object') {
    if (Array.isArray(b)) return false;
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!stableEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function diffObjectFields(oldObj, newObj) {
  const diffs = [];
  const keys = new Set([...Object.keys(oldObj || {}), ...Object.keys(newObj || {})]);
  for (const k of keys) {
    const hasOld = Object.prototype.hasOwnProperty.call(oldObj, k);
    const hasNew = Object.prototype.hasOwnProperty.call(newObj, k);
    if (!hasOld && hasNew) {
      diffs.push({ field: k, op: 'add', after: newObj[k] });
    } else if (hasOld && !hasNew) {
      diffs.push({ field: k, op: 'remove', before: oldObj[k] });
    } else if (!stableEqual(oldObj[k], newObj[k])) {
      diffs.push({ field: k, op: 'modify', before: oldObj[k], after: newObj[k] });
    }
  }
  return diffs;
}

export function diffShots(oldDoc, newDoc) {
  const a = unwrapData(oldDoc) || {};
  const b = unwrapData(newDoc) || {};
  const changes = [];

  // 1. meta (version, fps)
  for (const k of ['version', 'fps']) {
    if (!stableEqual(a[k], b[k])) {
      changes.push({ section: 'meta', op: 'modify', id: k, before: a[k], after: b[k] });
    }
  }

  // 2. shots (by id)
  const aShots = Array.isArray(a.shots) ? a.shots : [];
  const bShots = Array.isArray(b.shots) ? b.shots : [];
  const aMap = new Map(aShots.map((s, i) => [s && s.id != null ? String(s.id) : `#${i}`, s]));
  const bMap = new Map(bShots.map((s, i) => [s && s.id != null ? String(s.id) : `#${i}`, s]));

  for (const [id, sa] of aMap) {
    if (!bMap.has(id)) {
      changes.push({ section: 'shots', op: 'remove', id, before: sa });
    } else {
      const sb = bMap.get(id);
      const fields = diffObjectFields(sa, sb);
      if (fields.length > 0) {
        changes.push({ section: 'shots', op: 'modify', id, fields });
      }
    }
  }
  for (const [id, sb] of bMap) {
    if (!aMap.has(id)) {
      changes.push({ section: 'shots', op: 'add', id, after: sb });
    }
  }
  // Check relative order of shared shots
  const aCommon = [...aMap.keys()].filter((id) => bMap.has(id));
  const bCommon = [...bMap.keys()].filter((id) => aMap.has(id));
  if (!stableEqual(aCommon, bCommon)) {
    changes.push({ section: 'shots', op: 'modify', id: '<order>', before: aCommon, after: bCommon });
  }

  // 3. cues
  const aCues = isPlainObject(a.cues) ? a.cues : {};
  const bCues = isPlainObject(b.cues) ? b.cues : {};
  for (const k of new Set([...Object.keys(aCues), ...Object.keys(bCues)])) {
    const inA = Object.prototype.hasOwnProperty.call(aCues, k);
    const inB = Object.prototype.hasOwnProperty.call(bCues, k);
    if (!inA && inB) changes.push({ section: 'cues', op: 'add', id: k, after: bCues[k] });
    else if (inA && !inB) changes.push({ section: 'cues', op: 'remove', id: k, before: aCues[k] });
    else if (!stableEqual(aCues[k], bCues[k])) {
      changes.push({ section: 'cues', op: 'modify', id: k, before: aCues[k], after: bCues[k] });
    }
  }

  // 4. text
  const aText = isPlainObject(a.text) ? a.text : {};
  const bText = isPlainObject(b.text) ? b.text : {};
  for (const k of new Set([...Object.keys(aText), ...Object.keys(bText)])) {
    const inA = Object.prototype.hasOwnProperty.call(aText, k);
    const inB = Object.prototype.hasOwnProperty.call(bText, k);
    if (!inA && inB) changes.push({ section: 'text', op: 'add', id: k, after: bText[k] });
    else if (inA && !inB) changes.push({ section: 'text', op: 'remove', id: k, before: aText[k] });
    else if (!stableEqual(aText[k], bText[k])) {
      const fields = isPlainObject(aText[k]) && isPlainObject(bText[k]) ? diffObjectFields(aText[k], bText[k]) : null;
      changes.push({ section: 'text', op: 'modify', id: k, before: aText[k], after: bText[k], fields });
    }
  }

  // 5. tracks
  const aTracks = isPlainObject(a.tracks) ? a.tracks : {};
  const bTracks = isPlainObject(b.tracks) ? b.tracks : {};
  for (const tName of new Set([...Object.keys(aTracks), ...Object.keys(bTracks)])) {
    const inA = Object.prototype.hasOwnProperty.call(aTracks, tName);
    const inB = Object.prototype.hasOwnProperty.call(bTracks, tName);
    if (!inA && inB) {
      changes.push({ section: 'tracks', op: 'add', id: tName, after: bTracks[tName] });
      continue;
    }
    if (inA && !inB) {
      changes.push({ section: 'tracks', op: 'remove', id: tName, before: aTracks[tName] });
      continue;
    }
    const ta = Array.isArray(aTracks[tName]) ? aTracks[tName] : [];
    const tb = Array.isArray(bTracks[tName]) ? bTracks[tName] : [];
    const taMap = new Map(ta.map((it, i) => [it && it.id != null ? String(it.id) : `#${i}`, it]));
    const tbMap = new Map(tb.map((it, i) => [it && it.id != null ? String(it.id) : `#${i}`, it]));
    for (const [id, ia] of taMap) {
      if (!tbMap.has(id)) changes.push({ section: 'tracks', op: 'remove', id: `${tName}.${id}`, before: ia });
      else {
        const ib = tbMap.get(id);
        const fields = diffObjectFields(ia, ib);
        if (fields.length > 0) changes.push({ section: 'tracks', op: 'modify', id: `${tName}.${id}`, fields });
      }
    }
    for (const [id, ib] of tbMap) {
      if (!taMap.has(id)) changes.push({ section: 'tracks', op: 'add', id: `${tName}.${id}`, after: ib });
    }
  }

  // 6. Unknown top-level keys
  const extraKeys = new Set(
    [...Object.keys(a), ...Object.keys(b)].filter((k) => !KNOWN_TOP_KEYS.has(k))
  );
  for (const k of extraKeys) {
    const inA = Object.prototype.hasOwnProperty.call(a, k);
    const inB = Object.prototype.hasOwnProperty.call(b, k);
    if (!inA && inB) changes.push({ section: 'extra', op: 'add', id: k, after: b[k] });
    else if (inA && !inB) changes.push({ section: 'extra', op: 'remove', id: k, before: a[k] });
    else if (!stableEqual(a[k], b[k])) {
      changes.push({ section: 'extra', op: 'modify', id: k, before: a[k], after: b[k] });
    }
  }

  const summary = {
    added: changes.filter((c) => c.op === 'add').length,
    removed: changes.filter((c) => c.op === 'remove').length,
    modified: changes.filter((c) => c.op === 'modify').length,
    total: changes.length,
  };
  return { changes, summary };
}

export function formatDiff(diff) {
  if (!diff || diff.changes.length === 0) return 'No differences.';
  const lines = [];
  const sym = { add: '+', remove: '-', modify: '~' };
  for (const c of diff.changes) {
    const p = `${sym[c.op]} [${c.section}] ${c.id}`;
    if (c.op === 'add') {
      lines.push(`${p}: ${JSON.stringify(c.after)}`);
    } else if (c.op === 'remove') {
      lines.push(`${p}: ${JSON.stringify(c.before)}`);
    } else if (c.fields) {
      const parts = c.fields.map((f) => {
        if (f.op === 'add') return `+${f.field}=${JSON.stringify(f.after)}`;
        if (f.op === 'remove') return `-${f.field}=${JSON.stringify(f.before)}`;
        return `${f.field}: ${JSON.stringify(f.before)} -> ${JSON.stringify(f.after)}`;
      });
      lines.push(`${p}: ${parts.join('; ')}`);
    } else {
      lines.push(`${p}: ${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)}`);
    }
  }
  lines.push(
    `Summary: +${diff.summary.added} added, -${diff.summary.removed} removed, ~${diff.summary.modified} modified (${diff.summary.total} total)`
  );
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 5. Human-readable Markdown exporter (`--md`)
// ---------------------------------------------------------------------------

function mdCell(v) {
  if (v === undefined || v === null) return '';
  return String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function formatShotsMd(docOrData) {
  const data = unwrapData(docOrData);
  const fps = data.fps || 24;
  const shots = Array.isArray(data.shots) ? data.shots : [];
  const maxTo = shots.reduce((m, s) => (Number.isInteger(s.to) && s.to > m ? s.to : m), -1);
  const totalFrames = maxTo >= 0 ? maxTo + 1 : 0;
  const durSec = totalFrames / fps;
  let frames3D = 0;
  let frames2D = 0;
  for (const s of shots) {
    if (Number.isInteger(s.from) && Number.isInteger(s.to) && s.to >= s.from) {
      const len = s.to - s.from + 1;
      if (s.kind === '3D') frames3D += len;
      else if (s.kind === '2D') frames2D += len;
    }
  }
  const pct3D = totalFrames > 0 ? ((frames3D / totalFrames) * 100).toFixed(1) : '0.0';

  const lines = [];
  lines.push('# 镜头表');
  lines.push('');
  lines.push(
    `- 版本：v${data.version} · 帧率：${fps} fps · 镜头数：${shots.length} · 总帧数：${totalFrames}（0–${maxTo}，${durSec.toFixed(2)} s） · 3D：${frames3D} f（${pct3D}%） · 2D：${frames2D} f`
  );
  lines.push('');
  lines.push('## 镜头');
  lines.push('');
  lines.push('| id | 帧 | 帧数 | act | world | kind | what | cut | text |');
  lines.push('|---|---|---:|---|---|---|---|---|---|');
  for (const s of shots) {
    const len = Number.isInteger(s.from) && Number.isInteger(s.to) ? s.to - s.from + 1 : '';
    const range = Number.isInteger(s.from) && Number.isInteger(s.to) ? `f${s.from}–${s.to}` : '';
    let cutStr = s.cut || '';
    if (s.trans && isPlainObject(s.trans)) {
      const tSpan = `f${s.trans.from}–${s.trans.to}`;
      cutStr = cutStr && cutStr !== s.trans.kind ? `${cutStr} / ${s.trans.kind} (${tSpan})` : `${s.trans.kind || cutStr} (${tSpan})`;
    }
    const textStr = Array.isArray(s.text) ? s.text.join(', ') : '';
    lines.push(
      `| ${mdCell(s.id)} | ${range} | ${len} | ${mdCell(s.act)} | ${mdCell(s.world)} | ${mdCell(s.kind)} | ${mdCell(s.what)} | ${mdCell(cutStr)} | ${mdCell(textStr)} |`
    );
  }

  if (isPlainObject(data.cues) && Object.keys(data.cues).length > 0) {
    lines.push('');
    lines.push('## 卡点（cues）');
    lines.push('');
    lines.push('| 名称 | 帧 | 秒 |');
    lines.push('|---|---|---|');
    for (const [k, v] of Object.entries(data.cues)) {
      if (Array.isArray(v)) {
        const secList = v.map((x) => (x / fps).toFixed(3)).join(', ');
        lines.push(`| ${mdCell(k)} | [${v.join(', ')}] | [${secList}] |`);
      } else {
        lines.push(`| ${mdCell(k)} | ${v} | ${(v / fps).toFixed(3)} |`);
      }
    }
  }

  if (isPlainObject(data.text) && Object.keys(data.text).length > 0) {
    lines.push('');
    lines.push('## 字表（text）');
    lines.push('');
    lines.push('| id | 帧 | 帧数 | lang | role | str | src |');
    lines.push('|---|---|---:|---|---|---|---|');
    for (const [tid, t] of Object.entries(data.text)) {
      const len = Number.isInteger(t.from) && Number.isInteger(t.to) ? t.to - t.from + 1 : '';
      lines.push(
        `| ${mdCell(tid)} | f${t.from}–${t.to} | ${len} | ${mdCell(t.lang)} | ${mdCell(t.role)} | ${mdCell(t.str)} | ${mdCell(t.src)} |`
      );
    }
  }

  if (isPlainObject(data.tracks) && Object.keys(data.tracks).length > 0) {
    lines.push('');
    lines.push('## 轨道（tracks）');
    for (const [tName, items] of Object.entries(data.tracks)) {
      if (!Array.isArray(items)) continue;
      lines.push('');
      lines.push(`### ${mdCell(tName)}（${items.length}）`);
      lines.push('');
      lines.push('| id | 帧 | 帧数 | label | params |');
      lines.push('|---|---|---:|---|---|');
      for (const it of items) {
        const len = Number.isInteger(it.from) && Number.isInteger(it.to) ? it.to - it.from + 1 : '';
        const pStr = it.params && Object.keys(it.params).length > 0 ? JSON.stringify(it.params) : '';
        lines.push(`| ${mdCell(it.id)} | f${it.from}–${it.to} | ${len} | ${mdCell(it.label)} | ${mdCell(pStr)} |`);
      }
    }
  }

  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// 6. Built-in Self-Test (`--self-test`) covering J-1 & J-2
// ---------------------------------------------------------------------------

function runSelfTest() {
  let passed = 0;
  let failed = 0;
  const assert = (name, cond, detail = '') => {
    if (cond) {
      passed++;
      console.log(`PASS  ${name}`);
    } else {
      failed++;
      console.error(`FAIL  ${name}${detail ? ' — ' + detail : ''}`);
    }
  };

  const validDoc = {
    version: 1,
    fps: 24,
    shots: [
      { id: 'S01', from: 0, to: 23, act: 'A', world: 'W1', kind: '3D', what: 'open', cut: 'hard', text: ['t1'], params: {} },
      { id: 'S02', from: 24, to: 47, act: 'A', world: 'W2', kind: '2D', what: 'card', cut: 'hard', params: {} },
    ],
    cues: { drop: 24, beats: [0, 12, 24, 36], end: 48 },
    text: { t1: { str: '测试字幕', lang: 'zh', role: 'caption', from: 2, to: 20, src: '' } },
    tracks: { phrases: [{ id: 'P1', from: 0, to: 47, label: 'opening', params: {} }] },
  };

  // J-1: valid + 5 mandatory invalid cases
  assert('J-1 valid document passes (0 errors)', validateShots(validDoc).ok);

  const dup = structuredClone(validDoc);
  dup.shots[1].id = 'S01';
  assert(
    'J-1 duplicate shot id flagged',
    validateShots(dup).errors.some((e) => e.code === 'DUPLICATE_SHOT_ID')
  );

  const overlap = structuredClone(validDoc);
  overlap.shots[1].from = 23;
  assert(
    'J-1 overlapping shot frames flagged',
    validateShots(overlap).errors.some((e) => e.code === 'SHOT_OVERLAP')
  );

  const oob = structuredClone(validDoc);
  oob.text.t1.to = 60;
  assert(
    'J-1 out-of-bounds text range flagged',
    validateShots(oob).errors.some((e) => e.code === 'OUT_OF_BOUNDS')
  );

  const missingText = structuredClone(validDoc);
  missingText.shots[0].text = ['does_not_exist'];
  assert(
    'J-1 missing text reference flagged',
    validateShots(missingText).errors.some((e) => e.code === 'MISSING_TEXT_REF')
  );

  const badCue = structuredClone(validDoc);
  badCue.cues.beats = [0, 49];
  assert(
    'J-1 out-of-bounds cue flagged',
    validateShots(badCue).errors.some((e) => e.code === 'CUE_OUT_OF_BOUNDS')
  );

  // J-2: byte-for-byte round-trip with unknown keys & non-alphabetical key order + live mutation proof
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chiaki-shots-selftest-'));
  try {
    const weirdRaw = [
      '// Leading comment preserved',
      'window.T3_SHOTS = {',
      '  "zebraTop": "keep-first",',
      '  "version": 1,',
      '  "fps": 24,',
      '  "shots": [',
      '    { "zExtra": 9, "id": "S01", "from": 0, "to": 23, "aExtra": true, "text": ["t1"], "params": { "k2": 2, "k1": 1 } }',
      '  ],',
      '  "cues": { "drop": 12, "20": 20, "2": 2 },',
      '  "text": {',
      '    "t1": { "uKey": "stay", "str": "字幕", "lang": "zh", "role": "caption", "from": 0, "to": 23, "src": "" }',
      '  },',
      '  "tracks": {',
      '    "phrases": [ { "trkCustom": "ok", "id": "P1", "from": 0, "to": 23, "label": "", "params": {} } ]',
      '  }',
      '};',
      '',
    ].join('\r\n');
    const p = path.join(tmpDir, 'shots.js');
    fs.writeFileSync(p, weirdRaw, 'utf8');
    const origBuf = fs.readFileSync(p);
    const parsed = readShotsFile(p);
    assert('J-2 unknown keys pass validation', validateShots(parsed.data).ok);
    const out = serializeShots(parsed);
    assert(
      'J-2 byte-for-byte round-trip (Buffer.compare === 0)',
      Buffer.compare(Buffer.from(out, 'utf8'), origBuf) === 0
    );
    // Live mutation proof (proves serializer reads parsed.data, not cached raw text)
    parsed.data.shots[0].zExtra = 999;
    const mutated = serializeShots(parsed);
    assert('J-2 live mutation reflected in serialized output', mutated.includes('"zExtra": 999'));

    // Diff & MD smoke checks
    const d = diffShots(validDoc, dup);
    assert('diffShots detects shot change', d.summary.total > 0);
    const md = formatShotsMd(validDoc);
    assert('formatShotsMd outputs table rows', md.includes('| S01 |') && md.includes('| S02 |'));

    // --page T3_CONFIG.cues cross-check
    const pageHtmlMatch = `<!doctype html><script>/* drop: 999 */ window.T3_CONFIG = { cues: { drop: 24, pageOnly: 10 } };</script>`;
    const pageCuesMatch = parsePageConfigCues(pageHtmlMatch);
    assert('page cues matching passes', validateShots(validDoc, { pageCues: pageCuesMatch }).ok);
    const pageHtmlConflict = `<!doctype html><!-- <script>window.T3_CONFIG = { cues: { drop: 1 } };</script> --><script>window.T3_CONFIG = { cues: { drop: 20 + 5, beats: 12 } };</script>`;
    const pageCuesConflict = parsePageConfigCues(pageHtmlConflict);
    const conflictRes = validateShots(validDoc, { pageCues: pageCuesConflict });
    assert(
      'page cues conflict flagged with both values',
      !conflictRes.ok &&
        conflictRes.errors.some((e) => e.code === 'CUE_PAGE_CONFLICT' && e.path === 'cues.drop' && e.message.includes('page=25') && e.message.includes('shots=24')) &&
        conflictRes.errors.some((e) => e.code === 'CUE_PAGE_CONFLICT' && e.path === 'cues.beats')
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\nshots_check --self-test: ${passed} passed, ${failed} failed`);
  return failed === 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------
// 7. CLI Entrypoint
// ---------------------------------------------------------------------------

function printUsage() {
  console.error([
    'Usage:',
    '  node scripts/shots_check.mjs <shots.js> [--frames <N>] [--page <index.html>] [--json]',
    '  node scripts/shots_check.mjs --diff <old.js> <new.js>',
    '  node scripts/shots_check.mjs --md <shots.js>',
    '  node scripts/shots_check.mjs --write <out.js> <in.js>',
    '  node scripts/shots_check.mjs --roundtrip <shots.js>',
    '  node scripts/shots_check.mjs --self-test',
  ].join('\n'));
}

function main(argv) {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    printUsage();
    return argv.length === 0 ? 1 : 0;
  }

  if (argv.includes('--self-test')) {
    return runSelfTest();
  }

  // --diff <old.js> <new.js>
  const diffIdx = argv.indexOf('--diff');
  if (diffIdx >= 0) {
    const oldPath = argv[diffIdx + 1];
    const newPath = argv[diffIdx + 2];
    if (!oldPath || !newPath) {
      printUsage();
      return 1;
    }
    try {
      const oldDoc = readShotsFile(oldPath);
      const newDoc = readShotsFile(newPath);
      const diff = diffShots(oldDoc, newDoc);
      if (argv.includes('--json')) {
        console.log(JSON.stringify(diff, null, 2));
      } else {
        console.log(formatDiff(diff));
      }
      return 0;
    } catch (e) {
      console.error(`ERROR: ${e.message}`);
      return 1;
    }
  }

  // --write <out.js> <in.js>
  const writeIdx = argv.indexOf('--write');
  if (writeIdx >= 0) {
    const outPath = argv[writeIdx + 1];
    const inPath = argv[writeIdx + 2];
    if (!outPath || !inPath) {
      printUsage();
      return 1;
    }
    try {
      const parsed = readShotsFile(inPath);
      writeShotsFile(outPath, parsed);
      return 0;
    } catch (e) {
      console.error(`ERROR: ${e.message}`);
      return 1;
    }
  }

  // --roundtrip <shots.js>
  const rtIdx = argv.indexOf('--roundtrip');
  if (rtIdx >= 0) {
    const inPath = argv[rtIdx + 1] || argv.find((a) => !a.startsWith('-'));
    if (!inPath) {
      printUsage();
      return 1;
    }
    try {
      const abs = path.resolve(inPath);
      const rawBuf = fs.readFileSync(abs);
      const parsed = parseShotsText(rawBuf.toString('utf8'));
      const outStr = serializeShots(parsed);
      const outBuf = Buffer.from(outStr, 'utf8');
      if (Buffer.compare(outBuf, rawBuf) === 0) {
        console.log(`ROUNDTRIP OK: ${inPath} (${rawBuf.length} bytes identical)`);
        return 0;
      }
      let firstDiff = 0;
      const minLen = Math.min(rawBuf.length, outBuf.length);
      while (firstDiff < minLen && rawBuf[firstDiff] === outBuf[firstDiff]) firstDiff++;
      console.error(
        `ROUNDTRIP MISMATCH: ${inPath} (orig=${rawBuf.length} bytes, out=${outBuf.length} bytes, first diff at byte ${firstDiff})`
      );
      return 2;
    } catch (e) {
      console.error(`ERROR: ${e.message}`);
      return 1;
    }
  }

  // --md <shots.js> (or <shots.js> --md) / validation with optional --frames & --page
  const wantMd = argv.includes('--md');
  const wantJson = argv.includes('--json');
  let totalFramesOpt = null;
  let pagePathOpt = null;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--md' || a === '--json') continue;
    if (a === '--frames') {
      const v = Number(argv[i + 1]);
      if (!Number.isInteger(v) || v <= 0) {
        console.error('ERROR: --frames expects a positive integer');
        return 1;
      }
      totalFramesOpt = v;
      i++;
      continue;
    }
    if (a === '--page') {
      const p = argv[i + 1];
      if (!p || p.startsWith('-')) {
        console.error('ERROR: --page expects an HTML file path');
        return 1;
      }
      pagePathOpt = p;
      i++;
      continue;
    }
    if (a.startsWith('-')) {
      console.error(`ERROR: unknown option ${a}`);
      printUsage();
      return 1;
    }
    positional.push(a);
  }

  if (positional.length !== 1) {
    printUsage();
    return 1;
  }

  let parsed;
  try {
    parsed = readShotsFile(positional[0]);
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    return 1;
  }

  if (wantMd) {
    process.stdout.write(formatShotsMd(parsed));
    return 0;
  }

  let pageCues = null;
  if (pagePathOpt !== null) {
    try {
      pageCues = readPageConfigCues(pagePathOpt);
    } catch (e) {
      console.error(`ERROR: failed to read --page ${pagePathOpt}: ${e.message}`);
      return 1;
    }
  }

  const valOpts = {};
  if (totalFramesOpt !== null) valOpts.totalFrames = totalFramesOpt;
  if (pageCues !== null) valOpts.pageCues = pageCues;
  const res = validateShots(parsed.data, valOpts);
  if (wantJson) {
    console.log(JSON.stringify(res, null, 2));
  } else if (res.ok) {
    const s = res.summary;
    console.log(
      `OK: ${positional[0]} — ${s.shotCount} shots, frames ${s.minFrame}..${s.maxFrame} (${s.totalFrames} f @ ${s.fps} fps), ${s.cueCount} cues, ${s.textCount} text entries`
    );
  } else {
    console.error(`FAIL: ${positional[0]} — ${res.errors.length} error(s):`);
    for (const e of res.errors) {
      console.error(`  [${e.code}] ${e.path}: ${e.message}`);
    }
  }
  return res.ok ? 0 : 2;
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  const selfPath = path.resolve(fileURLToPath(import.meta.url));
  const entryPath = path.resolve(process.argv[1]);
  return process.platform === 'win32'
    ? selfPath.toLowerCase() === entryPath.toLowerCase()
    : selfPath === entryPath;
})();

if (isMain) {
  process.exit(main(process.argv.slice(2)));
}
