/* اختر الصورة الصحيحة — an offline picture quiz for young children.
 * The parent writes the questions (behind a simple parental check), the child taps the right picture.
 * Everything is stored on the device in IndexedDB; nothing is sent anywhere. */
'use strict';

/* ================= storage ================= */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('kids-quiz', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('blobs'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = (store, mode, fn) => open().then((db) => new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req && req.result);
    t.onerror = t.onabort = () => rej(t.error);
  }));
  return {
    get: (s, k) => tx(s, 'readonly', (st) => st.get(k)),
    put: (s, k, v) => tx(s, 'readwrite', (st) => st.put(v, k)),
    del: (s, k) => tx(s, 'readwrite', (st) => st.delete(k)),
    keys: (s) => tx(s, 'readonly', (st) => st.getAllKeys()),
  };
})();

/* ================= helpers ================= */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const toArabicDigits = (n) => String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
/** Picture id of an emoji in the built-in library. */
/** Library id of an emoji; drawn pictures (shapes sh-…, color spots c-…) are already ids. */
const E = (emoji) => /^(sh|c)-/.test(emoji) ? emoji : 'e' + [...emoji].map((c) => c.codePointAt(0).toString(16)).filter((c) => c !== 'fe0f').join('-');

function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ================= state ================= */
const DEFAULT_SETTINGS = {
  childName: '', shuffleOptions: true, shuffleQuestions: false, sounds: true, autoSpeak: true, showLabels: true,
  authorName: '', gameLevel: 3, showGames: true,
};
let S = { lessons: [], settings: { ...DEFAULT_SETTINGS }, stats: {}, lessonStats: {} };

let saveTimer;
function save(now) {
  clearTimeout(saveTimer);
  const run = () => DB.put('kv', 'state', JSON.parse(JSON.stringify(S))).catch((e) => toast('تعذّر الحفظ: ' + e.message));
  if (now) return run();
  saveTimer = setTimeout(run, 300);
}

/** Ready-made lessons from content.js; `keys` limits them to the ones not yet added on this device. */
function sampleLessons(keys) {
  return window.SAMPLE_LESSONS.filter((l) => !keys || keys.includes(l.key)).map((l) => ({
    id: uid(), key: l.key, title: l.title, cover: { lib: E(l.cover) }, hideLabels: !!l.hideLabels, keepOrder: !!l.keepOrder,
    questions: l.qs.map(([text, opts, right, show]) => {
      const options = opts.map(([emoji, label]) => ({ id: uid(), label, pic: { lib: E(emoji) } }));
      const q = { id: uid(), text, audio: null, options, correct: right.map((i) => options[i].id) };
      if (show) { const [e, n] = Array.isArray(show) ? show : [show, 1]; q.pic = { lib: E(e) }; q.picCount = n; }
      return q;
    }),
  }));
}
/** Add ready-made lessons that this device has not received yet (a lesson the parent deleted stays deleted). */
function addNewSamples() {
  const seeded = S.seeded || (S.seeded = []);
  const fresh = window.SAMPLE_LESSONS.map((l) => l.key).filter((k) => !seeded.includes(k));
  if (!fresh.length) return 0;
  S.lessons.push(...sampleLessons(fresh));
  seeded.push(...fresh);
  return fresh.length;
}

/** A question the child can play: text, 2+ options with pictures, at least one correct. */
function problems(q) {
  const p = [];
  if (!q.text.trim()) p.push('بدون نص');
  const withPic = q.options.filter((o) => o.pic);
  if (withPic.length < 2) p.push('يحتاج صورتين على الأقل');
  if (!q.correct.some((id) => q.options.find((o) => o.id === id && o.pic))) p.push('اختر الإجابة الصحيحة');
  return p;
}
const playable = (lesson) => lesson.questions.filter((q) => !problems(q).length);

/* ================= pictures ================= */
const urlCache = new Map();
async function blobURL(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  const b = await DB.get('blobs', id);
  const u = b ? URL.createObjectURL(b) : '';
  urlCache.set(id, u);
  return u;
}
/** HTML for a picture; uploaded photos are filled in by hydrate(). */
function picHTML(pic, alt = '') {
  if (!pic) return '<div class="pic-empty">🖼️</div>';
  if (pic.lib) {
    const p = window.PICTURES[pic.lib];
    return p ? `<div class="pic" role="img" aria-label="${esc(alt || p.n)}">${p.s}</div>` : '<div class="pic-empty">?</div>';
  }
  return `<img class="pic" data-blob="${esc(pic.img)}" alt="${esc(alt)}" draggable="false">`;
}
async function hydrate(root = document) {
  await Promise.all($$('img[data-blob]', root).map(async (img) => { if (!img.src) img.src = await blobURL(img.dataset.blob); }));
}
function highlight(text) {
  // *كلمات* between stars are shown in color, like the paper cards.
  return esc(text).replace(/\*([^*]+)\*/g, '<mark>$1</mark>');
}
const plain = (text) => text.replace(/\*/g, '');
/** The optional picture inside a question (repeated picCount times, for counting questions). */
const qPicHTML = (q) => (q.pic ? `<div class="qshow ${(q.picCount || 1) > 1 ? '' : 'big'}">${Array.from({ length: q.picCount || 1 }, () => `<div class="pic-wrap">${picHTML(q.pic)}</div>`).join('')}</div>` : '');

/** Shrink a photo to at most 600px so hundreds fit on the device. */
async function compressImage(file) {
  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('صورة غير مدعومة'));
    i.src = URL.createObjectURL(file);
  });
  const max = 600, scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
}

/* ================= sound & speech ================= */
let audioCtx;
function tone(freqs, { dur = 0.13, type = 'sine', gap = 0.09, vol = 0.18 } = {}) {
  if (!S.settings.sounds) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime;
    freqs.forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type; o.frequency.value = f;
      const s = t0 + i * gap;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(vol, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + dur + 0.15);
      o.connect(g).connect(audioCtx.destination);
      o.start(s); o.stop(s + dur + 0.2);
    });
  } catch (e) { /* sound is optional */ }
}
const sfx = {
  right: () => tone([523, 659, 784, 1047], { type: 'triangle' }),
  wrong: () => tone([220, 180], { type: 'sawtooth', vol: 0.07, gap: 0.14, dur: 0.16 }),
  tap: () => tone([660], { dur: 0.04, vol: 0.08 }),
  win: () => tone([523, 659, 784, 659, 784, 1047, 1319], { type: 'triangle', gap: 0.12, dur: 0.18 }),
};

let arabicVoice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const vs = speechSynthesis.getVoices().filter((v) => /^ar/i.test(v.lang));
  arabicVoice = vs.find((v) => v.localService) || vs[0] || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

let currentAudio;
function stopSpeaking() {
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
/** Play the parent's recording if there is one, else read the text with the device's Arabic voice. */
async function speak(text, audioId, btn) {
  stopSpeaking();
  if (btn) btn.classList.add('playing');
  const done = () => btn && btn.classList.remove('playing');
  if (audioId) {
    const u = await blobURL(audioId);
    if (u) {
      currentAudio = new Audio(u);
      currentAudio.onended = currentAudio.onerror = done;
      currentAudio.play().catch(done);
      return;
    }
  }
  if (!arabicVoice || !text) return done();
  const u = new SpeechSynthesisUtterance(plain(text));
  u.voice = arabicVoice; u.lang = arabicVoice.lang; u.rate = 0.9; u.pitch = 1.1;
  u.onend = u.onerror = done;
  speechSynthesis.speak(u);
}
const canSpeak = (q) => !!(q.audio || arabicVoice);

/* ================= confetti ================= */
function confetti(n = 110) {
  const c = $('#confetti'), g = c.getContext('2d');
  const W = (c.width = innerWidth * devicePixelRatio), H = (c.height = innerHeight * devicePixelRatio);
  const colors = ['#ff6b9a', '#ffd23f', '#3ec97a', '#4fb3ff', '#a77bff', '#ff9f43'];
  const ps = Array.from({ length: n }, () => ({
    x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.45, vx: (Math.random() - 0.5) * 26 * devicePixelRatio,
    vy: (-Math.random() * 22 - 8) * devicePixelRatio, r: (5 + Math.random() * 6) * devicePixelRatio, c: colors[n % 6 + Math.floor(Math.random() * 6)] || colors[0],
    a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4,
  }));
  ps.forEach((p, i) => { p.c = colors[i % colors.length]; });
  const t0 = performance.now();
  cancelAnimationFrame(confetti.raf);
  (function frame(t) {
    g.clearRect(0, 0, W, H);
    ps.forEach((p) => {
      p.vy += 0.9 * devicePixelRatio; p.x += p.vx; p.y += p.vy; p.vx *= 0.985; p.a += p.va;
      g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.fillStyle = p.c; g.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); g.restore();
    });
    if (t - t0 < 2200) confetti.raf = requestAnimationFrame(frame); else g.clearRect(0, 0, W, H);
  })(t0);
}

