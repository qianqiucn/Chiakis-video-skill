// T3 Studio: the player, the timeline, the render bar and the review notes.
// It plays the way an editing program does:
//  - a frame that has been rendered plays from the frame cache (1280x720 JPEGs the server keeps), smoothly;
//  - a frame that has not is drawn by the film's own page while it plays, as fast as the page can; the sound keeps
//    time, frames the page cannot keep up with are skipped, and the readout says how many a second came out;
//  - 「渲染」 (Enter) has the server render the frames that are missing or out of date; each lands in the cache and
//    is shown as it lands, and the render bar on the timeline turns green: green = rendered and up to date,
//    yellow = rendered before the last edit of the page's files, red = not rendered;
//  - paused, a fresh cached frame is shown as it is; a missing or out-of-date one is drawn by the page at final
//    quality. 「停下时一律用成片画质」 (G) has the page draw every paused frame.
//  - 「改了就自动重渲」 (on unless the client turns it off in 详情): once the film's files have rested for a moment
//    after an edit, the frames rendered before it are rendered again in the background, so the cache, and with it
//    what plays, follows the agent's work without a key being pressed.
// The film's page runs in a frame under the server's other local name, so a heavy page has a process of its own (see
// ui/bridge.js); the Studio's clock is the film's sound.
//  - The timeline reads the film's shot table (shots.js) when it has one, else derives shots from the page's cues.
//  - A click on the paused picture drops a note; a drag circles a region; 「复制修改单」 copies them as a fix list.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cv = $('cv'), cx = cv.getContext('2d'), au = $('au'), tl = $('tl'), g = tl.getContext('2d'), pic = $('pic'), live = $('live'), marks = $('marks'), noteIn = $('note-in');
  const S = { proj: null, fps: 24, frames: 0, shots: [], texts: [], accents: [], wave: null, cur: 0, ppf: 1, scroll: 0, sel: -1, loop: false, hover: -1, drag: false,
    cssW: 0, cssH: 0, fromTable: false, live: false, notes: [], pending: null, in: null, out: null,
    editing: -1, dragIO: null, ovDrag: null, hIn: null, hOut: null, noteHits: [], auto: true };
  try { S.auto = localStorage.getItem('t3studio.auto') !== '0'; } catch { /* private mode: on */ }
  window.__studio = S;
  const C = { playing: false, rate: 1, sh: 1, f0: 0, t0: 0, audio: false };          // the clock; rate is the speed box, sh the shuttle (J K L): -4 … 4
  const rateNow = () => C.rate * C.sh;                                               // frames of film per frame of time, backward when negative
  const K = { n: 0, ver: 0, st: new Uint8Array(0), lastChange: 0, render: null, unpack: null, busy: null, where: '', inProject: false, none: 0, stale: 0, fresh: 0, timer: 0, polling: false, autoAt: 0, autoHold: -1 };   // the cache, as the server reports it
  const B = new Map(), Q = new Set();                                                // decoded frames in memory, and the ones on their way
  const L = { origin: '', state: 'off', busy: false, cur: null, want: null, id: 0, at: -1, t0: 0, ms: 0, late: false, lite: false, atLite: false };   // the film's own page; lite: it has a lighter mode for playing (bridge.js), atLite: the frame it holds was drawn in it
  const V = { f: -1, src: '', canvas: -1 };                                          // what is on screen: frame, and 'cache' or 'live'; the frame painted on the canvas
  const R = { follow: false, flash: '', flashAt: 0, auto: false, autoStarting: false };   // the render as this page drives it; auto: the running one was started by 「改了就自动重渲」
  const meter = { at: [], live: false, log: null };
  const AHEAD = 24, KEEP = 56, BAR = ['#b5443c', '#d7a928', '#39b86b'];   // frames decoded ahead of the playhead; decoded frames kept (3.7 MB each)

  const api = async (p) => { const r = await fetch(p); if (!r.ok) throw new Error(p + ' → ' + r.status); return r.json(); };
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtT = (s) => { const m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(2).padStart(5, '0'); };
  /** a length in plain words: 0.8 秒, 4 秒, 1 分 10 秒 */
  const fmtLen = (sec) => (sec < 10 ? `${(Math.round(sec * 10) / 10)} 秒` : sec < 60 ? `${Math.round(sec)} 秒` : `${Math.floor(sec / 60)} 分 ${Math.round(sec % 60)} 秒`);
  const fmtDay = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const fmtDate = (ms) => { const d = new Date(ms), p = (n) => String(n).padStart(2, '0'); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  const PALETTE = ['#39608f', '#3f7d6c', '#7a5a96', '#8f6d3a', '#56718f', '#8a4f4f', '#4d7f8f', '#6f7f3f'];
  const hue = (key) => { let h = 0; for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };

  /** shots from the film's shot table (closed frame ranges, page-local) */
  function shotsFromTable(d, frames) {
    return (d.shots || []).filter((s) => Number.isFinite(s.from) && Number.isFinite(s.to) && s.to >= s.from && s.from < frames)
      .map((s) => ({ id: String(s.id), from: s.from, to: Math.min(s.to, frames - 1), what: s.what || '', act: s.act || '', kind: s.kind || '', world: s.world || '', cut: s.cut || '', color: hue(s.act || String(s.id).replace(/[\d\s/].*$/, '')) }))
      .sort((a, b) => a.from - b.from);
  }
  /** until a film carries a shot table: every distinct cue frame starts a shot, named by the cues on it */
  function shotsFromCues(cues, frames) {
    const by = new Map();
    for (const [name, f] of Object.entries(cues || {})) { if (!Number.isFinite(f) || f < 0 || f >= frames) continue; if (!by.has(f)) by.set(f, []); by.get(f).push(name); }
    if (!by.has(0)) by.set(0, ['开头']);
    const at = [...by.keys()].sort((a, b) => a - b), out = [];
    for (let i = 0; i < at.length; i++) { const from = at[i], to = (i + 1 < at.length ? at[i + 1] : frames) - 1; if (to >= from) out.push({ id: by.get(from).join(' / '), from, to, what: '', color: hue((by.get(from)[0].match(/^[^\d\s/]+/) || [''])[0]) }); }
    return out;
  }
  /** lay out, once, every string the panel and the timeline will show for this film: the first layout of a line of
   *  Chinese costs the main thread tens of milliseconds (font fallback), and while the cache plays that is lost frames */
  function warmText() {
    const words = [];
    for (const s of S.shots) words.push(s.id, s.what, s.world, s.kind, s.cut);
    for (const t of S.texts) words.push(t.str);
    const all = [...new Set(words.filter(Boolean))].join(' ');
    let box = $('warm'); if (!box) { box = document.createElement('div'); box.id = 'warm'; box.setAttribute('aria-hidden', 'true'); box.style.cssText = 'position:absolute;left:0;top:0;width:280px;height:0;overflow:hidden;visibility:hidden;pointer-events:none'; document.body.appendChild(box); }
    box.innerHTML = `<dl><dd>${esc(all)}</dd><dd class="plain">${esc(all)}</dd></dl><span class="chip">${esc(all)}</span>`;
    void box.offsetHeight;
    g.save(); g.font = '11px ' + css('--mono'); g.measureText(all); g.restore();
  }
  const shotAt = (f) => { for (let i = 0; i < S.shots.length; i++) if (f >= S.shots[i].from && f <= S.shots[i].to) return i; return -1; };
  const shotName = (f) => { const i = shotAt(f); return i >= 0 ? S.shots[i].id : ''; };
  /** the stretch that loops and that 「渲染」 renders: the in and out points when either is set, else a selected shot */
  const range = () => (S.in != null || S.out != null ? { from: S.in != null ? S.in : 0, to: S.out != null ? S.out : S.frames - 1, io: true }
    : S.sel >= 0 && S.shots[S.sel] ? { from: S.shots[S.sel].from, to: S.shots[S.sel].to, io: false } : null);
  const loopShot = () => (S.loop ? range() || S.shots[shotAt(S.cur)] || null : null);

  // ------------------------------------------------------------------ project
  /** keep = the same film read again after its files changed: the playhead, the notes and the selection stay */
  async function load(id, keep) {
    const p = await api('/api/project?id=' + encodeURIComponent(id));
    const same = !!(keep && S.proj && S.proj.id === id);
    if (!same) {
      C.playing = false; try { au.pause(); } catch { /* nothing loaded */ }
      playUI(false);
      for (const b of B.values()) b.close(); B.clear(); Q.clear();
      Object.assign(K, { n: 0, ver: 0, st: new Uint8Array(0), lastChange: 0, render: null, unpack: null, busy: null, none: 0, stale: 0, fresh: 0 });
      V.f = -1; V.src = ''; V.canvas = -1; R.follow = false; cx.clearRect(0, 0, cv.width, cv.height);
    }
    const was = S.frames;
    S.proj = p; S.fps = p.fps || 24;
    S.frames = p.frames || (p.preview ? p.preview.frames : 0);
    const table = p.shots && p.shots.data;
    S.fromTable = !!(table && Array.isArray(table.shots) && table.shots.length);
    S.shotsNote = S.fromTable ? '' : p.shots && p.shots.sample ? '镜头表还是模板里的样例，没有用它：时间轴先按卡点分段' : p.shots && p.shots.error ? '镜头表读不出来：时间轴先按卡点分段' : '这部片还没有镜头表：时间轴按卡点分段';
    S.shots = S.fromTable ? shotsFromTable(table, S.frames) : shotsFromCues(p.cues, S.frames);
    S.texts = S.fromTable ? Object.entries(table.text || {}).filter(([, t]) => Number.isFinite(t.from) && Number.isFinite(t.to)).map(([id, t]) => ({ id, from: t.from, to: t.to, str: t.str || '', lang: t.lang || '' })).sort((a, b) => a.from - b.from) : [];
    S.accents = p.accents || [];
    warmText();
    if (same) { S.cur = clamp(S.cur, 0, Math.max(0, S.frames - 1)); if (S.sel >= S.shots.length) { S.sel = -1; S.loop = false; $('b-loop').classList.remove('on'); } if (S.in != null && S.in >= S.frames) S.in = null; if (S.out != null && S.out >= S.frames) S.out = null; }
    else { S.cur = 0; S.sel = -1; S.wave = null; S.loop = false; $('b-loop').classList.remove('on'); S.in = S.out = null; C.sh = 1; }
    document.title = '剪辑台 · ' + p.name;
    $('novideo').hidden = true; pic.hidden = false;
    const url = p.audio ? p.audio.url : '';
    if (au.dataset.url !== url) { au.dataset.url = url; if (url) au.src = url; else au.removeAttribute('src'); au.load(); }
    for (const b of ['b-play', 'b-loop', 'b-render', 'b-in', 'b-out', 'b-compose', 'b-prevcue', 'b-nextcue', 'b-back', 'b-fwd']) $(b).disabled = !S.frames;
    $('pv-info').textContent = p.preview ? `预览 · ${fmtDay(p.preview.mtime)}` : '还没有预览视频';
    if (!same) loadNotes();
    if (!same || was !== S.frames) fit();
    fitPic(); side(); readout(); ioText(); drawMarks(); draw(); refreshWaiting();
    if (!same) unloadLive();                    // the film's own page comes in when its drawing is first wanted
    api(`/api/waveform?id=${encodeURIComponent(id)}&n=6000`).then((w) => { if (S.proj && S.proj.id === id) { S.wave = w; draw(); } }).catch(() => {});
    await pollCache();
  }

  /** 「详情」: the render state in numbers, where things are on disk, the last render's outcome, the files changed
   *  since the preview; a dot on its button when there is something there to see */
  function side() {
    const p = S.proj, pv = p.preview, dl = $('pv-detail');
    dl.innerHTML = `<dt>全片</dt><dd>${S.frames} 帧 · ${fmtLen(S.frames / S.fps)}</dd><dt>已渲好</dt><dd>${K.fresh} 帧</dd><dt>要重渲</dt><dd>${K.stale} 帧</dd><dt>没渲</dt><dd>${K.none} 帧</dd>` +
      `<dt>帧放在</dt><dd>${K.where ? `<code>${esc(K.where)}</code>` + (K.inProject ? '' : '（不在片子的文件夹里）') : '—'}</dd>` +
      (pv ? `<dt>预览</dt><dd><code>${esc(pv.file)}</code> · ${pv.width}×${pv.height} · ${fmtDate(pv.mtime)}</dd>` : '') +
      `<dt>页面</dt><dd><code>${esc(p.page)}</code></dd>` +
      `<dt>镜头表</dt><dd>${p.shots ? `<code>${esc(p.shots.file)}</code>` + (p.shots.error ? '（读不出：' + esc(p.shots.error) + '）' : '') : '没有，按卡点分'}</dd>`;
    const r = K.render, notes = [];
    if (r && !r.running) {
      if (r.state === 'error') notes.push('渲染没有做完：' + (r.fail || '出错'));
      else if (r.why === 'changed') notes.push(S.auto ? '渲到一半片子的文件又改了：等它改完，会自动接着渲改过的地方。' : '渲到一半片子的文件改了，已经停下：再按一次「渲染」。');
      else if (r.state === 'stopped') notes.push(`渲染停了：这次渲了 ${r.done} 帧，都留着。`);
      else if (r.state === 'done') notes.push(`上次渲染做完了：${r.done} 帧，用了 ${r.seconds} 秒。`);
    }
    if (r && r.errors && r.errors.length) notes.push('渲染时片子的网页报了错，这些帧可能缺东西：\n' + r.errors.slice(0, 3).join('\n'));
    if (K.busy) notes.push(`「${K.busy}」正在渲染，等它渲完才能渲这一页。`);
    const warn = !!((r && (r.state === 'error' || (r.errors && r.errors.length))) || K.busy);
    $('render-note').textContent = notes.join('\n');
    $('render-note').className = warn || (r && r.why === 'changed' && !S.auto) ? 'warn' : '';
    const ch = pv ? pv.changed : [];
    $('changed').innerHTML = ch.length ? '预览视频渲好之后改过的文件：' + ch.slice(0, 6).map((c) => `<code>${esc(c.file)} · ${fmtDate(c.mtime)}</code>`).join('') + (ch.length > 6 ? `<code>…还有 ${ch.length - 6} 个</code>` : '') : '';
    $('b-details').classList.toggle('warn', warn);
    $('b-auto').classList.toggle('on', S.auto); $('b-live').classList.toggle('on', S.live);
    shotInfo();
  }
  const KIND = { '2d': '平面', '3d': '三维', 'mixed': '平面加三维' };
  const CUT = { hard: '直接切', cut: '直接切', smash: '硬切', blur: '模糊转场', fade: '淡入淡出', dissolve: '叠化', flash: '闪白', white: '闪白', wipe: '擦除', glitch: '故障转场', match: '匹配剪辑', whip: '甩镜头', push: '推出', zoom: '推拉转场' };
  function shotInfo() {
    const i = S.sel >= 0 ? S.sel : shotAt(S.cur), s = S.shots[i], dl = $('shot-info');
    S.infoFor = i;
    if (!s) { dl.innerHTML = '<dt>—</dt>'; return; }
    const n = s.to - s.from + 1, beats = S.proj.bpm ? (n / S.fps) * S.proj.bpm / 60 : null;
    const on = S.texts.filter((t) => t.from <= s.to && t.to >= s.from);
    const kind = [s.world, KIND[String(s.kind).toLowerCase()] || s.kind].filter(Boolean).join(' · ');
    dl.innerHTML = `<dt>镜头</dt><dd>${esc(s.id)} · 第 ${i + 1} 个，共 ${S.shots.length} 个</dd>` + (s.what ? `<dt>画面</dt><dd>${esc(s.what)}</dd>` : '') +
      `<dt>时间</dt><dd>${fmtT(s.from / S.fps)} – ${fmtT(s.to / S.fps)}</dd><dt>长度</dt><dd>${fmtLen(n / S.fps)} · ${n} 帧${beats ? ' · 约 ' + beats.toFixed(1) + ' 拍' : ''}</dd>` +
      `<dt>帧号</dt><dd>${s.from} – ${s.to}</dd>` +
      (kind ? `<dt>场景</dt><dd>${esc(kind)}</dd>` : '') + (s.cut ? `<dt>进场</dt><dd>${esc(CUT[String(s.cut).toLowerCase()] || s.cut)}</dd>` : '') +
      (on.length ? `<dt>画面字</dt><dd>${on.map((t) => esc(t.str)).join('<br>')}</dd>` : '') +
      (S.shotsNote ? `<dt>镜头表</dt><dd>${esc(S.shotsNote)}</dd>` : '');
  }

  // ------------------------------------------------------------------ the picture box: 16:9 inside whatever room there is
  function fitPic() {
    const box = $('stagebox').getBoundingClientRect(); if (!box.width || !box.height) return;
    const w = Math.min(box.width, box.height * 16 / 9), h = w * 9 / 16;
    pic.style.width = w + 'px'; pic.style.height = h + 'px';
    live.style.transform = `scale(${w / 1920})`;
  }
  new ResizeObserver(fitPic).observe($('stagebox'));

  // ------------------------------------------------------------------ the frame cache
  const st = (f) => (f >= 0 && f < K.st.length && !K.blind ? K.st[f] : 0);     // 0 not rendered, 1 rendered before the last edit, 2 fresh
  function drop(f) { const b = B.get(f); if (b) { b.close(); B.delete(f); } if (V.f === f && V.src === 'cache') V.f = -1; }
  /** have frame f decoded and in memory soon (urgent: the frame wanted on screen now) */
  function want(f, urgent) {
    if (!st(f) || B.has(f) || Q.has(f) || Q.size >= (urgent ? 10 : 6)) return;
    const id = S.proj.id; Q.add(f);
    fetch(`/frame/${encodeURIComponent(id)}/${f}.jpg?v=${K.ver}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status))))).then((b) => createImageBitmap(b))
      .then((bmp) => {
        Q.delete(f);
        if (!S.proj || S.proj.id !== id) { bmp.close(); return; }
        B.set(f, bmp);
        if (B.size > KEEP) { const back = C.playing && rateNow() < 0, lo = S.cur - (back ? AHEAD + 8 : 6), hi = S.cur + (back ? 6 : AHEAD + 8); for (const k of [...B.keys()]) { if (k !== V.f && (k < lo || k > hi)) { B.get(k).close(); B.delete(k); } } }
        if (!C.playing && S.cur === f) present();
      }).catch(() => { Q.delete(f); });
  }
  function paint(f, bmp) {
    cx.drawImage(bmp, 0, 0, cv.width, cv.height);
    V.f = f; V.src = 'cache'; V.canvas = f; tally(false); layer();
  }
  async function pollCache() {
    clearTimeout(K.timer);
    if (!S.proj || K.polling) return;
    const id = S.proj.id; let d = null;
    K.polling = true;
    try { d = await api(`/api/cache?id=${encodeURIComponent(id)}&since=${K.ver}`); K.old = false; }
    catch (e) { if (/→ 404$/.test(e.message) && !K.old) { K.old = true; status(); } }      // else the server is restarting: next time
    K.polling = false;
    if (!S.proj || S.proj.id !== id) return;
    if (d) {
      const a = new Uint8Array(d.n);
      for (const [x, y] of d.have) a.fill(1, x, y + 1);
      for (const [x, y] of d.fresh) a.fill(2, x, y + 1);
      for (const [x, y] of d.changed) for (let f = x; f <= y; f++) drop(f);
      const thumbs = S.editing < 0 && S.notes.some((n) => d.changed.some(([x, y]) => n.f >= x && n.f <= y));
      if (K.lastChange > 0 && d.lastChange > K.lastChange) { L.late = true; K.autoAt = performance.now() + 2500; }   // the page's files were edited: its own frame has to be loaded again, and what was rendered before it, once the edits rest
      const other = d.preview !== (S.proj.preview ? Math.round(S.proj.preview.mtime) : 0) || d.sound !== (S.proj.audio ? S.proj.audio.mtime : 0);   // its preview video or its sound is not the one this page read
      let none = 0, stale = 0, fresh = 0; for (let f = 0; f < a.length; f++) { if (a[f] === 2) fresh++; else if (a[f] === 1) stale++; else none++; }
      Object.assign(K, { n: d.n, ver: d.ver, st: a, lastChange: d.lastChange, render: d.render, unpack: d.unpack, busy: d.busy, where: d.where, inProject: d.inProject, none, stale, fresh });
      if ((L.late || other) && !K.rereading && !(C.playing && V.src === 'live')) { reread(); return; }
      const r = K.render;
      if (r && r.running && R.follow && !C.playing && r.last >= 0) setCur(r.last);        // the playhead rides the render
      if (!(r && r.running)) R.follow = false;
      status(); side(); draw();
      if (!C.playing) present();
      if (thumbs) renderNotes();
      autoRender();
    }
    const busy = (K.render && K.render.running) || (K.unpack && K.unpack.running);
    K.timer = setTimeout(pollCache, busy ? 200 : 2000);
  }
  const pollSoon = () => { clearTimeout(K.timer); K.timer = setTimeout(pollCache, 60); };
  /** The page's files were edited, or it has another preview video: the film is read again (frames, shots, cues), and
   *  after an edit its own page is loaded again, so what is on screen is the new state. Never under a picture the page
   *  is drawing: that waits for the pause. */
  function reread() {
    const again = L.late; L.late = false; K.rereading = true;
    if (again && L.state !== 'off') loadLive();
    load(S.proj.id, true).then(() => { K.rereading = false; }, () => { K.rereading = false; L.late = L.late || again; pollSoonAfter(); });
  }
  const pollSoonAfter = () => { clearTimeout(K.timer); K.timer = setTimeout(pollCache, 2000); };

  // ------------------------------------------------------------------ the film's own page
  // It is loaded only when its drawing is wanted: a heavy page keeps the graphics card busy while it comes up, and a
  // cache that plays meanwhile loses frames. A film whose frames are all fresh never loads it.
  let liveTimer = 0;
  /** take the page out; it is loaded again the next time its drawing is wanted */
  function unloadLive() {
    clearTimeout(liveTimer);
    Object.assign(L, { state: 'off', busy: false, cur: null, want: null, at: -1, lite: false, atLite: false });
    if (V.src === 'live') { V.f = -1; V.src = ''; }
    live.src = 'about:blank';
    layer();
  }
  function loadLive() {
    if (!S.proj) return;
    Object.assign(L, { state: 'loading', busy: false, cur: null, want: null, at: -1, lite: false, atLite: false, t0: performance.now() });
    if (V.src === 'live') { V.f = -1; V.src = ''; }
    live.src = `${L.origin}${S.proj.liveUrl}?still=1&bare=1&studio=1&t=${((S.proj.base + S.cur + 0.5) / S.fps).toFixed(5)}&v=${Date.now()}`;
    layer();
  }
  const post = (m) => { try { live.contentWindow.postMessage(m, L.origin); } catch { /* not there yet */ } };
  setInterval(() => {
    if (L.state === 'loading') { if (performance.now() - L.t0 > 90000) { L.state = 'error'; layer(); } else post({ t3: 'ping' }); }
    else if (L.state === 'ready' && L.busy && L.cur && performance.now() - L.cur.sent > 90000) { L.state = 'error'; L.busy = false; L.cur = null; layer(); }   // a frame that never came back
  }, 250);
  const asked = new Map();   // questions put to the page (test aid)
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== live.contentWindow || e.origin !== L.origin || !m || m.t3 !== 1) return;
    if (m.re === 'ready') { if (L.state === 'loading') { L.state = 'ready'; L.lite = !!m.lite; layer(); if (!C.playing) present(); } return; }
    if (m.re === 'time') { const res = asked.get(m.id); if (res) { asked.delete(m.id); res(m); } return; }
    if (m.re === 'done' && L.cur && m.id === L.cur.id) {
      const w = L.cur; L.cur = null; L.busy = false; L.at = w.f; L.atLite = !!m.lite; L.ms = m.ms;
      if (w.cb) w.cb(w.f, m.ms);
      pump(); layer();
    }
  });
  /** have the page draw frame f; a newer request replaces one that has not been sent yet */
  function liveSeek(f, fast, cb) { L.want = { f, fast, cb }; pump(); }
  function pump() {
    if (L.state !== 'ready' || L.busy || !L.want) return;
    const w = L.want; L.want = null; L.busy = true; w.id = ++L.id; w.sent = performance.now(); L.cur = w;
    post({ t3: 'seek', id: w.id, fast: !!w.fast, t: (S.proj.base + w.f + 0.5) / S.fps });
  }

  // ------------------------------------------------------------------ what is on screen
  /** the canvas (a cached frame) covers the page's frame, or uncovers it; the tag says which is showing and why */
  function layer() {
    cv.style.visibility = V.src === 'live' ? 'hidden' : 'visible';
    const tag = $('src-tag'), f = S.cur, on = V.f === f || C.playing;
    let text = '', cls = '';
    if (!S.proj || !S.frames) text = '';
    else if (C.playing) { text = V.src === 'live' ? (L.lite ? '当场算 · 预览画质' : '当场算') : V.src === 'cache' ? '已渲好' : ''; cls = V.src === 'live' ? 'busy' : 'cache'; }
    else if (on && V.src === 'live') { const lite = L.at === f && L.atLite; text = lite ? '预览画质，正在按成片画质重画…' : '当场算出 · 成片画质'; cls = lite ? 'busy' : 'live'; }
    else if (!(S.live || st(f) !== 2)) { text = on ? '已渲好 · 720p' : ''; cls = 'cache'; }
    else if (!st(f) && L.state === 'error') { text = '网页没载入成功，这一帧又没渲过：没有画面'; cls = 'busy'; }
    else {
      // the page's own drawing is wanted and is not on screen yet
      const have = on && V.src === 'cache' ? (st(f) === 2 ? '已渲好' : '旧画面（文件改过）') : '';
      const wait = L.state === 'loading' || L.state === 'off' ? (have ? '网页还在载入' : '正在载入网页…') : L.state === 'error' ? '网页没载入成功' : (have ? '正在算新的…' : '正在算这一帧…');
      text = [have, wait].filter(Boolean).join(' · '); cls = 'busy';
    }
    tag.innerHTML = text ? `<span class="dot"></span>${esc(text)}` : ''; tag.className = 'chip ' + cls;
    $('pic-hint').hidden = !(S.proj && S.frames && !C.playing && !S.pending && !M.open);
  }
  /** paused: put the playhead's frame on screen */
  function present() {
    if (C.playing || !S.proj || !S.frames) return;
    const f = S.cur, s = st(f);
    if (s) { const bmp = B.get(f); if (bmp) { if (V.f !== f) paint(f, bmp); } else want(f, true); }
    for (let k = 1; k <= 3; k++) { want(f + k); want(f - k); }
    const coming = (L.cur && L.cur.f === f && !L.cur.fast) || (L.want && L.want.f === f && !L.want.fast);
    const up = V.f === f && V.src === 'live' && !(L.at === f && L.atLite);   // the page's frame is up, and it is a final one
    if ((S.live || s !== 2) && (L.state === 'ready' || L.state === 'off') && !up && !coming) {
      const show = () => { if (!C.playing && S.cur === f) { V.f = f; V.src = 'live'; layer(); } };
      clearTimeout(liveTimer);
      if (L.state === 'ready' && L.at === f && !L.atLite && !L.busy && !L.want) show();   // a frame it drew while playing, in its lighter mode, is drawn again
      // with a cached picture already up, the page is asked only once the playhead has rested: its frame can take
      // seconds and keeps the graphics card busy, which a play started meanwhile would feel; with no picture, at once
      else liveTimer = setTimeout(() => {
        if (C.playing || S.cur !== f) return;
        if (L.state === 'off') loadLive();           // once it is up, its 'ready' brings this frame round again
        else liveSeek(f, false, show);
      }, s ? 300 : S.drag ? 140 : 30);
    }
    layer();
  }
  /** playing: put frame f on screen if it can be had now; a frame that cannot is skipped */
  function show(f) {
    const lp = loopShot();
    if (V.f !== f) {
      if (st(f)) { const bmp = B.get(f); if (bmp) paint(f, bmp); else want(f, true); }
      else if (L.state === 'off') loadLive();
      else if (L.state === 'ready' && !L.busy) liveSeek(f, true, (k) => { if (C.playing) { V.f = k; V.src = 'live'; tally(true); layer(); } });
    }
    const dir = rateNow() < 0 ? -1 : 1;
    for (let k = 1; k <= AHEAD; k++) { let n = f + dir * k; if (lp) { if (n > lp.to) n = lp.from + (n - lp.to - 1); else if (n < lp.from) n = lp.to - (lp.from - n - 1); } want(n); }
  }
  /** frames shown in the last second, and where they came from */
  function tally(fromLive) {
    if (!C.playing) return;
    const now = performance.now(); meter.at.push(now); meter.live = fromLive;
    while (meter.at.length && now - meter.at[0] > 1000) meter.at.shift();
    if (meter.log) meter.log.push({ f: V.f, src: V.src, t: now, cur: S.cur });
  }
  setInterval(() => {
    const el = $('r-drop');
    if (!C.playing) { el.textContent = ''; el.className = 'chip'; return; }
    const now = performance.now(), n = meter.at.filter((t) => now - t <= 1000).length, full = Math.min(60, S.fps * Math.abs(rateNow()));
    el.textContent = `${C.sh === 1 ? '' : C.sh < 0 ? `倒放 ${-C.sh}× · ` : `${C.sh}× · `}${meter.live ? '当场算' : '已渲好'} · 每秒 ${n} 帧`;
    el.className = 'chip' + (n < full * 0.9 ? ' slow' : '');
  }, 400);

  // ------------------------------------------------------------------ the clock and the transport
  function readout() {
    const f = S.cur, t = f / S.fps, i = shotAt(f), s = S.shots[i];
    $('r-frame').textContent = `第 ${f} 帧`;
    $('r-time').textContent = fmtT(t);
    $('r-shot').textContent = s ? s.id : ''; $('r-what').textContent = s && s.what ? s.what : '';
    document.querySelector('.ro-shot').style.visibility = s ? '' : 'hidden';
    const p = S.proj;
    if (p && p.bpm) { const b = (t - (p.beatOffset || 0)) * p.bpm / 60, k = Math.floor(b + 1e-6); $('r-beat').textContent = b >= 0 ? `第 ${Math.floor(k / 4) + 1} 小节 第 ${(k % 4) + 1} 拍` : ''; } else $('r-beat').textContent = '';
    if (S.sel < 0 && i !== S.infoFor) shotInfo();
    markHere();
  }
  /** the note on the frame shown, lit in the list */
  function markHere() {
    for (const li of $('notes').children) {
      const n = S.notes[+li.dataset.i], here = !!n && !C.playing && n.f === S.cur;
      li.classList.toggle('here', here); const chip = li.querySelector('.here-chip'); if (chip) chip.hidden = !here;
    }
  }
  function playUI(on) { const b = $('b-play'); b.classList.toggle('playing', on); b.querySelector('.lab').textContent = on ? '暂停' : '播放'; }
  function setCur(f) {
    f = clamp(f, 0, Math.max(0, S.frames - 1));
    if (f === S.cur) return;
    S.cur = f;
    if (C.playing && !S.drag) { const x = (f - S.scroll) * S.ppf; if (x > S.cssW - 24 || x < 0) S.scroll = clampScroll(f - (S.cssW * 0.08) / S.ppf); }
    readout(); drawMarks(); draw();
  }
  /** the frame the film is at, as a real number: the sound's own time while it plays, else the wall clock */
  function clock() {
    const now = performance.now();
    if (C.audio) {
      if (!au.paused && !au.ended && !au.seeking && au.readyState >= 3) { const x = (au.currentTime - S.proj.audio.offset) * S.fps; C.f0 = x; C.t0 = now; C.heard = true; return x; }
      if (!C.heard) { if (now - C.t0 < 1500) return C.f0; C.audio = false; C.t0 = now; return C.f0; }   // the sound has not started yet: the picture waits for it, a moment at most
      if (au.ended || au.paused) C.audio = false;                                                        // the sound ran out: go on by the wall clock from where it stopped
    }
    return C.f0 + ((now - C.t0) / 1000) * S.fps * rateNow();
  }
  function startClock(f) {
    C.f0 = f; C.t0 = performance.now(); C.audio = false; C.heard = false;
    const a = S.proj.audio, t = a ? a.offset + f / S.fps : 0, r = rateNow();
    // backward there is no sound, and the wall clock keeps the time
    if (!a || r <= 0 || !au.getAttribute('src') || t < 0 || (Number.isFinite(au.duration) && t > au.duration - 0.05)) { try { au.pause(); } catch { /* no sound */ } return; }
    try { au.currentTime = t; au.playbackRate = r; C.audio = true; const pr = au.play(); if (pr && pr.catch) pr.catch(() => { C.audio = false; }); } catch { C.audio = false; }
  }
  /** go to frame f (the client's own move ends following a render) */
  function seek(f) { R.follow = false; f = clamp(Math.round(f), 0, Math.max(0, S.frames - 1)); setCur(f); if (C.playing) startClock(f); else present(); }
  function play() {
    if (C.playing || !S.proj || !S.frames) return;
    closeNoteInput(false); R.follow = false; clearTimeout(liveTimer); L.want = null;
    const lp = loopShot(), back = rateNow() < 0; let f = S.cur;
    if (lp && (f < lp.from || f > lp.to || (back ? f <= lp.from : f >= lp.to))) f = back ? lp.to : lp.from;
    else if (!back && f >= S.frames - 1) f = 0;
    else if (back && f <= 0) return;                    // nothing before the first frame
    // the film's page still coming up would cost the cache its frames: out it goes, until a pause wants it
    if (L.state === 'loading') { let cached = true; for (let k = 0; k < 5 * S.fps && f + k < S.frames; k++) if (!st(f + k)) { cached = false; break; } if (cached) unloadLive(); }
    setCur(f); C.playing = true; meter.at.length = 0; startClock(f);
    playUI(true); drawMarks(); layer();
  }
  function pause() {
    if (!C.playing) return;
    C.playing = false; try { au.pause(); } catch { /* no sound */ }
    playUI(false); drawMarks();
    present();
    if (L.late) pollSoon();
  }
  const toggle = () => { if (C.playing) pause(); else { C.sh = 1; play(); } };       // the space bar always plays forward at the speed in the box
  /** J K L. K stops. L plays forward and J backward; the same key again doubles the speed, up to 4x; the other one
   *  turns round at 1x. With K held, a tap of J or L steps one frame. */
  let kHeld = false;
  function shuttle(dir) {
    if (!S.proj || !S.frames) return;
    if (kHeld) { pause(); seek(S.cur + dir); return; }
    const sh = C.playing && Math.sign(C.sh) === dir ? clamp(C.sh * 2, -4, 4) : dir;
    if (!C.playing) { C.sh = sh; play(); return; }
    const f = clamp(Math.floor(clock() + 1e-3), 0, S.frames - 1);
    C.sh = sh; meter.at.length = 0; setCur(f); startClock(f); layer();
  }
  function step() {
    if (!C.playing) return;
    let f = Math.floor(clock() + 1e-3);
    const lp = loopShot(), back = rateNow() < 0;
    if (lp && (f > lp.to || f < lp.from)) { f = back ? lp.to : lp.from; startClock(f); }
    else if (f >= S.frames) { setCur(S.frames - 1); pause(); return; }
    else if (f < 0) { setCur(0); pause(); return; }
    setCur(f); show(f);
  }
  (function frame() { step(); requestAnimationFrame(frame); })();
  setInterval(() => { if (document.hidden) step(); }, 200);          // a page that is not being painted gets no animation frames: the counter still moves

  const jumpShot = (d) => { const i = shotAt(S.cur); if (i < 0) return; const s = S.shots[i]; const j = d < 0 ? (S.cur > s.from ? i : Math.max(0, i - 1)) : Math.min(S.shots.length - 1, i + 1); if (S.sel >= 0) S.sel = j; seek(S.shots[j].from); shotInfo(); status(); draw(); };
  const setLoop = (on) => { S.loop = on; $('b-loop').classList.toggle('on', on); $('b-loop').querySelector('.lab').textContent = on ? '循环 · 开' : '循环'; if (on && S.sel < 0 && !range()) S.sel = shotAt(S.cur); if (!on) S.sel = -1; shotInfo(); status(); draw(); };
  /** in and out points (I, O): one stretch of the film, marked by hand; it takes the place of a selected shot */
  function ioText() {
    const a = S.in, b = S.out, el = $('r-io'), none = a == null && b == null;
    $('b-clrio').hidden = none;
    if (none) { el.innerHTML = '<span class="hint2">没有入点出点：按画面下的「入点」「出点」（I、O），标出一段来循环或渲染</span>'; return; }
    const A = a == null ? 0 : a, B = b == null ? S.frames - 1 : b, n = B - A + 1;
    el.innerHTML = `<span class="brk">入</span>${a == null ? '片头' : fmtT(A / S.fps)} <span class="d">→</span> <span class="brk">出</span>${b == null ? '片尾' : fmtT(B / S.fps)} <span class="d">· 这一段 ${fmtLen(n / S.fps)}，${n} 帧</span>`;
  }
  const marked = () => { S.sel = -1; ioText(); shotInfo(); status(); draw(); };
  function markIn() { S.in = S.cur; if (S.out != null && S.out < S.in) S.out = null; marked(); }
  function markOut() { S.out = S.cur; if (S.in != null && S.in > S.out) S.in = null; marked(); }
  function markShot() { const sh = S.shots[shotAt(S.cur)]; if (!sh) return; S.in = sh.from; S.out = sh.to; marked(); }
  function clearMarks(which) { if (which !== 'out') S.in = null; if (which !== 'in') S.out = null; ioText(); shotInfo(); status(); draw(); }
  function setLive(on) { S.live = on; $('b-live').classList.toggle('on', on); if (on && C.playing) pause(); if (!on && V.src === 'live' && st(S.cur) === 2) V.f = -1; present(); }

  // ------------------------------------------------------------------ rendering
  let TOKEN = '';
  async function postJSON(url, body) {
    for (let i = 0; i < 2; i++) {
      if (!TOKEN) TOKEN = (await api('/api/info')).token || '';
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': TOKEN }, body: JSON.stringify(body) });
      if (res.status === 403 && i === 0) { TOKEN = ''; continue; }      // a server restarted under this tab has a new token
      const j = await res.json().catch(() => ({}));
      return res.ok ? j : { error: j.error || String(res.status) };
    }
    return { error: '403' };
  }
  /** 「渲染」: in to out when the points are set, else the looped shot, else the whole page; from the playhead on, then round to the start.
   *  While it runs the same button stops it; what it has rendered stays. */
  async function renderToggle() {
    if (!S.proj || !S.frames) return;
    const id = S.proj.id, r = K.render;
    if (r && r.running) { R.follow = false; K.autoHold = K.lastChange; R.auto = false; await postJSON('/api/render', { id, stop: true }); return pollSoon(); }   // a stop by hand: 「改了就自动重渲」 waits for the next edit
    const lp = range(), from = lp ? lp.from : 0, to = lp ? lp.to : S.frames - 1;
    R.auto = false;
    const res = await postJSON('/api/render', { id, from, to, at: clamp(S.cur, from, to) });
    if (res.started) R.follow = !C.playing;
    else { R.flash = res.why === 'nothing' ? (lp ? (lp.io ? '入点到出点之间已经都是最新的' : '这个镜头已经都是最新的') : '全片已经都是最新的') : res.why === 'running' ? '' : `渲染没有开始：${res.error || '出错'}`; R.flashAt = performance.now(); }
    status(); pollSoon();
  }
  /** 「改了就自动重渲」: once the film's files have rested for a moment after an edit, the frames rendered before it
   *  are rendered again, from the playhead on; frames never rendered are left to the client's 「渲染」. A render the
   *  client started, or stopped, comes first: one stopped by hand waits for the next edit. */
  function autoRender() {
    if (!S.auto || !S.proj || !S.frames || M.open || R.autoStarting) return;
    const r = K.render;
    if (r && r.running) return;
    if (R.auto) R.auto = false;                                   // the automatic one has ended
    if (!K.stale || K.busy || (K.unpack && K.unpack.running) || K.old) return;
    if (K.autoAt && performance.now() < K.autoAt) return;
    if (K.autoHold === K.lastChange) return;
    K.autoAt = 0; R.autoStarting = true;
    const id = S.proj.id;
    postJSON('/api/render', { id, from: 0, to: S.frames - 1, at: S.cur, stale: true }).then((res) => {
      R.autoStarting = false;
      if (S.proj && S.proj.id === id && res.started) { R.auto = true; R.follow = false; }
      status(); pollSoon();
    }).catch(() => { R.autoStarting = false; });
  }
  /** frames not rendered, rendered before the last edit, and fresh, in [lo, hi] */
  function counts(lo, hi) { let n0 = 0, n1 = 0, n2 = 0; for (let f = lo; f <= hi; f++) { const k = st(f); if (k === 2) n2++; else if (k === 1) n1++; else n0++; } return [n0, n1, n2]; }
  /** the line at the top (a button: it renders what it counts) and the render button */
  function status() {
    const el = $('stale'), r = K.render, u = K.unpack, b = $('b-render');
    if (!S.proj || !S.frames) { el.hidden = true; return; }
    el.hidden = false;
    const running = !!(r && r.running), lp = range();
    b.querySelector('.lab').textContent = running ? '停止渲染' : lp ? (lp.io ? '渲染这一段' : '渲染这个镜头') : '渲染全片';
    b.classList.toggle('busy', running);
    const scope = lp ? (lp.io ? '入点到出点里' : '这个镜头里') : '全片';
    const [n0, n1, n2] = lp ? counts(lp.from, lp.to) : [K.none, K.stale, K.fresh];
    const mb = el.querySelectorAll('.mb i'); mb[0].style.flex = String(n2); mb[1].style.flex = String(n1); mb[2].style.flex = String(n0);
    const left = running && r.fps > 0 ? Math.ceil((r.total - r.done) / r.fps) : 0, ENTER = '渲染<kbd>回车</kbd>';
    let text, go = '', cls = '', can = true;
    if (K.old) { text = '剪辑台更新过了，这一页连着的还是旧的：关掉这一页，再点一次「打开剪辑台」'; cls = 'note'; can = false; }        // the page's files are newer than the server it talks to
    else if (R.flash && performance.now() - R.flashAt < 4000) { text = R.flash; cls = 'note'; can = false; }
    else if (running && r.state === 'starting') { text = r.queued && /waiting for/i.test(r.note || '') ? '渲染在排队：这台机器上有别的渲染正在跑' : (R.auto ? '片子改过了，正在打开网页自动重渲…' : '正在打开片子的网页，马上开始渲…'); go = '停止'; cls = 'run'; }
    else if (running) { text = `${R.auto ? '改过的地方正在自动重渲' : '正在渲染'} ${r.done} / ${r.total} 帧${left ? ` · 还要约 ${left >= 90 ? Math.round(left / 60) + ' 分钟' : left + ' 秒'}` : ''}`; go = '停止'; cls = 'run'; }
    else if (u && u.running) { text = `正在把预览视频拆进缓存 ${u.done} / ${u.total} 帧`; cls = 'note'; can = false; }
    else if (!K.none && !K.stale) { text = '全片都渲过，是最新的'; cls = 'ok'; can = false; }
    else if (!K.fresh && !K.stale) { text = '还没渲过：播放时由网页当场算，重的地方会卡；点这里先渲出来'; go = ENTER; }
    else if (S.auto && K.autoAt && K.stale && !(n0 && !n1)) { text = '片子刚改过：稍等一下，改过的地方会自动重渲'; go = ENTER; }
    else if (!n0 && !n1) { text = `${lp.io ? '入点到出点' : '这个镜头'}都渲好了；全片还有 ${K.none + K.stale} 帧没渲好`; cls = 'ok'; can = false; }
    else text = `${scope}有 ${n0 + n1} 帧没渲好${n1 && !n0 ? '（文件改过）' : ''}`, go = ENTER;
    el.querySelector('.txt').textContent = text; el.querySelector('.go').innerHTML = go;
    el.className = cls; el.disabled = !can && !running;
    el.title = running ? '点一下停止渲染（回车）' : can ? '点一下就渲染（回车）' : '';
  }
  setInterval(() => { if (R.flash && performance.now() - R.flashAt >= 4000) { R.flash = ''; status(); } }, 1000);

  // ------------------------------------------------------------------ review notes
  const noteKey = () => `t3studio.notes.${S.proj.id}.${S.proj.preview ? S.proj.preview.sha8 : 'nopreview'}`;
  function loadNotes() { try { S.notes = JSON.parse(localStorage.getItem(noteKey()) || '[]'); } catch { S.notes = []; } renderNotes(); }
  function saveNotes() { try { localStorage.setItem(noteKey(), JSON.stringify(S.notes)); } catch { /* private mode: notes live for this visit only */ } renderNotes(); drawMarks(); draw(); }
  const pct = (x) => Math.round(clamp(x, 0, 1) * 100);
  /** one line of the fix list: the same format the phone review page writes */
  function noteLine(n, i) {
    const where = n.x2 == null ? `位置 ${pct(n.x)}%, ${pct(n.y)}%` : `圈 ${pct(Math.min(n.x, n.x2))}–${pct(Math.max(n.x, n.x2))}%, ${pct(Math.min(n.y, n.y2))}–${pct(Math.max(n.y, n.y2))}%`;
    const shot = shotName(n.f);
    return `#${i + 1} f${n.f}（${(n.f / S.fps).toFixed(2)} s${shot ? '，' + shot : ''}）${where}${n.text ? '：' + n.text : ''}`;
  }
  function fixList() {
    const p = S.proj, pv = p.preview;
    // the first line as the phone review page writes it: name, file, fingerprint, one space apart
    return [`${p.name} ${pv ? pv.file.split('/').pop() : '无预览'} ${pv ? pv.sha8 : ''}`.trim(), ...S.notes.map(noteLine)].join('\n');
  }
  const kindOf = (n) => (n.x2 == null ? '一个点' : '一个圈');
  /** a small picture of the note's frame from the frame cache, its mark drawn over it; a frame not rendered yet says which it is */
  function thumbHTML(n) {
    const img = st(n.f) ? `<img src="/frame/${encodeURIComponent(S.proj.id)}/${n.f}.jpg?v=${K.ver}" alt="" loading="lazy" draggable="false">` : `<span class="ph">第 ${n.f} 帧</span>`;
    const mark = n.x2 == null
      ? `<circle cx="${(n.x * 1000).toFixed(1)}" cy="${(n.y * 562.5).toFixed(1)}" r="16" fill="#82a8f6" stroke="#0a0a0a" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`
      : `<ellipse cx="${((n.x + n.x2) / 2 * 1000).toFixed(1)}" cy="${((n.y + n.y2) / 2 * 562.5).toFixed(1)}" rx="${Math.max(6, Math.abs(n.x2 - n.x) / 2 * 1000).toFixed(1)}" ry="${Math.max(6, Math.abs(n.y2 - n.y) / 2 * 562.5).toFixed(1)}" fill="none" stroke="#82a8f6" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`;
    return `<figure class="thumb">${img}<svg viewBox="0 0 1000 562.5" preserveAspectRatio="none">${mark}</svg></figure>`;
  }
  function renderNotes() {
    const N = S.notes.length;
    $('note-count').textContent = N ? `${N} 条` : '';
    $('notes').innerHTML = S.notes.map((n, i) => {
      const here = !C.playing && n.f === S.cur;
      const body = S.editing === i ? `<input class="edit" maxlength="120" value="${esc(n.text || '')}" placeholder="写一句，回车保存；Esc 不改了">`
        : `<p class="t${n.text ? '' : ' empty'}">${n.text ? esc(n.text) : '（没写字）'}</p>`;
      return `<li class="note${here ? ' here' : ''}" data-i="${i}" title="点一下跳到这一帧">${thumbHTML(n)}<div><div class="meta"><span class="n">${i + 1}</span><span class="w">${fmtT(n.f / S.fps)} · ${esc(shotName(n.f) || '—')} · ${kindOf(n)}</span></div>${body}` +
        `<div class="acts"><button type="button" data-edit="${i}">修改</button><button type="button" class="x" data-del="${i}">删除</button><span class="here-chip"${here ? '' : ' hidden'}>就是这一帧</span></div></div></li>`;
    }).join('');
    if (S.editing >= 0) { const inp = $('notes').querySelector('.edit'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }
    renderSent();
  }
  function finishEdit(keep) {
    const i = S.editing; if (i < 0) return;
    const inp = $('notes').querySelector('.edit'); S.editing = -1;
    if (keep && inp && S.notes[i]) { S.notes[i].text = inp.value.trim(); saveNotes(); } else renderNotes();
  }
  $('notes').addEventListener('click', (e) => {
    if (e.target.closest('.edit')) return;
    const ed = e.target.closest('[data-edit]'); if (ed) { S.editing = +ed.dataset.edit; renderNotes(); return; }
    const del = e.target.closest('[data-del]'); if (del) { S.editing = -1; S.notes.splice(+del.dataset.del, 1); saveNotes(); return; }
    const li = e.target.closest('li'); if (li) { pause(); seek(S.notes[+li.dataset.i].f); }
  });
  $('notes').addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('edit')) return;
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finishEdit(true); } else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
  });
  $('notes').addEventListener('focusout', (e) => { if (e.target.classList && e.target.classList.contains('edit')) setTimeout(() => finishEdit(true), 0); });
  $('b-copy').onclick = async () => {
    const text = fixList();
    try { await navigator.clipboard.writeText(text); }
    catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    $('copied').textContent = '已复制'; setTimeout(() => { $('copied').textContent = ''; }, 1600);
  };
  $('b-clear').onclick = () => { if (!S.notes.length) return; S.notes = []; saveNotes(); };
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); }
    catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  }

  // ------------------------------------------------------------------ sending the notes to the agent
  // 「发送给 Agent」 opens a second step that names who gets the list, says when that agent will see it, and shows
  // the exact text. Only 「确认发送」 there sends. The server detects the agents each time the dialog opens:
  //   - one agent detected: it is named, nothing to choose;
  //   - several: a select box, once. The choice is remembered for this project (the app, and the session within it),
  //     so the next send names the same agent again; 「换一个」 brings the box back;
  //   - none: the list goes to the project's own inbox, which any agent can check when the client says 「看批注」,
  //     and it is copied as well, for an agent that can only take a paste.
  // The server files the list in the project (work/review/) and hands it to that agent.
  const M = { open: false, info: null, key: null, picked: false, changing: false, busy: false, done: false, last: null, pics: true };   // pics: a picture goes with each note (a test turns it off)
  const sentKey = () => noteKey() + '.sent';
  const sentMark = () => { try { return JSON.parse(localStorage.getItem(sentKey()) || 'null'); } catch { return null; } };
  // Who is waiting for the notes, shown from the moment the Studio opens: an agent has to have put itself on
  // standby (nothing here can do that for it), so the client should see at once whether one has.
  async function refreshWaiting() {
    if (!S.proj) return;
    let w; try { w = await api('/api/waiting?id=' + encodeURIComponent(S.proj.id)); } catch { return; }
    const el = $('agent-state'), list = w.waiting || [], n = list.length;
    el.className = n ? 'on' : 'off';
    el.textContent = n === 1 ? `${list[0].app}${list[0].title ? ' · ' + list[0].title : ''} 正在待命：批注一发出它就收到`
      : n > 1 ? `${n} 个 Agent 正在待命，发送时选一个`
        : `现在没有 Agent 在等批注：发出后，要回到你的 Agent 那里说一句「看批注」${w.untaken ? `（工程信箱里还有 ${w.untaken} 份没被取走）` : ''}`;
    return el.textContent;
  }
  setInterval(refreshWaiting, 8000);               // also while the tab is in the background: the server takes it as the page being open
  window.addEventListener('pagehide', () => { try { if (S.proj) fetch('/api/waiting?bye=1&id=' + encodeURIComponent(S.proj.id), { keepalive: true }); } catch { /* closing anyway */ } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshWaiting(); });
  function renderSent() {
    const m = S.notes.length ? sentMark() : null;
    $('sent').textContent = m && m.list === fixList() ? `已发送给 ${m.label} · ${fmtDate(m.at)}` : '';
    $('b-send').disabled = !S.notes.length; $('send-n').textContent = S.notes.length ? `${S.notes.length} 条` : '';
  }
  // what the client chose before, per project: the app, and the session within it (a session id changes when the
  // work moves to a new session; the app stays)
  const memKey = () => `t3studio.agent.${S.proj.id}`;
  const memory = () => { try { const m = JSON.parse(localStorage.getItem(memKey()) || '{}'); return m && typeof m === 'object' ? m : {}; } catch { return {}; } };
  const behind = ['top', 'work', 'timeline'];
  function closeSend() {
    if (!M.open || M.busy) return;
    M.open = false; $('modal').hidden = true; behind.forEach((id) => { $(id).inert = false; }); $('b-send').focus();
  }
  /** everything the list can go to: the detected agents, then each app that has none running as a plain inbox, then
   *  the project's own inbox */
  const targets = (info) => [...info.agents, ...info.apps.filter((a) => a.kind === 'inbox' || !info.agents.some((x) => x.peer === a.peer))];
  const unit = (a) => (a.peer === 'antigravity' ? '对话' : '会话');
  const nameOf = (a) => (a.kind === 'inbox' ? '工程信箱（等 Agent 来取）' : a.kind === 'session' ? `${a.label} · ${a.title || '没有标题'}` : a.kind === 'listener' ? `${a.label}${a.title ? ' · ' + a.title : ''}（正在待命）` : `${a.label}（没有检测到正在运行的${unit(a)}）`);
  /** who gets it without asking, or null when the client has to choose:
   *  the app chosen earlier comes first; inside an app, its waiting agent, then the session chosen earlier, then its
   *  only agent; with no agent anywhere, the project's inbox */
  function choose(info, mem) {
    const A = info.agents, of = (peer) => A.filter((a) => a.peer === peer);
    const app = (peer) => info.apps.find((a) => a.kind === 'app' && a.peer === peer) || null, inbox = info.apps.find((a) => a.kind === 'inbox') || null;
    const within = (peer, session) => { const mine = of(peer), Ls = mine.filter((a) => a.kind === 'listener'); return (Ls.length === 1 ? Ls[0] : null) || (session && mine.find((a) => a.session === session)) || (mine.length === 1 ? mine[0] : null); };
    if (mem.peer === '__inbox') return inbox;
    if (mem.peer) {
      if (of(mem.peer).length) return within(mem.peer, mem.session);
      if (!A.length && app(mem.peer)) return app(mem.peer);     // nothing is running anywhere: that app's inbox, as chosen
    }
    const Ls = A.filter((a) => a.kind === 'listener'), own = info.project && info.project.peer;
    if (Ls.length === 1) return Ls[0];                           // the one agent that is waiting on this project
    if (Ls.length > 1) return own ? within(own, null) : null;
    if (own && of(own).length) return within(own, null);         // the app that directs this film
    if (A.length === 1) return A[0];
    if (!A.length) return (own && app(own)) || (info.apps.length > 1 ? null : inbox);
    return null;
  }
  const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : `${Math.round(m / 60)} 小时前`; };
  function stateOf(a) {
    const info = M.info;
    if (!a) return info.agents.length > 1 ? `检测到 ${info.agents.length} 个 Agent，选一个。选过一次，以后就不用再选。` : '没有检测到正在运行的 Agent，选一个去处。选过一次，以后就不用再选。';
    if (a.kind === 'listener') return `${a.label} 正在等这个工程的批注：发出后它马上收到，开始处理。`;
    if (a.kind === 'session') return a.peer === 'claude'
      ? '只发给这一个会话。它不会被马上叫醒：你下次在那个会话里说话时它会看到，也可以直接对它说「看批注」。'
      : '只发给这一个对话。它下一次运行时会看到：正在干活的话很快，否则等你对它说话。';
    if (a.kind === 'inbox') {
      const s = (info.seen || [])[0];
      return `现在没有 Agent 在等这个工程的批注。批注会放进工程信箱：回到你的 Agent 那里说一句「看批注」，它就会来取；也会复制到剪贴板，可以直接粘贴给它。${s ? `（${s.app} ${ago(s.at)}来取过。）` : ''}`;
    }
    return `没有检测到正在运行的 ${a.label}：批注会放进它的信箱，它下次有${unit(a)}开口时收到。`;
  }
  function renderTo() {
    const info = M.info, all = targets(info), cur = all.find((a) => a.key === M.key) || null;
    const box = M.changing || !cur;                               // the select box: only when there is something to choose
    $('dlg-to').hidden = box;
    $('dlg-to-name').textContent = cur ? nameOf(cur) : '';
    $('dlg-change').hidden = all.length < 2;
    const sel = $('dlg-select'); sel.hidden = !box;
    if (box) sel.innerHTML = (cur ? '' : '<option value="" selected disabled>选一个…</option>') + all.map((a) => `<option value="${esc(a.key)}"${cur && a.key === cur.key ? ' selected' : ''}>${esc(nameOf(a))}</option>`).join('');
    $('dlg-state').textContent = stateOf(cur);
    $('dlg-ok').textContent = '确认发送';
    $('dlg-ok').disabled = !cur;
  }
  $('dlg-select').addEventListener('change', (e) => { if (M.busy || !e.target.value) return; M.key = e.target.value; M.picked = true; renderTo(); });
  $('dlg-change').onclick = () => { if (M.busy) return; M.changing = true; renderTo(); $('dlg-select').focus(); };
  async function openSend() {
    if (!S.notes.length || M.open) return;
    pause();
    Object.assign(M, { open: true, info: null, key: null, picked: false, changing: false, busy: false, done: false });
    $('modal').hidden = false; behind.forEach((id) => { $(id).inert = true; });
    $('dlg-body').hidden = false; $('dlg-result').hidden = true; $('dlg-result').className = '';
    $('dlg-ok').hidden = false; $('dlg-ok').disabled = true; $('dlg-ok').textContent = '确认发送'; $('dlg-cancel').textContent = '取消';
    const list = fixList(), m = sentMark();
    $('dlg-list').textContent = list; $('dlg-count').textContent = `· ${S.notes.length} 条`;
    $('dlg-title').textContent = `把 ${S.notes.length} 条批注发给 Agent`;
    $('dlg-cards').innerHTML = S.notes.map((n, i) => `<div class="dc">${thumbHTML(n)}<div><div class="meta"><span class="n">${i + 1}</span><span class="w">${fmtT(n.f / S.fps)} · 第 ${n.f} 帧 · ${esc(shotName(n.f) || '—')} · ${kindOf(n)}</span></div><p>${n.text ? esc(n.text) : '<span class="dim">（没写字）</span>'}</p></div></div>`).join('');
    $('dlg-to').hidden = true; $('dlg-select').hidden = true; $('dlg-state').textContent = '正在看有哪些 Agent 在…'; $('dlg-file').textContent = '';
    $('dlg-warn').hidden = !(m && m.list === list);
    if (m && m.list === list) $('dlg-warn').textContent = `这份批注 ${fmtDate(m.at)} 已经发给过 ${m.label}，内容没有变。确认的话会再发一次。`;
    $('dlg-cancel').focus();                      // never the confirm button: a stray Enter must not send
    const INBOX = { key: 'inbox', peer: '', kind: 'inbox', route: 'mailbox', label: '工程信箱' };
    let info;
    try { info = await api('/api/agents?id=' + encodeURIComponent(S.proj.id)); TOKEN = (await api('/api/info')).token || ''; }      // every time: a server restarted under this tab has a new one
    catch { info = { agents: [], apps: [INBOX], seen: [], project: null, dir: 'work/review' }; }
    if (!M.open) return;
    info.agents = info.agents || []; info.apps = info.apps && info.apps.length ? info.apps : [INBOX]; info.seen = info.seen || [];
    M.info = info;
    const first = choose(info, memory());
    M.key = first ? first.key : null;
    const lacking = M.pics ? new Set(S.notes.map((n) => n.f).filter((f) => st(f) !== 2)).size : 0;
    $('dlg-file').textContent = `同时存一份到工程文件夹的 ${info.dir || 'work/review'} 里。` + (M.pics ? `每条批注附一张带标记的截图${lacking ? `；有 ${lacking} 帧还没渲或已过期，确认后先渲这几帧` : ''}。` : '');
    renderTo();
  }
  async function confirmSend() {
    if (!M.open || M.busy || M.done || !M.info) return;
    const to = targets(M.info).find((a) => a.key === M.key) || null;
    if (!to) return;
    M.busy = true; $('dlg-ok').disabled = true; $('dlg-cancel').disabled = true; $('dlg-ok').textContent = '正在发送…';
    const list = fixList(); let r, pics = null;
    if (M.pics) { try { pics = await notePics((text) => { $('dlg-ok').textContent = text; }); } catch { pics = []; } }
    $('dlg-ok').textContent = '正在发送…';
    try {
      const res = await fetch('/api/send', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio-Token': TOKEN }, body: JSON.stringify(pics ? { id: S.proj.id, agent: to.key, list, pics } : { id: S.proj.id, agent: to.key, list }) });
      r = await res.json(); if (!res.ok) r = { saved: false, sent: false, error: r.error || String(res.status) };
    } catch (e) { r = { saved: false, sent: false, error: e.message }; }
    M.busy = false; M.done = true; M.last = r; $('dlg-cancel').disabled = false;
    const why = r.why === 'no-bridge' ? '这台机器上没有这条通道' : r.why === 'no-python' ? '没有找到 Python，这条通道用不了' : (r.error || '出错');
    let text;
    if (r.sent) {
      if (r.listening) text = `已发送给 ${r.label}。它正在待命，现在就会开始处理。`;
      else if (r.kind === 'session') text = `已发给 ${r.name}。${r.peer === 'claude' ? '你下次在那个会话里说话时它会看到，也可以直接对它说「看批注」。' : '它下一次运行时会看到：正在干活的话很快，否则等你对它说话。'}`;
      else if (r.route === 'mailbox') { await copyText(list); text = '已放进工程信箱。回到你的 Agent 那里说一句「看批注」，它就会来取。批注也复制到了剪贴板，可以直接粘贴给它。'; }
      else text = `已放进 ${r.label} 的信箱。它现在没有在待命：你下次在它那里说话时会看到，也可以直接对它说「看批注」。`;
      try {
        localStorage.setItem(sentKey(), JSON.stringify({ at: Date.now(), label: r.kind === 'inbox' ? '工程信箱' : (r.name || r.label), list }));
        // what the client chose is kept; what was only detected is not, so a change in who is running is seen next time
        if (M.picked) { const old = memory(), peer = to.kind === 'inbox' ? '__inbox' : to.peer; localStorage.setItem(memKey(), JSON.stringify({ peer, session: to.kind === 'session' ? to.session : (old.peer === peer ? old.session : undefined) })); }
      } catch { /* private mode */ }
    } else if (r.saved) {
      await copyText(list);
      text = `没有发出去：${why}。批注没有丢：已经存进工程文件夹，也复制到了剪贴板，可以直接粘贴给 Agent。`;
    } else text = `没有发出去，也没有存下来：${r.error || '出错'}。批注还在这一页，没有丢。`;
    $('dlg-body').hidden = true; $('dlg-ok').hidden = true; $('dlg-cancel').textContent = '好';
    const box = $('dlg-result'); box.hidden = false; box.className = r.sent ? 'ok' : 'bad';
    box.textContent = text + (r.saved ? `\n存档：${r.file}` : '') + (r.saved && r.pics != null ? `\n截图：${r.pics} 张${r.pics < r.count ? `（${r.count - r.pics} 条没有截图：那一帧没能渲出来）` : ''}` : '');
    renderSent(); $('dlg-cancel').focus();
  }
  /** One picture a note for the agent: the note's frame from the frame cache with its mark drawn on it. A frame that
   *  is not rendered, or was rendered before the last edit, is rendered first (those frames alone), so the picture is
   *  the film as it is now; a frame that cannot be had in time goes without a picture, and the filed list says so. */
  async function notePics(say) {
    const id = S.proj.id, notes = S.notes.slice(0, 60);
    const lacking = () => [...new Set(notes.map((n) => n.f))].filter((f) => st(f) !== 2);
    await pollCache();
    let miss = lacking();
    if (miss.length && !(K.render && K.render.running) && !K.busy) {
      say(`正在渲 ${miss.length} 帧截图…`);
      const res = await postJSON('/api/render', { id, frames: miss }).catch(() => ({}));
      if (res.started) {
        const t0 = performance.now();
        for (;;) {
          await new Promise((r) => setTimeout(r, 250)); await pollCache();
          miss = lacking();
          if (!miss.length || !(K.render && K.render.running) || performance.now() - t0 > 60000) break;
          say(`正在渲截图，还差 ${miss.length} 帧…`);
        }
        if (K.render && K.render.running && lacking().length) await postJSON('/api/render', { id, stop: true }).catch(() => {});   // out of time: what is there goes
      }
    }
    const out = [];
    for (let i = 0; i < notes.length; i++) {
      if (st(notes[i].f) !== 2) continue;
      try { out.push({ n: i + 1, f: notes[i].f, jpeg: await notePic(notes[i], i + 1) }); } catch { /* this note goes without a picture */ }
    }
    return out;
  }
  /** the cached frame with the note's mark: the ring he drew, or a ring round the point he clicked (open, so what he
   *  pointed at stays visible), and the note's number beside it; base64 JPEG */
  async function notePic(n, label) {
    const res = await fetch(`/frame/${encodeURIComponent(S.proj.id)}/${n.f}.jpg?v=${K.ver}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('no frame');
    const bmp = await createImageBitmap(await res.blob());
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const x = c.getContext('2d'); x.drawImage(bmp, 0, 0); bmp.close();
    const W = c.width, H = c.height, k = W / 1280, RED = '#ff3b30';
    const ring = (cx0, cy0, rx, ry) => { x.beginPath(); x.ellipse(cx0, cy0, rx, ry, 0, 0, Math.PI * 2); x.lineWidth = 8 * k; x.strokeStyle = 'rgba(0,0,0,.6)'; x.stroke(); x.lineWidth = 4 * k; x.strokeStyle = RED; x.stroke(); };
    let bx, by;                                    // where the number goes: the mark's upper left
    if (n.x2 != null) {
      const rx = Math.max(6 * k, Math.abs(n.x2 - n.x) / 2 * W), ry = Math.max(6 * k, Math.abs(n.y2 - n.y) / 2 * H);
      ring((n.x + n.x2) / 2 * W, (n.y + n.y2) / 2 * H, rx, ry);
      bx = Math.min(n.x, n.x2) * W; by = Math.min(n.y, n.y2) * H;
    } else {
      ring(n.x * W, n.y * H, 26 * k, 26 * k);
      x.beginPath(); x.arc(n.x * W, n.y * H, 3.5 * k, 0, Math.PI * 2); x.fillStyle = RED; x.fill();
      bx = n.x * W - 30 * k; by = n.y * H - 30 * k;
    }
    bx = clamp(bx, 18 * k, W - 18 * k); by = clamp(by, 18 * k, H - 18 * k);
    x.beginPath(); x.arc(bx, by, 15 * k, 0, Math.PI * 2); x.fillStyle = RED; x.fill(); x.lineWidth = 2.5 * k; x.strokeStyle = '#fff'; x.stroke();
    x.fillStyle = '#fff'; x.font = `700 ${Math.round(17 * k)}px system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(label), bx, by + k);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    const u8 = new Uint8Array(await blob.arrayBuffer()); let bin = '';
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  $('b-send').onclick = openSend;
  $('dlg-ok').onclick = confirmSend;
  $('dlg-cancel').onclick = closeSend;
  $('modal').addEventListener('mousedown', (e) => { if (e.target === $('modal')) closeSend(); });

  const SVGNS = 'http://www.w3.org/2000/svg', VW = 1000, VH = 562.5;
  function drawMarks() {
    while (marks.firstChild) marks.removeChild(marks.firstChild);
    const add = (tag, attrs, text) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; marks.appendChild(e); return e; };
    const one = (n, label) => {
      if (n.x2 != null) add('ellipse', { class: 'ring', cx: ((n.x + n.x2) / 2) * VW, cy: ((n.y + n.y2) / 2) * VH, rx: Math.abs(n.x2 - n.x) / 2 * VW, ry: Math.abs(n.y2 - n.y) / 2 * VH });
      const px = (n.x2 != null ? Math.min(n.x, n.x2) : n.x) * VW, py = (n.x2 != null ? Math.min(n.y, n.y2) : n.y) * VH;
      add('circle', { class: 'pin', cx: px, cy: py, r: 12 }); add('text', { x: px, y: py }, label);
    };
    if (!C.playing) S.notes.forEach((n, i) => { if (n.f === S.cur) one(n, String(i + 1)); });
    if (S.pending) one(S.pending, '+');
  }
  const rel = (e) => { const r = marks.getBoundingClientRect(); return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) }; };
  let down = null;
  marks.addEventListener('pointerdown', (e) => {
    if (C.playing) { pause(); return; }             // the first click on a playing picture only pauses it
    R.follow = false;
    closeNoteInput(true);
    marks.setPointerCapture(e.pointerId); down = rel(e); S.pending = { f: S.cur, x: down.x, y: down.y, x2: null, y2: null, text: '' }; drawMarks();
  });
  marks.addEventListener('pointermove', (e) => {
    if (!down) return; const p = rel(e);
    if (Math.hypot((p.x - down.x) * VW, (p.y - down.y) * VH) > 8) { S.pending.x2 = p.x; S.pending.y2 = p.y; } else { S.pending.x2 = S.pending.y2 = null; }
    drawMarks();
  });
  marks.addEventListener('pointerup', () => {
    if (!down) return; down = null;
    const n = S.pending; placeNoteIn(n.x2 == null ? n.x : Math.max(n.x, n.x2), n.x2 == null ? n.y : Math.max(n.y, n.y2));
  });
  /** the box for the note's words, just below and right of the mark, inside the picture */
  function placeNoteIn(bx, by) {
    const r = pic.getBoundingClientRect();
    noteIn.hidden = false; noteIn.value = '';
    noteIn.style.left = clamp(bx * r.width + 14, 4, Math.max(4, r.width - Math.min(340, r.width - 8) - 4)) + 'px';
    noteIn.style.top = clamp(by * r.height + 10, 4, Math.max(4, r.height - 40)) + 'px';
    noteIn.focus(); layer();
  }
  /** 「在这一帧写一条」: a point in the middle of the picture, and the box for the words; the client may drag a ring
   *  instead before typing (a new press replaces the point) */
  function composeHere() {
    if (!S.proj || !S.frames) return;
    pause(); R.follow = false; closeNoteInput(true);
    S.pending = { f: S.cur, x: 0.5, y: 0.5, x2: null, y2: null, text: '' }; drawMarks(); placeNoteIn(0.5, 0.5);
  }
  /** keep = save the pending note (with whatever was typed), else drop it */
  function closeNoteInput(keep) {
    if (!S.pending) { noteIn.hidden = true; return; }
    if (keep) { S.pending.text = noteIn.value.trim(); S.notes.push(S.pending); S.notes.sort((a, b) => a.f - b.f); }
    S.pending = null; noteIn.hidden = true; noteIn.value = '';
    if (keep) saveNotes(); else drawMarks();
    layer();
  }
  noteIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') closeNoteInput(true); else if (e.key === 'Escape') closeNoteInput(false); });

  // ------------------------------------------------------------------ transport
  $('b-play').onclick = toggle;
  $('b-back').onclick = () => { pause(); seek(S.cur - 1); };
  $('b-fwd').onclick = () => { pause(); seek(S.cur + 1); };
  $('b-prevcue').onclick = () => jumpShot(-1);
  $('b-nextcue').onclick = () => jumpShot(1);
  $('b-loop').onclick = () => setLoop(!S.loop);
  $('b-live').onclick = () => setLive(!S.live);
  $('b-render').onclick = renderToggle;
  $('speed').onchange = (e) => { const f = C.playing ? clamp(Math.floor(clock() + 1e-3), 0, S.frames - 1) : 0; C.rate = +e.target.value; if (C.playing) startClock(f); };
  $('vol').oninput = (e) => { au.volume = +e.target.value; e.target.style.setProperty('--v', Math.round(+e.target.value * 100) + '%'); };
  $('b-in').onclick = markIn; $('b-out').onclick = markOut; $('b-xshot').onclick = markShot; $('b-clrio').onclick = () => clearMarks();
  $('b-zout').onclick = () => zoom(1 / 1.25); $('b-zin').onclick = () => zoom(1.25); $('b-zfit').onclick = wholeOrBack;
  $('stale').onclick = () => { if (!$('stale').disabled) renderToggle(); };
  $('b-compose').onclick = composeHere;
  /** 「详情」 slides over the notes; 「?」 lays the keys over everything. Esc closes either. */
  function panel(id, on) { $(id).hidden = !on; if (id === 'details') { $('b-details').classList.toggle('on', on); if (on) side(); } }
  $('b-details').onclick = () => panel('details', $('details').hidden);
  $('dr-close').onclick = () => panel('details', false);
  $('b-keys').onclick = () => panel('keys', $('keys').hidden);
  $('keys-close').onclick = () => panel('keys', false);
  $('keys').addEventListener('mousedown', (e) => { if (e.target === $('keys')) panel('keys', false); });
  $('b-auto').onclick = () => { S.auto = !S.auto; try { localStorage.setItem('t3studio.auto', S.auto ? '1' : '0'); } catch { /* private mode */ } K.autoHold = -1; side(); status(); autoRender(); };
  au.volume = 0.8;
  // a button that keeps the focus would take the next Space or Enter as a click on itself, on top of the shortcut
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b && !b.closest('#modal')) b.blur(); });
  // The keys are an editing program's (Premiere Pro's defaults where the browser leaves them to the page).
  window.addEventListener('keydown', (e) => {
    if (M.open) { if (e.key === 'Escape') closeSend(); return; }   // the send dialog owns the keyboard: no shortcut moves the film behind it
    if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') { if (e.code !== 'Space' || e.target.type === 'text') return; }
    if (!$('keys').hidden) { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); panel('keys', false); } return; }   // the sheet of keys covers the film: nothing moves behind it
    if (e.key === '?') { e.preventDefault(); panel('keys', true); return; }
    if (e.key === 'Escape' && !$('details').hidden) { e.preventDefault(); panel('details', false); return; }
    if (e.target.tagName === 'BUTTON' && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space')) e.target.blur();   // the shortcut, not a second click on a button that kept the focus
    const ctrl = e.ctrlKey || e.metaKey, alt = e.altKey, shift = e.shiftKey, plain = !ctrl && !alt;
    const did = () => e.preventDefault();
    if (e.code === 'KeyL' && ((ctrl && !alt) || (shift && plain))) { did(); if (!e.repeat) setLoop(!S.loop); }      // Ctrl+L as in the editing program; Shift+L where the browser keeps Ctrl+L
    else if (e.code === 'KeyX' && ((ctrl && shift) || (alt && !ctrl))) { did(); clearMarks(); }
    else if (e.code === 'KeyI' && alt && !ctrl) { did(); clearMarks('in'); }
    else if (e.code === 'KeyO' && alt && !ctrl) { did(); clearMarks('out'); }
    else if (!plain) return;                                        // every other combination stays the browser's (copy, reload, find, zoom)
    else if (e.code === 'Space') { did(); toggle(); }
    else if (e.code === 'KeyK') { kHeld = true; pause(); C.sh = 1; }
    else if (e.code === 'KeyL') { if (!e.repeat) shuttle(1); }
    else if (e.code === 'KeyJ') { if (!e.repeat) shuttle(-1); }
    else if (e.code === 'ArrowRight') { did(); pause(); seek(S.cur + (shift ? 5 : 1)); }
    else if (e.code === 'ArrowLeft') { did(); pause(); seek(S.cur - (shift ? 5 : 1)); }
    else if (e.code === 'ArrowUp') { did(); jumpShot(-1); }
    else if (e.code === 'ArrowDown') { did(); jumpShot(1); }
    else if (e.code === 'Enter' || e.code === 'NumpadEnter') { did(); if (!e.repeat) renderToggle(); }
    else if (e.code === 'KeyI') { if (shift) { if (S.in != null) { pause(); seek(S.in); } } else markIn(); }
    else if (e.code === 'KeyO') { if (shift) { if (S.out != null) { pause(); seek(S.out); } } else markOut(); }
    else if (e.code === 'KeyX') markShot();
    else if (e.code === 'Equal' || e.code === 'NumpadAdd') zoom(1.25);
    else if (e.code === 'Minus' || e.code === 'NumpadSubtract') zoom(1 / 1.25);
    else if (e.code === 'Backslash' || e.code === 'KeyF') wholeOrBack();
    else if (e.code === 'KeyG') setLive(!S.live);
    else if (e.code === 'Home') { did(); seek(0); }
    else if (e.code === 'End') { did(); seek(S.frames - 1); }
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'KeyK') kHeld = false; });
  window.addEventListener('blur', () => { kHeld = false; });

  // ------------------------------------------------------------------ timeline
  // Lanes, top to bottom: the ruler (whole seconds; bars and beats along its lower edge; the in and out handles; the
  // notes, numbered; the playhead's frame number), the render band (words in it where there is room), the shots, the
  // words on screen (when the shot table lists them), the sound, and a strip with the whole film: its render state,
  // the stretch in view (drag it) and the playhead. Outside in to out everything is dimmed. Track names sit in the
  // gutter to the left, laid out from the same numbers.
  const LN = {};
  function lanes() {
    const H = S.cssH, big = H > 168, gap = big ? 5 : 4;
    const rh = big ? 30 : 26, bh = big ? 18 : 16, sh = big ? 42 : 32, wh = S.texts.length ? (big ? 14 : 12) : 0, oh = big ? 12 : 10;
    let y = 0; const put = (k, h) => { LN[k] = { y, h }; y += h ? h + gap : 0; };
    put('ruler', rh); put('band', bh); put('shot', sh); put('word', wh);
    LN.wave = { y, h: Math.max(12, H - y - oh - gap - 1) };
    LN.over = { y: H - oh - 1, h: oh };
    for (const el of $('gutter').children) { const l = LN[el.dataset.lane]; el.hidden = !l || !l.h; if (l && l.h) el.style.top = Math.round(l.y + l.h / 2 - 7) + 'px'; }
  }
  const minPpf = () => (S.frames ? S.cssW / S.frames : 1);
  const clampScroll = (s) => clamp(s, 0, Math.max(0, S.frames - S.cssW / S.ppf));
  function fit() { S.ppf = minPpf(); S.scroll = 0; }
  /** zoom round the playhead when it is in view, else round the middle */
  function zoom(k) {
    const px = X(S.cur + 0.5), x = px >= 0 && px <= S.cssW ? px : S.cssW / 2, f = F(x);
    S.ppf = clamp(S.ppf * k, minPpf(), 48); S.scroll = clampScroll(f - x / S.ppf); draw();
  }
  /** the whole film, or back to the zoom it was at */
  let zoomBack = null;
  function wholeOrBack() {
    if (Math.abs(S.ppf - minPpf()) < 1e-9) { if (zoomBack) { S.ppf = clamp(zoomBack.ppf, minPpf(), 48); S.scroll = clampScroll(zoomBack.scroll); } }
    else { zoomBack = { ppf: S.ppf, scroll: S.scroll }; fit(); }
    draw();
  }
  function resize() {
    const r = tl.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    const was = S.cssW, atFit = !was || Math.abs(S.ppf - (S.frames ? was / S.frames : 1)) < 1e-9;
    S.cssW = r.width; S.cssH = r.height;
    tl.width = Math.round(r.width * d); tl.height = Math.round(r.height * d);
    g.setTransform(d, 0, 0, d, 0, 0);
    if (atFit) fit(); else { S.ppf = Math.max(S.ppf, minPpf()); S.scroll = clampScroll(S.scroll); }
    lanes(); draw();
  }
  new ResizeObserver(resize).observe(tl);
  const X = (f) => (f - S.scroll) * S.ppf;
  const F = (x) => x / S.ppf + S.scroll;
  let COL = null;
  const colors = () => COL || (COL = { dim: css('--dim'), faint: css('--faint'), line: css('--line'), accent: css('--accent'), ink: css('--accent-ink'), ivory: css('--ivory'), text2: css('--text2'), sans: css('--sans'),
    band: [css('--none'), css('--stale'), css('--fresh')] });
  const BAND_WORD = ['没渲', '改过，要重渲', '已渲好'];
  const fmtS = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); };

  function draw() {
    const W = S.cssW, H = S.cssH; if (!W || !H) return;
    g.clearRect(0, 0, W, H);
    if (!S.frames || !S.proj) return;
    if (!LN.over || (!!LN.word.h) !== !!S.texts.length) lanes();
    const c = colors(), Ru = LN.ruler, Ba = LN.band, Sh = LN.shot, Wo = LN.word, Wv = LN.wave, Ov = LN.over, bottom = Wv.y + Wv.h;
    const f0 = Math.floor(F(0)), f1 = Math.ceil(F(W)), p = S.proj;
    g.textBaseline = 'middle';
    const hasIO = S.in != null || S.out != null, ia = S.in != null ? S.in : 0, ib = S.out != null ? S.out : S.frames - 1;
    // the ruler: lit between in and out; whole seconds; frames when zoomed in; bars and beats on its lower edge
    if (hasIO) { g.fillStyle = 'rgba(236, 230, 220, .085)'; g.fillRect(X(ia), Ru.y, X(ib + 1) - X(ia), Ru.h); }
    g.fillStyle = 'rgba(255, 246, 232, .075)'; g.fillRect(0, Ru.y + Ru.h - 0.5, W, 1);
    const pps = S.ppf * S.fps, stepS = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((k) => k * pps >= 64) || 600;
    g.font = `10.5px ${c.sans}`;
    for (let sec = Math.max(0, Math.floor(F(0) / S.fps)), last = Math.ceil(F(W) / S.fps); sec <= last; sec++) {
      const x = Math.round(X(sec * S.fps)), major = sec % stepS === 0;
      if (!major && pps < 8) continue;
      g.fillStyle = major ? 'rgba(255, 255, 255, .24)' : 'rgba(255, 255, 255, .1)'; g.fillRect(x, Ru.y + Ru.h - (major ? 7 : 4), 1, major ? 7 : 4);
      if (major) { g.fillStyle = c.dim; g.fillText(fmtS(sec), x + 4, Ru.y + 10); }
    }
    if (S.ppf >= 8) { g.fillStyle = 'rgba(255, 255, 255, .07)'; for (let f = Math.max(0, f0); f <= f1; f++) if (f % S.fps) g.fillRect(Math.round(X(f)), Ru.y + Ru.h - 3, 1, 3); }
    if (p.bpm) {
      const bf = (S.fps * 60) / p.bpm, off = (p.beatOffset || 0) * S.fps;
      const every = bf * S.ppf >= 7 ? 1 : bf * 4 * S.ppf >= 7 ? 4 : bf * 16 * S.ppf >= 7 ? 16 : 0;
      if (every) for (let k = Math.max(0, Math.floor((f0 - off) / bf / every) * every); ; k += every) {
        const x = Math.round(X(off + k * bf)); if (x > W) break; if (x < 0) continue;
        const bar = k % 4 === 0;
        g.fillStyle = bar ? 'rgba(160, 178, 210, .55)' : 'rgba(160, 178, 210, .3)'; g.fillRect(x, Ru.y + Ru.h - (bar ? 6 : 3), 1, bar ? 6 : 3);
        if (bar && every <= 4) { g.fillStyle = 'rgba(160, 178, 210, .05)'; g.fillRect(x, Ba.y, 1, bottom - Ba.y); }
      }
    }
    // the render band: runs of frames in the same state, the state written in a run wide enough
    g.fillStyle = 'rgba(255, 255, 255, .03)'; rr(0, Ba.y, W, Ba.h, 3); g.fill();
    g.save(); rr(0, Ba.y, W, Ba.h, 3); g.clip();
    g.font = `600 10.5px ${c.sans}`;
    for (let a = Math.max(0, f0), f = a + 1, end = Math.min(S.frames, f1 + 1); a < end; f++) {
      if (f < end && st(f) === st(a)) continue;
      const x0 = X(a), x1 = X(f), k = st(a);
      g.fillStyle = c.band[k]; g.fillRect(x0, Ba.y, Math.max(1, x1 - x0), Ba.h);
      if (a > 0) { g.fillStyle = 'rgba(0, 0, 0, .35)'; g.fillRect(Math.round(x0), Ba.y, 1, Ba.h); }
      const word = BAND_WORD[k], vx0 = Math.max(0, x0), vw = Math.min(W, x1) - vx0;
      if (vw > g.measureText(word).width + 16) { g.fillStyle = 'rgba(10, 10, 10, .82)'; g.fillText(word, vx0 + 7, Ba.y + Ba.h / 2 + 0.5); }
      a = f;
    }
    g.restore();
    // the shots: warm greys taking turns, the act's colour as a hairline on top, the current one outlined
    const cur = shotAt(S.cur);
    for (let i = 0; i < S.shots.length; i++) {
      const s = S.shots[i]; if (s.to < f0 || s.from > f1) continue;
      const x0 = X(s.from), x1 = X(s.to + 1), w = Math.max(1, x1 - x0 - 1);
      g.fillStyle = i === cur ? '#3d3934' : i === S.hover ? '#37332f' : i % 2 ? '#302d2a' : '#282624';
      rr(x0 + 0.5, Sh.y, w, Sh.h, 4); g.fill();
      g.save(); rr(x0 + 0.5, Sh.y, w, Sh.h, 4); g.clip();
      g.fillStyle = s.color; g.globalAlpha = 0.85; g.fillRect(x0, Sh.y, w + 1, 2); g.globalAlpha = 1;
      if (w > 22) {
        g.fillStyle = i === cur ? c.ivory : c.text2; g.font = `600 10.5px ${c.sans}`; g.fillText(s.id, x0 + 6, Sh.y + 11);
        if (Sh.h >= 30 && w > 46) { g.fillStyle = c.dim; g.font = `10.5px ${c.sans}`; g.fillText(s.what || fmtLen((s.to - s.from + 1) / S.fps), x0 + 6, Sh.y + Sh.h - 10); }
      }
      g.restore();
      if (i === S.sel || i === cur) { g.strokeStyle = i === S.sel && S.loop ? c.accent : c.ivory; g.globalAlpha = i === S.sel ? 1 : 0.8; g.lineWidth = 1.5; rr(x0 + 1.25, Sh.y + 0.75, w - 1.5, Sh.h - 1.5, 4); g.stroke(); g.globalAlpha = 1; g.lineWidth = 1; }
    }
    // cue accents: small marks above the shots
    g.fillStyle = 'rgba(236, 230, 220, .45)';
    for (const f of S.accents) { const x = X(f); if (x < -6 || x > W + 6) continue; g.beginPath(); g.moveTo(x - 3, Sh.y - 4); g.lineTo(x + 3, Sh.y - 4); g.lineTo(x, Sh.y); g.fill(); }
    // the words on screen
    if (Wo.h) {
      g.font = `9.5px ${c.sans}`;
      for (const t of S.texts) {
        if (t.to < f0 || t.from > f1) continue;
        const x0 = X(t.from), w = Math.max(2, X(t.to + 1) - x0 - 1);
        g.fillStyle = 'rgba(236, 230, 220, .13)'; rr(x0 + 0.5, Wo.y, w, Wo.h, 3); g.fill();
        if (w > 40) { g.save(); g.beginPath(); g.rect(x0 + 3, Wo.y, w - 6, Wo.h); g.clip(); g.fillStyle = 'rgba(236, 230, 220, .7)'; g.fillText(t.str, x0 + 5, Wo.y + Wo.h / 2 + 0.5); g.restore(); }
      }
    }
    // the sound
    const mid = Wv.y + Wv.h / 2;
    g.fillStyle = 'rgba(255, 246, 232, .075)'; g.fillRect(0, Math.round(mid), W, 1);
    if (S.wave && S.wave.n && Wv.h > 8) {
      const n = S.wave.n, pk = S.wave.peaks, total = S.wave.seconds * S.fps;
      g.fillStyle = 'rgba(178, 170, 160, .5)';
      for (let x = 0; x < W; x++) {
        const a = Math.floor((F(x) / total) * n), b = Math.max(a + 1, Math.floor((F(x + 1) / total) * n));
        if (a >= n || b <= 0) continue;
        let m = 0; for (let k = Math.max(0, a); k < Math.min(n, b); k++) if (pk[k] > m) m = pk[k];
        const h = Math.max(0.5, (m / 255) * (Wv.h / 2)); g.fillRect(x, mid - h, 1, h * 2);
      }
    }
    // outside in to out: dimmed; the two lines and the two handles
    S.hIn = S.hOut = null;
    if (hasIO) {
      const xa = X(ia), xb = X(ib + 1);
      g.fillStyle = 'rgba(5, 5, 5, .45)';
      if (xa > 0) g.fillRect(0, Ba.y, xa, bottom - Ba.y);
      if (xb < W) g.fillRect(xb, Ba.y, W - xb, bottom - Ba.y);
      g.fillStyle = 'rgba(236, 230, 220, .5)';
      if (S.in != null) g.fillRect(Math.round(xa), Ru.y, 1, bottom - Ru.y);
      if (S.out != null) g.fillRect(Math.round(xb), Ru.y, 1, bottom - Ru.y);
      g.font = `700 10px ${c.sans}`; g.textAlign = 'center';
      const tab = (x, label, left) => { const w = 17, h = Ru.h - 8, tx = left ? x : x - w; g.fillStyle = c.ivory; g.beginPath(); g.roundRect(tx, Ru.y + 4, w, h, left ? [2, 6, 6, 2] : [6, 2, 2, 6]); g.fill(); g.fillStyle = '#0c0b0a'; g.fillText(label, tx + w / 2, Ru.y + 4 + h / 2 + 0.5); return { x: tx, w }; };
      if (S.in != null && xa > -20 && xa < W + 20) S.hIn = tab(xa, '入', true);
      if (S.out != null && xb > -20 && xb < W + 20) S.hOut = tab(xb, '出', false);
      g.textAlign = 'left';
    }
    // the notes, numbered, along the ruler's lower edge
    S.noteHits = [];
    g.font = `700 9px ${c.sans}`; g.textAlign = 'center';
    S.notes.forEach((n, i) => {
      const x = X(n.f + 0.5); if (x < -8 || x > W + 8) return;
      const y = Ru.y + Ru.h - 7;
      g.beginPath(); g.arc(x, y, 6.5, 0, Math.PI * 2); g.fillStyle = '#0f0e0d'; g.fill();
      g.beginPath(); g.arc(x, y, 5.5, 0, Math.PI * 2); g.fillStyle = c.accent; g.fill();
      g.fillStyle = c.ink; g.fillText(String(i + 1), x, y + 0.5);
      S.noteHits.push({ x, i });
    });
    g.textAlign = 'left';
    // the playhead: a line through the lanes, its frame number on the ruler
    const px = Math.round(X(S.cur + 0.5)) + 0.5;
    if (px >= -1 && px <= W + 1) {
      g.strokeStyle = c.accent; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px, Ru.y); g.lineTo(px, bottom); g.stroke(); g.lineWidth = 1;
      g.font = `700 10.5px ${c.sans}`;
      const lab = String(S.cur), lw = g.measureText(lab).width + 12, lx = clamp(px - lw / 2, 0, W - lw), ly = Ru.y + 2;
      g.fillStyle = c.accent; rr(lx, ly, lw, 15, 4); g.fill();
      g.beginPath(); g.moveTo(px - 4, ly + 15); g.lineTo(px + 4, ly + 15); g.lineTo(px, ly + 19); g.fill();
      g.fillStyle = c.ink; g.fillText(lab, lx + 6, ly + 8);
    }
    // the whole film: its render state, the stretch in view, the playhead
    g.fillStyle = 'rgba(255, 255, 255, .035)'; rr(0, Ov.y, W, Ov.h, Ov.h / 2); g.fill();
    const ox = (f) => 6 + (f / S.frames) * (W - 12), my = Math.round(Ov.y + Ov.h / 2) - 1;
    for (let a = 0, f = 1, step = Math.max(1, Math.floor(S.frames / (W - 12))); a < S.frames; f += step) {
      if (f < S.frames && st(f) === st(a)) continue;
      const b = Math.min(f, S.frames); g.fillStyle = c.band[st(a)]; g.globalAlpha = 0.75; g.fillRect(ox(a), my, Math.max(1, ox(b) - ox(a)), 2); g.globalAlpha = 1;
      a = b;
    }
    const vx = (S.scroll / S.frames) * W, vw = Math.max(10, (W / S.ppf / S.frames) * W);
    if (vw < W - 2) { g.fillStyle = 'rgba(236, 230, 220, .06)'; g.strokeStyle = 'rgba(236, 230, 220, .32)'; rr(clamp(vx, 0, W - vw) + 0.5, Ov.y + 0.5, vw - 1, Ov.h - 1, Ov.h / 2); g.fill(); g.stroke(); }
    for (const n of S.notes) { g.fillStyle = c.accent; g.fillRect(Math.round(ox(n.f)), Ov.y + 2, 1, Ov.h - 4); }
    g.fillStyle = c.accent; g.fillRect(Math.round(ox(S.cur + 0.5)) - 1, Ov.y - 1, 2, Ov.h + 2);
  }

  const local = (e) => { const r = tl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onHandle = (x, y) => { if (!LN.ruler || y > LN.ruler.y + LN.ruler.h + 2) return null; const near = (h) => h && x >= h.x - 4 && x <= h.x + h.w + 4; return near(S.hIn) ? 'in' : near(S.hOut) ? 'out' : null; };
  const onOver = (y) => !!LN.over && y >= LN.over.y - 3;
  const onNote = (x, y) => { if (!LN.ruler || y < LN.ruler.y + LN.ruler.h - 15 || y > LN.ruler.y + LN.ruler.h + 1) return -1; for (const h of S.noteHits) if (Math.abs(x - h.x) <= 7) return h.i; return -1; };
  const overFrame = (x) => ((x - 6) / Math.max(1, S.cssW - 12)) * S.frames;
  tl.addEventListener('pointerdown', (e) => {
    if (!S.frames) return;
    const { x, y } = local(e); tl.setPointerCapture(e.pointerId);
    if (onOver(y)) {                                     // the whole-film strip: drag the stretch in view; a press outside it centres it there
      const span = S.cssW / S.ppf, fr = overFrame(x);
      if (fr < S.scroll || fr > S.scroll + span) S.scroll = clampScroll(fr - span / 2);
      S.ovDrag = { x0: x, s0: S.scroll }; draw(); return;
    }
    const io = onHandle(x, y); if (io) { S.dragIO = io; pause(); return; }
    const ni = onNote(x, y); if (ni >= 0) { pause(); seek(S.notes[ni].f); return; }
    S.drag = true; pause(); const f = clamp(Math.floor(F(x)), 0, S.frames - 1); if (S.loop && S.in == null && S.out == null) { S.sel = shotAt(f); shotInfo(); status(); } seek(f);
  });
  tl.addEventListener('pointermove', (e) => {
    if (!S.frames) return;
    const { x, y } = local(e), f = clamp(Math.floor(F(x)), 0, Math.max(0, S.frames - 1));
    if (S.ovDrag) { S.scroll = clampScroll(S.ovDrag.s0 + ((x - S.ovDrag.x0) / Math.max(1, S.cssW - 12)) * S.frames); draw(); return; }
    if (S.dragIO) {
      const g0 = clamp(Math.round(F(x)), 0, S.frames);
      if (S.dragIO === 'in') S.in = clamp(g0, 0, S.out != null ? S.out : S.frames - 1);
      else S.out = clamp(g0 - 1, S.in != null ? S.in : 0, S.frames - 1);
      ioText(); status(); draw(); return;
    }
    if (S.drag) seek(f);
    tl.className = onHandle(x, y) ? 'grab' : onOver(y) ? 'pan' : '';
    const h = LN.shot && y >= LN.shot.y && y <= LN.shot.y + LN.shot.h ? shotAt(f) : -1;
    if (h !== S.hover) { S.hover = h; draw(); }
    const tip = $('tip');
    if (onOver(y)) { tip.hidden = true; return; }
    const ni = onNote(x, y), i = shotAt(f), s = st(f); tip.hidden = false;
    tip.textContent = ni >= 0 ? `批注 ${ni + 1} · ${S.notes[ni].text || '（没写字）'}` : onHandle(x, y) ? '拖动可以改入点出点'
      : `第 ${f} 帧 · ${fmtT(f / S.fps)}${i >= 0 ? ' · ' + S.shots[i].id + (S.shots[i].what ? ' · ' + S.shots[i].what : '') : ''} · ${BAND_WORD[s]}`;
    tip.style.left = clamp(x + 12, 0, S.cssW - tip.offsetWidth - 4) + 'px';
  });
  const endDrag = () => {
    if (S.dragIO) { S.dragIO = null; marked(); return; }
    if (S.ovDrag) { S.ovDrag = null; return; }
    if (!S.drag) return; S.drag = false; present();
  };
  tl.addEventListener('pointerup', endDrag); tl.addEventListener('pointercancel', endDrag);
  tl.addEventListener('pointerleave', () => { $('tip').hidden = true; tl.className = ''; if (S.hover !== -1) { S.hover = -1; draw(); } });
  tl.addEventListener('dblclick', (e) => { const { x, y } = local(e); if (onOver(y) || onHandle(x, y)) return; const i = shotAt(clamp(Math.floor(F(x)), 0, S.frames - 1)); if (i >= 0) { S.in = S.out = null; ioText(); S.sel = i; setLoop(true); seek(S.shots[i].from); } });
  tl.addEventListener('wheel', (e) => {
    e.preventDefault();
    const { x } = local(e);
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) S.scroll = clampScroll(S.scroll + (e.deltaX || e.deltaY) / S.ppf);
    else { const f = F(x); S.ppf = clamp(S.ppf * (e.deltaY < 0 ? 1.2 : 1 / 1.2), minPpf(), 48); S.scroll = clampScroll(f - x / S.ppf); }
    draw();
  }, { passive: false });

  // ------------------------------------------------------------------ test aids
  const blockMeans = (c) => { const d = c.getImageData(0, 0, 320, 180).data, out = new Array(144).fill(0); for (let y = 0; y < 180; y++) for (let x = 0; x < 320; x++) { const i = (y * 320 + x) * 4; out[Math.floor(y / 20) * 16 + Math.floor(x / 20)] += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; } return out.map((s) => +(s / 400).toFixed(2)); };
  const probe = document.createElement('canvas'); probe.width = 320; probe.height = 180;
  let askId = 0;
  window.__studioTest = {
    /** pause, go to frame f and resolve once that frame is on screen: { cur, shown: the frame on screen or null on timeout, src: 'cache' | 'live' } */
    seekAndWait: (f, ms = 8000) => new Promise((res) => {
      pause(); seek(f);
      const t0 = performance.now();
      const chk = () => { if (V.f === S.cur && S.cur === clamp(Math.round(f), 0, Math.max(0, S.frames - 1))) return res({ cur: S.cur, shown: V.f, src: V.src }); if (performance.now() - t0 > ms) return res({ cur: S.cur, shown: null, src: V.src }); setTimeout(chk, 15); };
      chk();
    }),
    /** 16x9 mean luma (0-255) of the cached frame on the canvas: block means of a 320x180 copy */
    grid: () => { const c = probe.getContext('2d', { willReadFrequently: true }); c.drawImage(cv, 0, 0, 320, 180); return blockMeans(c); },
    play, pause, playing: () => C.playing, onScreen: () => ({ f: V.f, src: V.src }), painted: () => V.canvas, shuttle: () => C.sh,
    /** paused, and the frame on screen is all this frame is going to get (the page's own drawing included, where it is wanted) */
    settled: () => !C.playing && V.f === S.cur && (V.src === 'live' || !(S.live || st(S.cur) !== 2) || L.state === 'error'),
    /** play as if nothing were rendered, to measure what the page alone can do */
    blind: (on) => { K.blind = !!on; V.f = -1; draw(); if (!C.playing) present(); },
    /** record every frame put on screen while playing: record(true) starts, record(false) returns the list */
    record: (on) => { if (on) { meter.log = []; return null; } const l = meter.log; meter.log = null; return l; },
    cache: () => ({ n: K.n, ver: K.ver, none: K.none, stale: K.stale, fresh: K.fresh, render: K.render, unpack: K.unpack, where: K.where, state: Array.from(K.st.slice(0, 4000)).join('') }),
    render: renderToggle, poll: pollCache, following: () => R.follow,
    fixList, setLive, liveState: () => L.state,
    /** the time the film's own page is at (seconds on the engine's clock), asked over the bridge */
    liveTime: () => new Promise((res) => { const id = ++askId; asked.set(id, (m) => res(m.time)); post({ t3: 'time', id }); setTimeout(() => { if (asked.delete(id)) res(null); }, 3000); }),
    sendPics: (on) => { M.pics = !!on; },
    liveNow: () => ({ at: L.at, atLite: L.atLite, lite: L.lite, state: L.state }),
    liveMode: () => new Promise((res) => { const id = ++askId; asked.set(id, (m) => res({ mode: m.mode, lite: L.lite, atLite: L.atLite, at: L.at })); post({ t3: 'time', id }); setTimeout(() => { if (asked.delete(id)) res(null); }, 3000); }),
    addNote: (n) => { S.notes.push(n); S.notes.sort((a, b) => a.f - b.f); saveNotes(); },
    /** 「改了就自动重渲」 on or off for this visit (the client's own choice in localStorage is left alone) */
    /** milliseconds one drawing of the timeline takes (n drawings, averaged) */
    drawCost: (n = 50) => { const t0 = performance.now(); for (let i = 0; i < n; i++) draw(); return +((performance.now() - t0) / n).toFixed(3); },
    setAuto: (on) => { S.auto = !!on; K.autoHold = -1; side(); status(); autoRender(); }, autoRendering: () => R.auto,
    clearNotes: () => { S.notes = []; saveNotes(); },
    /** the send dialog as it stands: for the send test */
    sendState: () => ({ open: M.open, busy: M.busy, done: M.done, key: M.key, picked: M.picked, info: M.info, last: M.last, okDisabled: $('dlg-ok').disabled, okText: $('dlg-ok').textContent,
      toName: $('dlg-to').hidden ? null : $('dlg-to-name').textContent, changeShown: !$('dlg-to').hidden && !$('dlg-change').hidden, selectShown: !$('dlg-select').hidden,
      options: $('dlg-select').hidden ? [] : [...$('dlg-select').options].filter((o) => o.value).map((o) => ({ key: o.value, text: o.textContent })),
      state: $('dlg-state').textContent, list: $('dlg-list').textContent, result: $('dlg-result').hidden ? null : $('dlg-result').textContent, focus: document.activeElement && document.activeElement.id, sent: $('sent').textContent, memory: memory() }),
    /** choose in the select box as the client would */
    refreshWaiting: async () => { await refreshWaiting(); return $('agent-state').textContent; },
    pick: (key) => { const sel = $('dlg-select'); sel.value = key; sel.dispatchEvent(new Event('change', { bubbles: true })); },
    forget: () => { try { localStorage.removeItem(memKey()); } catch { /* private mode */ } },
  };

  ioText(); renderNotes(); status();
  // ------------------------------------------------------------------ boot
  // the film's page goes under this server's other local name (see the header)
  L.origin = `${location.protocol}//${location.hostname === 'localhost' ? '127.0.0.1' : 'localhost'}:${location.port}`;
  (async () => {
    const list = await api('/api/projects'), sel = $('proj');
    sel.innerHTML = list.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    const wanted = new URLSearchParams(location.search).get('p');
    const id = list.find((p) => p.id === wanted) ? wanted : list[0] && list[0].id;
    if (!id) {
      const info = await api('/api/info').catch(() => ({}));
      pic.hidden = true; $('novideo').hidden = false;
      $('novideo').textContent = info.mode === 'folder'
        ? `「${info.name}」里还没有可以打开的页面：web 文件夹里还没有片子的网页。等页面建好，再点一次这个入口就能看到。`
        : '名单里还没有片子。';
      return;
    }
    sel.value = id; sel.onchange = () => { history.replaceState(null, '', '?p=' + encodeURIComponent(sel.value)); load(sel.value); };
    await load(id); layer();
  })().catch((e) => { $('pv-info').textContent = '出错：' + e.message; });
})();