/* ================= modal ================= */
function modal(html, { cls = '', onClose } = {}) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  back.addEventListener('click', (e) => { if (e.target === back || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  $('#modal-root').appendChild(back);
  hydrate(back);
  return { el: back.firstElementChild, close };
}
function confirmBox(text, okText = 'نعم', danger = true) {
  return new Promise((res) => {
    const m = modal(`<header><h3>${esc(text)}</h3></header>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-close>إلغاء</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okText)}</button></div>`,
    { cls: 'small', onClose: () => res(false) });
    $('[data-ok]', m.el).onclick = () => { res(true); m.close(); };
  });
}

/* ================= parental gate ================= */
let parentUnlocked = false;
function parentGate() {
  return new Promise((res) => {
    const a = 3 + Math.floor(Math.random() * 7), b = 3 + Math.floor(Math.random() * 7), ans = a * b;
    const choices = shuffle([ans, ans + a, ans - b > 0 ? ans - b : ans + 2 * b]);
    const m = modal(`<header><h3>🔒 لولي الأمر فقط</h3><button class="icon-btn small" data-close aria-label="إغلاق">✕</button></header>
      <p class="muted" style="margin:0;text-align:center">اختر ناتج العملية</p>
      <div class="gate-q">${a} × ${b} = ?</div>
      <div class="gate-answers">${choices.map((c) => `<button data-v="${c}">${c}</button>`).join('')}</div>`,
    { cls: 'small', onClose: () => res(parentUnlocked) });
    $$('[data-v]', m.el).forEach((btn) => btn.onclick = () => {
      if (+btn.dataset.v === ans) { parentUnlocked = true; m.close(); } else { sfx.wrong(); m.close(); }
    });
  });
}

/* ================= router ================= */
const routes = [];
const route = (re, fn) => routes.push([re, fn]);
const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };
async function render() {
  stopSpeaking();
  const h = location.hash || '#/';
  if (h.startsWith('#/parent') && !parentUnlocked) {
    const ok = await parentGate();
    if (!ok) { location.replace('#/'); return; }
  }
  for (const [re, fn] of routes) {
    const m = h.match(re);
    if (m) { window.scrollTo(0, 0); await fn(...m.slice(1).map((x) => (x === undefined ? x : decodeURIComponent(x)))); hydrate($('#app')); return; }
  }
  location.replace('#/');
}
addEventListener('hashchange', render);
const app = () => $('#app');
const lessonById = (id) => S.lessons.find((l) => l.id === id);
const CLOUD = () => picHTML({ lib: E('☁️') });
const totalStars = () => Object.values(S.lessonStats).reduce((n, s) => n + (s.best || 0), 0);
const starsHTML = (n, of = 3) => `<div class="stars">${Array.from({ length: of }, (_, i) => `<span class="${i < n ? '' : 'off'}">⭐</span>`).join('')}</div>`;

/* ================= child: home ================= */
route(/^#\/$/, () => {
  const name = S.settings.childName.trim();
  const lessons = S.lessons.filter((l) => playable(l).length);
  const games = S.settings.showGames ? GAMES : [];
  app().innerHTML = `
    <div class="topbar"><span class="star-count" title="مجموع النجوم">⭐ ${toArabicDigits(totalStars())}</span><span class="spacer"></span></div>
    <div class="home-hero">
      <div class="cloud pic-wrap">${CLOUD()}</div>
      <h1>${name ? 'أهلاً ' + esc(name) + '!' : 'هيا نلعب!'}</h1>
      <p>اختر لعبة</p>
    </div>
    ${games.length ? `<h2 class="section-title">🎮 ألعاب</h2><div class="lesson-grid games">${games.map((g) => {
      const st = S.lessonStats['g-' + g.id] || {};
      return `<button class="lesson-card game-card" data-game="${g.id}">
        <div class="pic-wrap ${g.iconCls || ''}">${picHTML({ lib: E(g.icon) }, g.title)}</div>
        <div class="title">${esc(g.title)}</div>
        ${g.learn ? '<div class="meta">تعلّم الكلمات</div>' : starsHTML(st.best || 0)}
      </button>`;
    }).join('')}</div>` : ''}
    ${lessons.length ? `<h2 class="section-title">📚 دروس</h2><div class="lesson-grid">${lessons.map((l) => {
      const st = S.lessonStats[l.id] || {};
      return `<button class="lesson-card" data-id="${l.id}">
        <div class="pic-wrap">${picHTML(l.cover || (l.questions[0] && l.questions[0].options[0].pic), l.title)}</div>
        <div class="title">${esc(l.title)}</div>
        ${starsHTML(st.best || 0)}
        <div class="meta">${toArabicDigits(playable(l).length)} سؤال</div>
      </button>`;
    }).join('')}</div>` : games.length ? '' : `<div class="empty-state"><div class="pic-wrap">${picHTML({ lib: E('🧸') })}</div>لا توجد ألعاب بعد.<br>اطلب من بابا أو ماما إضافة أسئلة 💕</div>`}
    <button class="icon-btn parent-entry" data-parent aria-label="ولي الأمر" title="ولي الأمر">⚙️</button>`;
  $$('[data-id]').forEach((b) => b.onclick = () => { sfx.tap(); go('#/play/' + b.dataset.id); });
  $$('[data-game]').forEach((b) => b.onclick = () => { sfx.tap(); go('#/game/' + b.dataset.game); });
  $('[data-parent]').onclick = () => go('#/parent');
});

/* ================= child: play ================= */
let game = null;
route(/^#\/play\/([^/]+)$/, (id) => {
  const lesson = lessonById(id);
  if (!lesson) return go('#/');
  let qs = playable(lesson);
  if (S.settings.shuffleQuestions) qs = shuffle(qs);
  game = { key: lesson.id, again: '#/play/' + lesson.id, hideLabels: lesson.hideLabels, keepOrder: lesson.keepOrder, qs, i: 0, mistakes: 0, firstTry: 0, locked: false };
  showQuestion();
});

function showQuestion() {
  const { qs, i } = game;
  const q = qs[i];
  const labels = S.settings.showLabels && !q.hideLabels && !game.hideLabels;
  const opts = (S.settings.shuffleOptions && !q.keepOrder && !game.keepOrder ? shuffle(q.options) : q.options).filter((o) => o.pic);
  const multi = q.correct.length > 1;
  game.found = new Set();
  game.wrongHere = 0;
  const cols = opts.length;
  app().innerHTML = `
    <div class="play-top">
      <button class="icon-btn" data-home aria-label="الرئيسية">🏠</button>
      <div class="progress" aria-label="التقدم"><div style="width:${(i / qs.length) * 100}%"></div></div>
      ${canSpeak(q) ? '<button class="icon-btn speak-btn" data-speak aria-label="اسمع السؤال">🔊</button>' : ''}
    </div>
    <section class="qcard">
      <div class="qcard-head">
        <div class="qbadge">؟</div>
        <h2 class="qtext">${highlight(q.text)}</h2>
        <div class="qcloud pic-wrap">${CLOUD()}</div>
      </div>
      <div class="qsub"><span class="qnum">${toArabicDigits(i + 1)} / ${toArabicDigits(qs.length)}</span>${q.sub || (multi ? 'اختر كل الصور الصحيحة' : 'اختر الصورة الصحيحة')}</div>
      ${q.show ? `<div class="qshow ${q.showCls || ''}">${q.show}</div>` : qPicHTML(q)}
      <div class="options cols-${cols}">
        ${opts.map((o) => `<button class="opt ${o.cls || ''} ${labels && o.label ? '' : 'no-label'}" data-id="${o.id}" aria-label="${esc(labels ? o.label : '')}">
          <div class="pic-wrap">${picHTML(o.pic, o.label)}</div><div class="shadow"></div>
          <div class="label">${esc(o.label)}</div><div class="ring"></div></button>`).join('')}
      </div>
    </section>`;
  $('[data-home]').onclick = () => go('#/');
  const sp = $('[data-speak]');
  if (sp) sp.onclick = () => speak(q.text, q.audio, sp);
  $$('.opt').forEach((b) => b.onclick = () => answer(b, q));
  if (S.settings.autoSpeak && canSpeak(q)) setTimeout(() => game && game.qs[game.i] === q && speak(q.text, q.audio, sp), 350);
}

function feedback(text, cls) {
  const f = document.createElement('div');
  f.className = 'feedback';
  f.innerHTML = `<div class="bubble ${cls}">${text}</div>`;
  document.body.appendChild(f);
  setTimeout(() => f.remove(), 1300);
}
const PRAISE = ['أحسنت! 🌟', 'رائع! 🎉', 'ممتاز! 👏', 'شاطر! 💪', 'برافو! ⭐'];

function answer(btn, q) {
  if (game.locked || btn.classList.contains('correct') || btn.classList.contains('faded')) return;
  const id = btn.dataset.id;
  const st = q.gen ? { right: 0, wrong: 0, seen: 0 } : S.stats[q.id] || (S.stats[q.id] = { right: 0, wrong: 0, seen: 0 });
  if (q.correct.includes(id)) {
    btn.classList.add('correct');
    game.found.add(id);
    if (game.found.size < q.correct.length) { tone([784, 988], { type: 'triangle' }); return; }
    game.locked = true;
    st.seen++;
    if (game.wrongHere === 0) { st.right++; game.firstTry++; }
    save();
    sfx.right(); confetti(70);
    praise();
    $$('.opt').forEach((b) => { if (!b.classList.contains('correct')) b.classList.add('faded'); });
    const g = game;
    setTimeout(() => {
      if (game !== g) return; // the child left this game during the pause
      game.locked = false;
      game.i++;
      if (game.i < game.qs.length) showQuestion(); else finish();
    }, 1600);
  } else {
    btn.classList.remove('wrong'); void btn.offsetWidth; btn.classList.add('wrong');
    game.mistakes++; game.wrongHere++; st.wrong++;
    save();
    sfx.wrong();
    feedback('حاول مرة أخرى 🙂', 'try');
    setTimeout(() => { btn.classList.remove('wrong'); btn.classList.add('faded'); }, 700);
  }
}

function praise() {
  const word = PRAISE[Math.floor(Math.random() * PRAISE.length)];
  feedback(word, 'good');
  say(word);
}
/** Say a short phrase with the device's Arabic voice, if there is one. */
function say(text) {
  if (!arabicVoice || !S.settings.autoSpeak) return;
  stopSpeaking();
  const u = new SpeechSynthesisUtterance(text.replace(/[^\u0600-\u06FF ]/g, ''));
  u.voice = arabicVoice; u.lang = arabicVoice.lang; u.rate = 0.9;
  speechSynthesis.speak(u);
}

function finish(stars) {
  const { qs, mistakes } = game;
  const total = game.total || qs.length;
  if (!stars) stars = mistakes === 0 ? 3 : mistakes <= Math.ceil(total / 4) ? 2 : 1;
  const ls = S.lessonStats[game.key] || (S.lessonStats[game.key] = { plays: 0, best: 0, last: null });
  ls.plays++; ls.best = Math.max(ls.best, stars); ls.last = { date: Date.now(), stars, mistakes, total };
  save();
  sfx.win(); confetti(160);
  const name = S.settings.childName.trim();
  const again = game.again;
  app().innerHTML = `<div class="done">
    <div class="trophy pic-wrap">${picHTML({ lib: E('🏆') })}</div>
    <h2>${stars === 3 ? 'بطل' : 'أحسنت'}${name ? ' يا ' + esc(name) : ''}!</h2>
    ${starsHTML(stars)}
    <p class="muted" style="font-size:19px">${game.doneText || `أجبت على ${toArabicDigits(total)} سؤال${mistakes ? ' — ' + toArabicDigits(game.firstTry) + ' من أول محاولة' : ' بدون أي خطأ!'}`}</p>
    <div class="row"><button class="btn primary" data-again>🔁 العب مرة أخرى</button><button class="btn" data-home>🏠 الرئيسية</button></div>
  </div>`;
  say(stars === 3 ? 'أنت بطل' : 'أحسنت');
  $('[data-again]').onclick = () => go(again);
  $('[data-home]').onclick = () => go('#/');
  game = null;
}

/* ================= built-in games (made from the picture library, endless) ================= */
const GAMES = [
  { id: 'find', title: 'أين هو؟', icon: '🐶', make: genFind },
  { id: 'count', title: 'عُدّ معي', icon: '3️⃣', make: genCount },
  { id: 'colors', title: 'الألوان', icon: '🎨', make: genColors },
  { id: 'shapes', title: 'الأشكال', icon: 'sh-star', make: genShapes },
  { id: 'shadow', title: 'لعبة الظل', icon: '🐱', iconCls: 'silhouette', make: genShadow },
  { id: 'size', title: 'كبير وصغير', icon: '🐘', make: genSize },
  { id: 'odd', title: 'المختلف', icon: '🧩', make: genOdd },
  { id: 'collect', title: 'اجمع الصور', icon: '🎈', make: genCollect },
  { id: 'memory', title: 'لعبة الذاكرة', icon: '🧠', memory: true },
  { id: 'learn', title: 'بطاقات الكلمات', icon: '📚', learn: true },
];
const ROUND = 6;
const FIND_CATS = ['حيوانات', 'طيور وحيوانات بحرية', 'حشرات', 'فواكه', 'خضروات', 'طعام وشراب', 'ملابس', 'البيت', 'مواصلات', 'طبيعة وطقس', 'ألعاب ورياضة'];
const EASY_CATS = ['حيوانات', 'طيور وحيوانات بحرية', 'فواكه', 'مواصلات'];
const catIds = (name) => window.PICTURE_CATEGORIES.find((c) => c.name === name).ids;
const nameOf = (id) => window.PICTURES[id].n;
const level = () => Math.min(4, Math.max(2, +S.settings.gameLevel || 3));
const rand = (a) => a[Math.floor(Math.random() * a.length)];
const withAl = (n) => (n.includes(' ') || n.startsWith('ال') ? n : 'ال' + n);
/** Shuffled pictures whose names start differently, so a round never asks to tell «تفاحة» from «تفاحة خضراء». */
function distinct(ids, n, taken = []) {
  const seen = new Set(taken.map((id) => nameOf(id).split(' ')[0]));
  const out = [];
  for (const id of shuffle(ids)) {
    const w = nameOf(id).split(' ')[0];
    if (seen.has(w)) continue;
    seen.add(w); out.push(id);
    if (out.length === n) break;
  }
  return out;
}
/** A made-up question: items are [pictureId, extra option class]; right holds the indexes of right answers. */
function gq(text, items, right, extra = {}) {
  const options = items.map(([pid, cls]) => ({ id: uid(), label: nameOf(pid), pic: { lib: pid }, cls: cls || '' }));
  return { id: 'g' + uid(), gen: true, hideLabels: true, audio: null, text, options, correct: right.map((i) => options[i].id), ...extra };
}
const bigPic = (pid, cls = '') => `<div class="pic-wrap ${cls}">${picHTML({ lib: pid })}</div>`;

function genFind(topic = FIND_TOPICS[0]) {
  const n = level(), used = [];
  return Array.from({ length: ROUND }, () => {
    // «كل شيء» takes each question from one category, so its pictures belong together.
    const pool = topic === FIND_TOPICS[0] ? catIds(rand(FIND_CATS)) : topicIds(topic);
    let ids = distinct(pool.filter((id) => !used.includes(id)), n);
    if (ids.length < n) ids = distinct(pool, n);
    used.push(ids[0]);
    return gq(`أين *${withAl(nameOf(ids[0]))}*؟`, ids.map((id) => [id]), [0], { sub: 'اسمع واضغط على الصورة' });
  });
}
function genCount() {
  const n = level(), max = n === 4 ? 5 : 3;
  const nums = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'].map(E);
  const things = [...catIds('فواكه'), ...catIds('حيوانات').slice(0, 12)];
  let last = 0;
  return Array.from({ length: ROUND }, () => {
    let k;
    do k = 1 + Math.floor(Math.random() * max); while (k === last && max > 1);
    last = k;
    const thing = rand(things);
    const others = shuffle([...Array(max).keys()].map((x) => x + 1).filter((x) => x !== k)).slice(0, n - 1);
    const choice = [k, ...others].sort((a, b) => a - b);
    return gq('كم صورة ترى؟ *عُدّ معي*', choice.map((x) => [nums[x - 1]]), [choice.indexOf(k)],
      { show: Array.from({ length: k }, () => bigPic(thing)).join(''), sub: 'عُدّ الصور واختر الرقم', keepOrder: true });
  });
}
const COLOR_CIRCLES = [['🔴', 'الأحمر'], ['🟡', 'الأصفر'], ['🟢', 'الأخضر'], ['🔵', 'الأزرق'], ['🟠', 'البرتقالي'], ['c-pink', 'الوردي'], ['🟣', 'البنفسجي'], ['⚫', 'الأسود'], ['⚪', 'الأبيض'], ['🟤', 'البني'], ['c-gray', 'الرمادي']];
const COLOR_THINGS = { 'الأحمر': ['🍎', '🍓', '🍒', '🚒', '🍅', '❤️'], 'الأصفر': ['🍌', '🌻', '🍋', '🐤', '🧀'], 'الأخضر': ['🥒', '🥦', '🐸', '🍏', '🌵', '🥬'],
  'الأزرق': ['🐳', '🐬', '💧', '🔷'], 'البرتقالي': ['🍊', '🥕', '🦊'], 'البنفسجي': ['🍇', '🍆'] };
function genColors() {
  const n = level();
  const basic = COLOR_CIRCLES.slice(0, n === 4 ? 11 : 6);
  return Array.from({ length: ROUND }, (_, i) => {
    if (i % 2 === 0) {
      const set = shuffle(basic).slice(0, n);
      return gq(`أين اللون *${set[0][1]}*؟`, set.map(([e]) => [E(e)]), [0]);
    }
    const cols = shuffle(Object.keys(COLOR_THINGS)).slice(0, n);
    return gq(`أي شيء لونه *${cols[0]}*؟`, cols.map((c) => [E(rand(COLOR_THINGS[c]))]), [0]);
  });
}
/** «أين الدائرة؟»; at the hardest level shape and color together: «أين المربع الأحمر؟» */
function genShapes() {
  const n = level(), all = window.SHAPES.shapes;
  const shapes = n === 4 ? all : all.filter((x) => ['circle', 'square', 'triangle', 'star', 'heart', 'rectangle'].includes(x.id));
  const def = (x) => 'ال' + x.n.split(' ').join(' ال');
  let last;
  return Array.from({ length: ROUND }, () => {
    let set;
    do set = shuffle(shapes).slice(0, n); while (set[0] === last);
    last = set[0];
    if (n < 4) return gq(`أين *${def(set[0])}*؟`, set.map((x) => ['sh-' + x.id]), [0]);
    const cols = shuffle(window.SHAPES.colors).slice(0, 2);
    const t = set[0], c = cols[0];
    const items = [[`sh-${t.id}-${c.id}`], [`sh-${t.id}-${cols[1].id}`], [`sh-${set[1].id}-${c.id}`], [`sh-${set[2].id}-${cols[1].id}`]];
    return gq(`أين *${def(t)} ${'ال' + (t.fem ? c.f : c.m)}*؟`, items, [0]);
  });
}
/** Topics for «أين هو؟». */
const bodyAndFeelings = () => catIds('جسم الإنسان ومشاعر');
const FIND_TOPICS = [
  { name: 'كل شيء', icon: '🎲', cats: FIND_CATS },
  { name: 'الحيوانات', icon: '🐶', cats: ['حيوانات', 'طيور وحيوانات بحرية', 'حشرات'] },
  { name: 'جسمي', icon: '👂', ids: () => bodyAndFeelings().slice(0, bodyAndFeelings().indexOf(E('😀'))) },
  { name: 'المشاعر', icon: '😀', ids: () => bodyAndFeelings().slice(bodyAndFeelings().indexOf(E('😀'))) },
  { name: 'الألوان', icon: '🎨', ids: () => COLOR_CIRCLES.map(([e]) => E(e)) },
  { name: 'الأشكال', icon: 'sh-triangle', cats: ['أشكال'] },
  { name: 'المواصلات', icon: '🚌', cats: ['مواصلات'] },
  { name: 'الفواكه والخضار', icon: '🍎', cats: ['فواكه', 'خضروات'] },
  { name: 'الطعام', icon: '🍞', cats: ['طعام وشراب'] },
  { name: 'الملابس', icon: '👕', cats: ['ملابس'] },
  { name: 'البيت', icon: '🛏️', cats: ['البيت'] },
  { name: 'أشياء يومية', icon: '🛒', cats: ['أشياء يومية'] },
  { name: 'المدرسة', icon: '✏️', cats: ['المدرسة'] },
  { name: 'الطبيعة والطقس', icon: '🌈', cats: ['طبيعة وطقس'] },
  { name: 'الناس والمهن', icon: '👨‍⚕️', cats: ['ناس ومهن'] },
  { name: 'ألعاب ورياضة', icon: '⚽', cats: ['ألعاب ورياضة'] },
];
const topicIds = (t) => (t.ids ? t.ids() : [...new Set(t.cats.flatMap(catIds))]);

function genShadow() {
  const n = level(), used = [];
  return Array.from({ length: ROUND }, () => {
    const ids = distinct(catIds(rand(EASY_CATS)).filter((id) => !used.includes(id)), n);
    used.push(ids[0]);
    return gq('أين *ظلّ* هذه الصورة؟', ids.map((id) => [id, 'silhouette']), [0], { show: bigPic(ids[0]), showCls: 'big', sub: 'طابق الصورة مع ظلّها' });
  });
}
function genSize() {
  const n = Math.min(3, level());
  const sizes = n === 3 ? ['sz-s', 'sz-m', 'sz-l'] : ['sz-s', 'sz-l'];
  return Array.from({ length: ROUND }, (_, i) => {
    const pid = rand(catIds(rand(EASY_CATS)));
    const big = i % 2 === 0;
    return gq(big ? 'أين *الكبير*؟' : 'أين *الصغير*؟', sizes.map((c) => [pid, c]), [big ? sizes.length - 1 : 0]);
  });
}
function genOdd() {
  const n = level();
  return Array.from({ length: ROUND }, () => {
    const [ca, cb] = shuffle(EASY_CATS.concat(['خضروات', 'ملابس'])).slice(0, 2);
    const a = rand(catIds(ca)), b = rand(catIds(cb));
    return gq('أي صورة *مختلفة*؟', [[b], ...Array.from({ length: n - 1 }, () => [a])], [0], { sub: 'ابحث عن الصورة التي لا تشبه الباقي' });
  });
}
function genCollect() {
  const n = level(), total = { 2: 4, 3: 6, 4: 9 }[n], hits = n === 4 ? 3 : 2;
  return Array.from({ length: 4 }, () => {
    const [t, ...rest] = distinct(catIds(rand(EASY_CATS)), 1 + Math.min(3, total - hits));
    const items = [...Array(hits).fill(t), ...Array.from({ length: total - hits }, (_, i) => rest[i % rest.length])];
    return gq(`اضغط على كل صور *${withAl(nameOf(t))}*`, items.map((id) => [id]), items.map((id, i) => (id === t ? i : -1)).filter((i) => i >= 0),
      { sub: `ابحث عن ${toArabicDigits(hits)} صور` });
  });
}

route(/^#\/game\/([a-z]+)(?:\/(\d+))?$/, (id, topic) => {
  const g = GAMES.find((x) => x.id === id);
  if (!g) return go('#/');
  if (g.learn) return showLearn();
  if (g.memory) return showMemory();
  if (id === 'find' && topic === undefined) return showTopics();
  const qs = id === 'find' ? genFind(FIND_TOPICS[+topic] || FIND_TOPICS[0]) : g.make();
  game = { key: 'g-' + id, again: location.hash, qs, i: 0, mistakes: 0, firstTry: 0, locked: false };
  showQuestion();
});

/* ---------- topic picker of «أين هو؟» ---------- */
function showTopics() {
  app().innerHTML = `
    <div class="topbar"><button class="icon-btn" data-home aria-label="الرئيسية">🏠</button><h1>أين هو؟ اختر موضوعًا</h1></div>
    <div class="lesson-grid topics">${FIND_TOPICS.map((t, i) => `<button class="lesson-card game-card" data-topic="${i}">
      <div class="pic-wrap">${picHTML({ lib: E(t.icon) }, t.name)}</div><div class="title">${esc(t.name)}</div></button>`).join('')}</div>`;
  $('[data-home]').onclick = () => go('#/');
  $$('[data-topic]').forEach((b) => b.onclick = () => { sfx.tap(); go('#/game/find/' + b.dataset.topic); });
  say('اختر موضوعًا');
}

/* ---------- memory: turn over two cards, find the pairs ---------- */
function showMemory() {
  const pairs = { 2: 3, 3: 4, 4: 6 }[level()];
  const ids = distinct(catIds(rand(EASY_CATS)), pairs);
  const cards = shuffle([...ids, ...ids]);
  game = { key: 'g-memory', again: '#/game/memory', qs: [], total: pairs, mistakes: 0, firstTry: 0, open: [], matched: 0, locked: false };
  const cols = cards.length <= 6 ? 3 : 4;
  app().innerHTML = `
    <div class="play-top"><button class="icon-btn" data-home aria-label="الرئيسية">🏠</button>
      <div class="progress"><div style="width:0%"></div></div></div>
    <section class="qcard">
      <div class="qcard-head"><div class="qbadge">؟</div><h2 class="qtext">اقلب بطاقتين وابحث عن <mark>الصورتين المتشابهتين</mark></h2><div class="qcloud pic-wrap">${CLOUD()}</div></div>
      <div class="mem-grid" style="--c:${cols}">${cards.map((pid, i) => `<button class="mem-card" data-i="${i}" data-p="${pid}" aria-label="بطاقة">
        <div class="mem-in"><div class="mem-back">؟</div><div class="mem-front pic-wrap">${picHTML({ lib: pid })}</div></div></button>`).join('')}</div>
    </section>`;
  $('[data-home]').onclick = () => go('#/');
  say('ابحث عن الصورتين المتشابهتين');
  $$('.mem-card').forEach((c) => c.onclick = () => {
    if (game.locked || c.classList.contains('open')) return;
    c.classList.add('open'); sfx.tap();
    game.open.push(c);
    if (game.open.length < 2) return;
    const [a, b] = game.open;
    game.open = [];
    const g = game;
    if (a.dataset.p === b.dataset.p) {
      a.classList.add('done'); b.classList.add('done');
      game.matched++;
      $('.progress > div').style.width = (game.matched / pairs) * 100 + '%';
      setTimeout(() => {
        if (game !== g) return;
        sfx.right();
        if (game.matched === pairs) {
          const m = game.mistakes;
          game.doneText = `وجدت كل الأزواج (${toArabicDigits(pairs)})!`;
          confetti(80);
          setTimeout(() => game === g && finish(m <= pairs ? 3 : m <= pairs * 2 ? 2 : 1), 900);
        } else { confetti(40); praise(); }
      }, 300);
    } else {
      game.mistakes++; game.locked = true;
      setTimeout(() => { a.classList.remove('open'); b.classList.remove('open'); if (game === g) game.locked = false; }, 1000);
    }
  });
}

/* ---------- word cards: look, listen, learn (no score) ---------- */
let learnCat = 0, learnIdx = 0;
function showLearn() {
  const cats = window.PICTURE_CATEGORIES;
  const draw = () => {
    const ids = cats[learnCat].ids;
    learnIdx = (learnIdx + ids.length) % ids.length;
    const pid = ids[learnIdx];
    app().innerHTML = `
      <div class="play-top"><button class="icon-btn" data-home aria-label="الرئيسية">🏠</button>
        <div class="progress"><div style="width:${((learnIdx + 1) / ids.length) * 100}%"></div></div></div>
      <div class="chips">${cats.map((c, i) => `<button data-cat="${i}" class="${i === learnCat ? 'on' : ''}">${esc(c.name)}</button>`).join('')}</div>
      <section class="qcard learn">
        <button class="learn-pic pic-wrap" data-say aria-label="${esc(nameOf(pid))}">${picHTML({ lib: pid })}</button>
        <div class="learn-name">${esc(nameOf(pid))}</div>
        <div class="row learn-nav">
          <button class="icon-btn" data-prev aria-label="السابق">➡️</button>
          ${arabicVoice ? '<button class="icon-btn" data-say aria-label="اسمع">🔊</button>' : ''}
          <button class="icon-btn" data-next aria-label="التالي">⬅️</button>
        </div>
      </section>`;
    $('[data-home]').onclick = () => go('#/');
    $$('[data-cat]').forEach((b) => b.onclick = () => { learnCat = +b.dataset.cat; learnIdx = 0; draw(); });
    $$('[data-say]').forEach((b) => b.onclick = () => { const p = $('.learn-pic'); p.classList.remove('bounce'); void p.offsetWidth; p.classList.add('bounce'); sfx.tap(); say(nameOf(pid)); });
    // Right-to-left: ⬅️ (on the left) goes forward, ➡️ goes back.
    $('[data-next]').onclick = () => { learnIdx++; draw(); };
    $('[data-prev]').onclick = () => { learnIdx--; draw(); };
    $('.chips .on').scrollIntoView({ inline: 'center', block: 'nearest' });
    setTimeout(() => say(nameOf(pid)), 200);
  };
  draw();
}

/* ================= parent area ================= */
function parentTabs(on) {
  const t = [['lessons', '📚 الدروس'], ['report', '📊 التقدم'], ['settings', '⚙️ الإعدادات']];
  return `<div class="topbar"><button class="icon-btn" data-exit aria-label="خروج">🏠</button><h1>ولي الأمر</h1></div>
    <nav class="tabs">${t.map(([k, v]) => `<button class="${k === on ? 'on' : ''}" data-tab="${k}">${v}</button>`).join('')}</nav>`;
}
function bindTabs() {
  $('[data-exit]').onclick = () => { parentUnlocked = false; go('#/'); };
  $$('[data-tab]').forEach((b) => b.onclick = () => go(b.dataset.tab === 'lessons' ? '#/parent' : '#/parent/' + b.dataset.tab));
}

route(/^#\/parent$/, () => {
  app().innerHTML = parentTabs('lessons') + `
    <div class="hint">💡 كل درس هو مجموعة أسئلة. أضف درساً، ثم أضف له أسئلة واختر الصور والإجابة الصحيحة. يُحفظ كل شيء تلقائياً على هذا الجهاز ويعمل بدون إنترنت.</div>
    <div class="row" style="margin-bottom:12px"><button class="btn primary" data-new>＋ درس جديد</button><button class="btn" data-import>📥 استيراد درس</button></div>
    <div class="list">${S.lessons.map((l, idx) => {
      const ok = playable(l).length, bad = l.questions.length - ok;
      return `<div class="item clickable" data-id="${l.id}">
        <div class="pic-wrap">${picHTML(l.cover || (l.questions[0] && l.questions[0].options[0] && l.questions[0].options[0].pic))}</div>
        <div class="grow" data-open><div class="t">${esc(l.title || 'بدون عنوان')}</div>
          <div class="s">${toArabicDigits(l.questions.length)} سؤال ${bad ? `<span class="badge">${toArabicDigits(bad)} غير مكتمل</span>` : ''}</div></div>
        <button class="icon-btn small" data-up ${idx === 0 ? 'disabled style="opacity:.3"' : ''} aria-label="أعلى">⬆️</button>
        <button class="icon-btn small" data-play aria-label="جرّب">▶️</button>
      </div>`;
    }).join('') || '<div class="empty-state">لا توجد دروس. أضف أول درس!</div>'}</div>`;
  bindTabs();
  $('[data-new]').onclick = () => {
    const l = { id: uid(), title: 'درس جديد', cover: null, questions: [] };
    S.lessons.push(l); save();
    go('#/parent/lesson/' + l.id);
  };
  $('[data-import]').onclick = () => importFile();
  $$('.item[data-id]').forEach((el) => {
    const id = el.dataset.id;
    $('[data-open]', el).onclick = () => go('#/parent/lesson/' + id);
    $('.pic-wrap', el).onclick = () => go('#/parent/lesson/' + id);
    $('[data-play]', el).onclick = () => playable(lessonById(id)).length ? go('#/play/' + id) : toast('أضف سؤالاً مكتملاً أولاً');
    $('[data-up]', el).onclick = () => { const i = S.lessons.findIndex((l) => l.id === id); if (i > 0) { [S.lessons[i - 1], S.lessons[i]] = [S.lessons[i], S.lessons[i - 1]]; save(); render(); } };
  });
});

route(/^#\/parent\/lesson\/([^/]+)$/, (id) => {
  const l = lessonById(id);
  if (!l) return go('#/parent');
  app().innerHTML = `
    <div class="topbar"><button class="icon-btn" data-back aria-label="رجوع">➡️</button><h2>تعديل الدرس</h2>
      <button class="icon-btn small" data-play aria-label="جرّب">▶️</button></div>
    <div class="panel">
      <div class="row" style="align-items:flex-start">
        <button class="pic-btn" data-cover style="width:96px;height:96px;border-radius:18px;background:var(--pink-bg);padding:8px" aria-label="صورة الدرس">${picHTML(l.cover)}</button>
        <div class="field grow" style="flex:1;min-width:180px"><label for="lt">اسم الدرس</label><input id="lt" type="text" value="${esc(l.title)}" maxlength="40"><small>اضغط على الصورة لتغيير صورة الدرس</small></div>
      </div>
      <label class="switch"><span>إخفاء أسماء الصور في هذا الدرس<br><small class="muted">مفيد عندما يكشف الاسم الإجابة، مثل «أين الدائرة؟»</small></span><input type="checkbox" data-lflag="hideLabels" ${l.hideLabels ? 'checked' : ''}></label>
      <label class="switch"><span>عدم خلط ترتيب الصور<br><small class="muted">مثل الأرقام ١، ٢، ٣</small></span><input type="checkbox" data-lflag="keepOrder" ${l.keepOrder ? 'checked' : ''}></label>
      <div class="row">
        <button class="btn" data-print>🖨️ طباعة كأوراق عمل</button>
        <button class="btn" data-export>📤 مشاركة الدرس</button>
        <button class="btn" data-dup>📄 نسخ</button>
        <span class="spacer"></span>
        <button class="btn danger" data-del>🗑️ حذف الدرس</button>
      </div>
    </div>
    <div class="row" style="margin-bottom:10px"><h3 style="margin:0;flex:1">الأسئلة (${toArabicDigits(l.questions.length)})</h3><button class="btn primary" data-addq>＋ سؤال جديد</button></div>
    <div class="list">${l.questions.map((q, i) => {
      const p = problems(q);
      return `<div class="item clickable" data-q="${q.id}">
        <div class="grow" data-open>
          <div class="t">${toArabicDigits(i + 1)}. ${highlight(q.text) || '<span class="muted">بدون نص</span>'} ${q.audio ? '🎤' : ''}</div>
          <div class="thumbs">${q.options.map((o) => `<div class="pic-wrap ${q.correct.includes(o.id) ? 'ok' : ''}">${picHTML(o.pic)}</div>`).join('')}</div>
          ${p.length ? `<span class="badge bad">${esc(p.join('، '))}</span>` : ''}
        </div>
        <button class="icon-btn small" data-up ${i === 0 ? 'disabled style="opacity:.3"' : ''} aria-label="أعلى">⬆️</button>
        <button class="icon-btn small" data-copy aria-label="نسخ السؤال">📄</button>
        <button class="icon-btn small" data-rm aria-label="حذف">🗑️</button>
      </div>`;
    }).join('') || '<div class="empty-state">لا توجد أسئلة بعد</div>'}</div>`;
  $('[data-back]').onclick = () => go('#/parent');
  $('#lt').oninput = (e) => { l.title = e.target.value; save(); };
  $$('[data-lflag]').forEach((c) => c.onchange = () => { l[c.dataset.lflag] = c.checked; save(); });
  $('[data-cover]').onclick = () => pickPicture((pic) => { l.cover = pic; save(); render(); });
  $('[data-play]').onclick = () => playable(l).length ? go('#/play/' + l.id) : toast('أضف سؤالاً مكتملاً أولاً');
  $('[data-print]').onclick = () => printLesson(l);
  $('[data-export]').onclick = () => exportData([l], 'درس-' + (l.title || 'بدون-عنوان'));
  $('[data-dup]').onclick = () => {
    const copy = cloneLesson(l);
    copy.title = l.title + ' (نسخة)';
    S.lessons.splice(S.lessons.indexOf(l) + 1, 0, copy); save();
    go('#/parent/lesson/' + copy.id);
  };
  $('[data-del]').onclick = async () => {
    if (!(await confirmBox(`حذف درس "${l.title}" وكل أسئلته؟`, 'حذف'))) return;
    S.lessons = S.lessons.filter((x) => x !== l); delete S.lessonStats[l.id]; save(true); gcBlobs();
    go('#/parent');
  };
  $('[data-addq]').onclick = () => {
    const q = newQuestion();
    l.questions.push(q); save();
    go(`#/parent/q/${l.id}/${q.id}`);
  };
  $$('[data-q]').forEach((el) => {
    const q = l.questions.find((x) => x.id === el.dataset.q);
    $('[data-open]', el).onclick = () => go(`#/parent/q/${l.id}/${q.id}`);
    $('[data-up]', el).onclick = () => { const i = l.questions.indexOf(q); if (i > 0) { [l.questions[i - 1], l.questions[i]] = [l.questions[i], l.questions[i - 1]]; save(); render(); } };
    $('[data-copy]', el).onclick = () => { l.questions.splice(l.questions.indexOf(q) + 1, 0, cloneQuestion(q)); save(); render(); };
    $('[data-rm]', el).onclick = async () => {
      if (!(await confirmBox('حذف هذا السؤال؟', 'حذف'))) return;
      l.questions = l.questions.filter((x) => x !== q); save(true); gcBlobs(); render();
    };
  });
});

const newQuestion = () => {
  const options = [0, 1, 2, 3].map(() => ({ id: uid(), label: '', pic: null }));
  return { id: uid(), text: 'أي من هذه ', audio: null, options, correct: [] };
};
function cloneQuestion(q) {
  const map = {};
  const options = q.options.map((o) => { const n = { ...o, id: uid() }; map[o.id] = n.id; return n; });
  return { ...q, id: uid(), options, correct: q.correct.map((c) => map[c]).filter(Boolean) };
}
const cloneLesson = (l) => ({ ...l, id: uid(), questions: l.questions.map(cloneQuestion) });

route(/^#\/parent\/q\/([^/]+)\/([^/]+)$/, (lid, qid) => {
  const l = lessonById(lid);
  const q = l && l.questions.find((x) => x.id === qid);
  if (!q) return go('#/parent');
  const idx = l.questions.indexOf(q);
  const draw = () => {
    app().innerHTML = `
      <div class="topbar"><button class="icon-btn" data-back aria-label="رجوع">➡️</button><h2>السؤال ${toArabicDigits(idx + 1)} — ${esc(l.title)}</h2></div>
      <div class="panel">
        <div class="field"><label for="qt">نص السؤال</label>
          <textarea id="qt" maxlength="160">${esc(q.text)}</textarea>
          <small>ضع الكلمة المهمة بين نجمتين لتظهر باللون الأحمر، مثال: أي من هذه الحيوانات *يعيش في البيت*؟</small></div>
        <div class="field"><span class="lbl">صورة داخل السؤال (اختياري)</span>
          <div class="row">
            <button class="pic-btn qpic-btn" data-qpic aria-label="صورة السؤال">${q.pic ? picHTML(q.pic) : '<div class="pic-empty">＋</div>'}</button>
            ${q.pic ? `<label class="row" style="gap:6px">عدد المرات <select data-qcount style="width:auto">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `<option ${(q.picCount || 1) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
              <button class="btn danger" data-qpicrm>إزالة</button>` : ''}
          </div>
          <small>مثل: «ما لون <b>الموزة</b>؟» مع صورة موزة، أو «كم تفاحة؟» مع ٣ تفاحات.</small></div>
        <div class="field"><span class="lbl">صوت السؤال (اختياري)</span>
          <div class="rec-row" id="rec"></div>
          <small>سجّل السؤال بصوتك ليسمعه الطفل الذي لا يقرأ بعد.${arabicVoice ? ' بدون تسجيل يقرأ الجهاز السؤال آلياً.' : ''}</small></div>
      </div>
      <div class="panel">
        <h3>الخيارات <small class="muted" style="font-weight:400;font-size:14px">— اضغط على الصورة لاختيارها، وعلى «صحيح» لتحديد الإجابة</small></h3>
        <div class="opt-editor">
          ${q.options.map((o, i) => `<div class="opt-edit ${q.correct.includes(o.id) ? 'is-correct' : ''}" data-o="${o.id}">
            <button class="pic-btn" data-pic aria-label="اختيار صورة">${o.pic ? picHTML(o.pic, o.label) : '<div class="pic-empty">＋<br>اختر صورة</div>'}</button>
            <input type="text" data-label value="${esc(o.label)}" placeholder="اسم الصورة" maxlength="24">
            <button class="correct-toggle" data-ok>${q.correct.includes(o.id) ? '✓ صحيح' : 'صحيح؟'}</button>
            <div class="mini">
              <button class="btn ghost" data-left ${i === 0 ? 'disabled' : ''} aria-label="تقديم">→</button>
              <button class="btn ghost" data-rmo ${q.options.length <= 2 ? 'disabled' : ''} aria-label="حذف الخيار">🗑️</button>
              <button class="btn ghost" data-right ${i === q.options.length - 1 ? 'disabled' : ''} aria-label="تأخير">←</button>
            </div>
          </div>`).join('')}
          ${q.options.length < 6 ? '<button class="add-opt" data-addo>＋ خيار</button>' : ''}
        </div>
      </div>
      <div class="panel"><h3>معاينة</h3><div id="pv" class="preview-wrap"></div></div>
      <div class="row"><button class="btn primary" data-next>＋ سؤال تالٍ</button><button class="btn" data-back2>✓ تم</button></div>`;
    preview();
    bind();
    hydrate(app());
  };
  const preview = () => {
    const pv = $('#pv');
    const p = problems(q);
    pv.innerHTML = `${p.length ? `<p><span class="badge bad">لن يظهر للطفل: ${esc(p.join('، '))}</span></p>` : ''}
      <section class="qcard"><div class="qcard-head"><div class="qbadge">؟</div><h2 class="qtext">${highlight(q.text)}</h2><div class="qcloud pic-wrap">${CLOUD()}</div></div>
      ${qPicHTML(q)}
      <div class="options cols-${q.options.filter((o) => o.pic).length}">${q.options.filter((o) => o.pic).map((o) => `<div class="opt ${q.correct.includes(o.id) ? 'correct' : ''} ${S.settings.showLabels && !l.hideLabels && o.label ? '' : 'no-label'}" style="animation:none">
        <div class="pic-wrap">${picHTML(o.pic)}</div><div class="label">${esc(o.label)}</div><div class="ring"></div></div>`).join('')}</div></section>`;
    hydrate(pv);
  };
  const bind = () => {
    $('[data-back]').onclick = $('[data-back2]').onclick = () => go('#/parent/lesson/' + l.id);
    $('[data-next]').onclick = () => { const n = newQuestion(); l.questions.splice(l.questions.indexOf(q) + 1, 0, n); save(); go(`#/parent/q/${l.id}/${n.id}`); };
    $('#qt').oninput = (e) => { q.text = e.target.value; save(); preview(); };
    $('[data-qpic]').onclick = () => pickPicture((pic) => { q.pic = pic; save(true); gcBlobs(); draw(); });
    const qc = $('[data-qcount]');
    if (qc) qc.onchange = () => { q.picCount = +qc.value; save(); preview(); };
    const qr = $('[data-qpicrm]');
    if (qr) qr.onclick = () => { q.pic = null; q.picCount = 1; save(true); gcBlobs(); draw(); };
    recorder();
    $$('[data-o]').forEach((el) => {
      const o = q.options.find((x) => x.id === el.dataset.o);
      const i = q.options.indexOf(o);
      $('[data-pic]', el).onclick = () => pickPicture((pic, name) => {
        o.pic = pic;
        if (name && !o.label) o.label = name;
        save(true); gcBlobs(); draw();
      });
      $('[data-label]', el).oninput = (e) => { o.label = e.target.value; save(); preview(); };
      $('[data-ok]', el).onclick = () => {
        q.correct = q.correct.includes(o.id) ? q.correct.filter((c) => c !== o.id) : [...q.correct, o.id];
        save(); draw();
      };
      $('[data-rmo]', el).onclick = () => { q.options.splice(i, 1); q.correct = q.correct.filter((c) => c !== o.id); save(true); gcBlobs(); draw(); };
      $('[data-left]', el).onclick = () => { [q.options[i - 1], q.options[i]] = [q.options[i], q.options[i - 1]]; save(); draw(); };
      $('[data-right]', el).onclick = () => { [q.options[i + 1], q.options[i]] = [q.options[i], q.options[i + 1]]; save(); draw(); };
    });
    const add = $('[data-addo]');
    if (add) add.onclick = () => { q.options.push({ id: uid(), label: '', pic: null }); save(); draw(); };
  };
  // Voice recording of the question (MediaRecorder works offline).
  let rec = null;
  const recorder = () => {
    const box = $('#rec');
    if (rec) {
      box.innerHTML = '<span class="rec-dot"></span><b>جارِ التسجيل…</b><button class="btn primary" data-stop>⏹ إيقاف</button>';
      $('[data-stop]', box).onclick = () => rec.stop();
      return;
    }
    const canRec = !!(navigator.mediaDevices && window.MediaRecorder);
    box.innerHTML = q.audio
      ? '<button class="btn" data-hear>▶️ استمع</button><button class="btn" data-rec>🎤 أعد التسجيل</button><button class="btn danger" data-rmrec>حذف التسجيل</button>'
      : canRec ? '<button class="btn" data-rec>🎤 سجّل السؤال بصوتك</button>' : '<span class="muted">التسجيل غير مدعوم في هذا المتصفح</span>';
    const hear = $('[data-hear]', box);
    if (hear) hear.onclick = () => speak('', q.audio, hear);
    const rm = $('[data-rmrec]', box);
    if (rm) rm.onclick = () => { q.audio = null; save(true); gcBlobs(); recorder(); };
    const st = $('[data-rec]', box);
    if (st) st.onclick = async () => {
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { return toast('لم يُسمح باستخدام الميكروفون'); }
      const chunks = [];
      rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        rec = null;
        const id = 'a' + uid();
        await DB.put('blobs', id, blob);
        q.audio = id; save(true); gcBlobs();
        recorder();
        toast('تم حفظ التسجيل ✓');
      };
      rec.start();
      recorder();
      setTimeout(() => rec && rec.state === 'recording' && rec.stop(), 20000);
    };
  };
  draw();
});

/* ---------- picture picker ---------- */
function pickPicture(onPick) {
  const cats = window.PICTURE_CATEGORIES;
  const m = modal(`<header><h3>اختر صورة</h3><button class="icon-btn small" data-close aria-label="إغلاق">✕</button></header>
    <div class="row" style="margin-bottom:8px">
      <label class="btn primary">📷 الكاميرا<input type="file" accept="image/*" capture="environment" hidden data-file></label>
      <label class="btn">🖼️ صورة من الجهاز<input type="file" accept="image/*" hidden data-file></label>
    </div>
    <input type="search" placeholder="ابحث: قطة، تفاحة، سيارة…" data-search style="margin-bottom:8px">
    <div class="chips">${cats.map((c, i) => `<button data-cat="${i}" class="${i === 0 ? 'on' : ''}">${esc(c.name)}</button>`).join('')}</div>
    <div class="body"><div class="pic-grid" data-grid></div></div>`);
  const grid = $('[data-grid]', m.el);
  const show = (ids) => {
    grid.innerHTML = ids.map((id) => `<button data-pid="${id}"><div class="pic-wrap">${picHTML({ lib: id })}</div>${esc(window.PICTURES[id].n)}</button>`).join('') || '<p class="muted">لا توجد نتائج — جرّب كلمة أخرى أو التقط صورة بالكاميرا</p>';
  };
  show(cats[0].ids);
  $$('[data-cat]', m.el).forEach((b) => b.onclick = () => {
    $$('[data-cat]', m.el).forEach((x) => x.classList.toggle('on', x === b));
    $('[data-search]', m.el).value = '';
    show(cats[+b.dataset.cat].ids);
  });
  const norm = (s) => s.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/^ال/, '');
  $('[data-search]', m.el).oninput = (e) => {
    const t = norm(e.target.value.trim());
    if (!t) return show(cats[+$('.chips .on', m.el).dataset.cat].ids);
    show(Object.keys(window.PICTURES).filter((id) => norm(window.PICTURES[id].n).includes(t)));
  };
  grid.onclick = (e) => {
    const b = e.target.closest('[data-pid]');
    if (!b) return;
    m.close();
    onPick({ lib: b.dataset.pid }, window.PICTURES[b.dataset.pid].n);
  };
  $$('[data-file]', m.el).forEach((inp) => inp.onchange = async () => {
    const f = inp.files[0];
    if (!f) return;
    try {
      const blob = await compressImage(f);
      const id = 'i' + uid();
      await DB.put('blobs', id, blob);
      m.close();
      onPick({ img: id }, '');
    } catch (e) { toast(e.message); }
  });
}

/* ---------- reports ---------- */
route(/^#\/parent\/report$/, () => {
  const all = S.lessons.flatMap((l) => l.questions.map((q) => ({ l, q, s: S.stats[q.id] })));
  const answered = all.filter((x) => x.s && x.s.seen);
  const right = answered.reduce((n, x) => n + x.s.right, 0), seen = answered.reduce((n, x) => n + x.s.seen, 0);
  const plays = Object.values(S.lessonStats).reduce((n, s) => n + s.plays, 0);
  const hard = answered.filter((x) => x.s.wrong).sort((a, b) => b.s.wrong / (b.s.seen || 1) - a.s.wrong / (a.s.seen || 1)).slice(0, 10);
  app().innerHTML = parentTabs('report') + `
    <div class="panel"><div class="stat-grid">
      <div class="stat"><b>${toArabicDigits(plays)}</b>مرة لعب</div>
      <div class="stat"><b>${toArabicDigits(totalStars())}</b>نجمة</div>
      <div class="stat"><b>${seen ? toArabicDigits(Math.round((right / seen) * 100)) + '٪' : '—'}</b>صحيح من أول محاولة</div>
    </div></div>
    <div class="panel"><h3>الدروس والألعاب</h3><div class="list">${[...GAMES.filter((g) => !g.learn).map((g) => ({ id: 'g-' + g.id, title: '🎮 ' + g.title })), ...S.lessons].map((l) => {
      const s = S.lessonStats[l.id];
      return `<div class="row"><b style="flex:1">${esc(l.title)}</b>${s ? `${starsHTML(s.best)}<span class="muted">${toArabicDigits(s.plays)} مرة${s.last ? ' — آخر مرة ' + new Date(s.last.date).toLocaleDateString('ar') : ''}</span>` : '<span class="muted">لم يُلعب بعد</span>'}</div>`;
    }).join('')}</div></div>
    <div class="panel"><h3>أسئلة تحتاج تدريباً</h3>${hard.length ? `<div class="list">${hard.map(({ l, q, s }) => `<div class="row">
      <span style="flex:2;min-width:180px">${highlight(q.text)} <small class="muted">(${esc(l.title)})</small></span>
      <div class="bar"><div style="width:${Math.round((s.right / (s.seen || 1)) * 100)}%"></div></div>
      <small class="muted">${toArabicDigits(s.wrong)} خطأ</small></div>`).join('')}</div>` : '<p class="muted">لا توجد أخطاء مسجّلة بعد 👏</p>'}</div>
    <button class="btn danger" data-reset>تصفير التقدم والنجوم</button>`;
  bindTabs();
  $('[data-reset]').onclick = async () => {
    if (!(await confirmBox('تصفير كل النجوم والإحصائيات؟ (الدروس لا تُحذف)', 'تصفير'))) return;
    S.stats = {}; S.lessonStats = {}; save(true); render();
  };
});

/* ---------- settings ---------- */
let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;

route(/^#\/parent\/settings$/, () => {
  const s = S.settings;
  const sw = (k, t, sub = '') => `<label class="switch"><span>${t}${sub ? `<br><small class="muted">${sub}</small>` : ''}</span><input type="checkbox" data-k="${k}" ${s[k] ? 'checked' : ''}></label>`;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  app().innerHTML = parentTabs('settings') + `
    <div class="panel">
      <div class="field"><label for="cn">اسم الطفل</label><input id="cn" type="text" value="${esc(s.childName)}" maxlength="20" placeholder="مثلاً: يوسف"></div>
      <div class="field"><label for="an">اسم المعدّ (يظهر في الأوراق المطبوعة)</label><input id="an" type="text" value="${esc(s.authorName)}" maxlength="40"></div>
    </div>
    <div class="panel">
      <div class="field"><label for="lv">صعوبة الألعاب الجاهزة</label>
        <select id="lv">${[[2, 'سهل جدًا — صورتان (عمر سنتين)'], [3, 'متوسط — ٣ صور (عمر ٣ سنوات)'], [4, 'أصعب — ٤ صور (عمر ٤–٥ سنوات)']]
          .map(([v, t]) => `<option value="${v}" ${level() === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      ${sw('showGames', 'إظهار الألعاب الجاهزة في الصفحة الرئيسية', 'أين هو، عُدّ معي، الألوان، الظل، الذاكرة…')}
    </div>
    <div class="panel">
      ${sw('shuffleOptions', 'خلط ترتيب الصور', 'حتى لا يحفظ الطفل مكان الإجابة')}
      ${sw('shuffleQuestions', 'خلط ترتيب الأسئلة')}
      ${sw('showLabels', 'إظهار أسماء الصور', 'أطفئها لتدريب الطفل على التعرّف من الصورة فقط')}
      ${sw('sounds', 'المؤثرات الصوتية')}
      ${sw('autoSpeak', 'قراءة السؤال تلقائياً', arabicVoice ? 'بالتسجيل الصوتي أو بصوت الجهاز' : 'بالتسجيل الصوتي (لا يوجد صوت عربي مثبت على هذا الجهاز)')}
    </div>
    <div class="panel"><h3>📲 تثبيت التطبيق</h3>
      ${isStandalone() ? '<p>✅ التطبيق مثبّت ويعمل بدون إنترنت.</p>'
        : `<p class="muted" style="margin-top:0">ثبّت اللعبة على الشاشة الرئيسية لتفتح كتطبيق وتعمل بدون إنترنت.</p>
        ${ios ? '<p>على الآيفون والآيباد: اضغط زر المشاركة <b>⎋</b> في Safari ثم <b>«إضافة إلى الشاشة الرئيسية»</b>.</p>'
          : '<button class="btn primary" data-install>📲 تثبيت الآن</button><p class="muted"><small>إن لم يظهر الزر: من قائمة المتصفح ⋮ اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».</small></p>'}`}
    </div>
    <div class="panel"><h3>💾 نسخة احتياطية ونقل لجهاز آخر</h3>
      <p class="muted" style="margin-top:0">احفظ كل الدروس والصور والتسجيلات في ملف واحد، ثم افتحه على جهاز آخر (هاتف، آيباد، حاسوب).</p>
      <div class="row"><button class="btn" data-backup>📤 حفظ نسخة احتياطية</button><button class="btn" data-restore>📥 استيراد من ملف</button></div>
    </div>
    <div class="panel"><h3>حول</h3>
      <p class="muted" style="margin:0;line-height:1.8">كل البيانات تبقى على هذا الجهاز فقط ولا تُرسل لأي مكان.<br>
      الرسوم: Twemoji — CC-BY 4.0. <button class="btn ghost" data-samples style="min-height:auto;padding:0 6px;color:var(--rose)">إضافة الدروس النموذجية</button></p>
    </div>`;
  bindTabs();
  $$('[data-k]').forEach((c) => c.onchange = () => { s[c.dataset.k] = c.checked; save(); });
  $('#cn').oninput = (e) => { s.childName = e.target.value; save(); };
  $('#lv').onchange = (e) => { s.gameLevel = +e.target.value; save(); };
  $('#an').oninput = (e) => { s.authorName = e.target.value; save(); };
  const inst = $('[data-install]');
  if (inst) inst.onclick = async () => {
    if (!installPrompt) return toast('استخدم قائمة المتصفح ⋮ ← تثبيت التطبيق', 3500);
    installPrompt.prompt();
    await installPrompt.userChoice; installPrompt = null; render();
  };
  $('[data-backup]').onclick = () => exportData(S.lessons, 'نسخة-احتياطية-' + new Date().toISOString().slice(0, 10), true);
  $('[data-restore]').onclick = () => importFile();
  $('[data-samples]').onclick = () => { S.lessons.push(...sampleLessons()); save(); toast('تمت إضافة الدروس الجاهزة'); };
});

/* ---------- export / import ---------- */
const blobToDataURL = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
const dataURLToBlob = (u) => fetch(u).then((r) => r.blob());
function blobIds(lessons) {
  const ids = new Set();
  lessons.forEach((l) => {
    if (l.cover && l.cover.img) ids.add(l.cover.img);
    l.questions.forEach((q) => { if (q.audio) ids.add(q.audio); if (q.pic && q.pic.img) ids.add(q.pic.img); q.options.forEach((o) => o.pic && o.pic.img && ids.add(o.pic.img)); });
  });
  return ids;
}
async function exportData(lessons, name, full = false) {
  const blobs = {};
  for (const id of blobIds(lessons)) { const b = await DB.get('blobs', id); if (b) blobs[id] = await blobToDataURL(b); }
  const data = { app: 'kids-quiz', version: 1, exported: new Date().toISOString(), lessons, blobs };
  if (full) Object.assign(data, { settings: S.settings, stats: S.stats, lessonStats: S.lessonStats });
  const file = new File([JSON.stringify(data)], name.replace(/[\\/:*?"<>|\s]+/g, '-') + '.json', { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && /android|iphone|ipad/i.test(navigator.userAgent)) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('تم حفظ الملف ✓');
}
function importFile() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.json,application/json';
  inp.onchange = async () => {
    try {
      const data = JSON.parse(await inp.files[0].text());
      if (data.app !== 'kids-quiz' || !Array.isArray(data.lessons)) throw new Error('هذا الملف ليس من هذه اللعبة');
      let replace = false;
      if (data.settings) replace = await confirmBox('هذه نسخة احتياطية كاملة. استبدال كل الدروس الحالية بها؟ (اختر إلغاء لإضافتها فقط)', 'استبدال', false);
      for (const [id, u] of Object.entries(data.blobs || {})) await DB.put('blobs', id, await dataURLToBlob(u));
      // New ids so a lesson imported twice doesn't clash with the first copy.
      const incoming = replace ? data.lessons : data.lessons.map((l) => cloneLesson(l));
      if (replace) {
        S.lessons = incoming;
        S.settings = { ...DEFAULT_SETTINGS, ...data.settings };
        S.stats = data.stats || {}; S.lessonStats = data.lessonStats || {};
      } else S.lessons.push(...incoming);
      await save(true);
      toast(`تم استيراد ${toArabicDigits(incoming.length)} درس ✓`);
      go('#/parent');
    } catch (e) { toast('تعذّر الاستيراد: ' + e.message, 3500); }
  };
  inp.click();
}
async function gcBlobs() {
  const used = blobIds(S.lessons);
  const keys = await DB.keys('blobs');
  await Promise.all(keys.filter((k) => !used.has(k)).map((k) => { urlCache.delete(k); return DB.del('blobs', k); }));
}

/* ---------- print worksheets ---------- */
async function printLesson(l) {
  const qs = l.questions.filter((q) => !problems(q).length);
  if (!qs.length) return toast('لا توجد أسئلة مكتملة للطباعة');
  const by = S.settings.authorName.trim();
  $('#print-area').innerHTML = qs.map((q, i) => `<section class="qcard">
    <div class="qcard-head"><div class="qbadge">؟</div><h2 class="qtext">${highlight(q.text)}</h2><div class="qcloud pic-wrap">${CLOUD()}</div></div>
    <div class="qsub"><span class="qnum">${esc(l.title)} ${toArabicDigits(i + 1)}</span>ضع دائرة حول الصورة الصحيحة</div>
    ${qPicHTML(q)}
    <div class="options">${q.options.filter((o) => o.pic).map((o) => `<div class="opt ${o.label ? '' : 'no-label'}"><div class="pic-wrap">${picHTML(o.pic)}</div><div class="shadow"></div><div class="label">${esc(o.label)}</div><div class="ring"></div></div>`).join('')}</div>
    ${by ? `<div class="footer">${esc(by)}</div>` : ''}</section>`).join('');
  await hydrate($('#print-area'));
  await Promise.all($$('#print-area img').map((im) => im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; })));
  window.print();
}

/* ================= start ================= */
async function start() {
  try {
    const saved = await DB.get('kv', 'state');
    if (saved) {
      S = { ...S, ...saved, settings: { ...DEFAULT_SETTINGS, ...saved.settings } };
      // Devices from before content.js already have the first three lessons.
      if (!S.seeded) S.seeded = ['animals-1', 'around-1', 'food-1'];
    }
    if (addNewSamples() || !saved) await save(true);
  } catch (e) {
    S.lessons = sampleLessons();
    S.seeded = window.SAMPLE_LESSONS.map((l) => l.key);
    toast('التخزين غير متاح في هذا الوضع — لن تُحفظ التغييرات', 4000);
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  render();
  gcBlobs().catch(() => {});
}
// Save immediately when the app goes to the background (phones may close it without warning).
document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); });
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
start();
