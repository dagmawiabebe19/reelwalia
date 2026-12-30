// Shared helpers: images, sound (all synthesised, no licensed audio) and sharing.
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function loadArt(names) {
  const art = {};
  return Promise.all(names.map((n) => new Promise((ok, bad) => {
    const im = new Image();
    im.onload = () => { art[n] = im; ok(); };
    im.onerror = () => bad(new Error("Missing art: " + n));
    im.src = "./art/" + n + ".webp";
  }))).then(() => art);
}

const Sound = {
  ctx: null, muted: false, timer: 0, beat: 0,
  start() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.out = this.ctx.createGain();
      this.out.gain.value = this.muted ? 0 : 0.55;
      this.out.connect(this.ctx.destination);
      const n = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, n, n);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
  },
  toggle() {
    this.muted = !this.muted;
    if (this.out) this.out.gain.value = this.muted ? 0 : 0.55;
    return this.muted;
  },
  tone(f, len = 0.2, vol = 0.2, type = "triangle", to = 0, at = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + at, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(this.out); o.start(t); o.stop(t + len);
  },
  noise(len = 0.2, vol = 0.2, freq = 800, at = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + at, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noiseBuf; s.loop = true; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = 0.7;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    s.connect(f).connect(g).connect(this.out); s.start(t); s.stop(t + len);
  },
  drum(at = 0, vol = 0.5) { this.tone(130, 0.22, vol, "sine", 48, at); },
  loop(ms, fn) { this.stop(); this.beat = 0; this.timer = setInterval(() => { if (!document.hidden) fn(this.beat++); }, ms); },
  stop() { clearInterval(this.timer); this.timer = 0; },
};
window.Sound = Sound;

const ICONS = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  on: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 010 6M19 6.5a8 8 0 010 11"/></svg>',
  off: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9zM17 9.5l5 5M22 9.5l-5 5"/></svg>',
};
function wireMute(btn) {
  btn.innerHTML = ICONS.on;
  btn.onclick = () => {
    const m = Sound.toggle();
    btn.innerHTML = m ? ICONS.off : ICONS.on;
    btn.setAttribute("aria-label", m ? "Turn sound on" : "Turn sound off");
  };
}

// Progress stays on this phone. Private browsing can block storage; the game still works.
const SLUG = location.pathname.split("/").pop().replace(".html", "");
const Saved = {
  now: null,
  get() { if (!this.now) { try { this.now = savedMap(JSON.parse(localStorage.getItem("rw_game_" + SLUG))); } catch { this.now = {}; } } return this.now; },
  set(v) { this.now = JSON.parse(JSON.stringify(v)); try { localStorage.setItem("rw_game_" + SLUG, JSON.stringify(v)); } catch {} },
};
const savedLevel = (v, count) => (Number.isInteger(v) && v > 0 && v < count ? v : 0);
const savedMap = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

// The menu's main button, plus "Start over" once there is progress to lose.
function menuButtons(level, first, more, run, reset) {
  const g = $("go"); let r = $("restart");
  if (!r) { r = document.createElement("button"); r.id = "restart"; r.className = "btn line"; r.textContent = "Start over"; g.after(r); }
  g.disabled = false; g.textContent = level ? more : first; g.onclick = run;
  r.hidden = !level; r.onclick = () => { reset(); run(); };
}

// Totals only: page views, plus one "play" page view per visit. Automated browsers are not counted.
let counted = false;
if (!navigator.webdriver && location.hostname.endsWith("reelwalia.com")) {
  window.va = window.va || function (...a) { (window.vaq = window.vaq || []).push(a); };
  const s = document.createElement("script"); s.defer = true; s.src = "/_vercel/insights/script.js"; document.head.append(s);
}
function countPlay() {
  if (counted) return; counted = true;
  if (window.va) window.va("pageview", { path: "/games/" + SLUG + "/play", route: "/games/" + SLUG + "/play" });
}

let toastTimer = 0;
function toast(msg, ms = 2600) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
async function shareScore(text) {
  const url = "https://reelwalia.com/games/" + SLUG;
  if (navigator.share) {
    try { await navigator.share({ text, url }); return; }
    catch (e) { if (e && e.name === "AbortError") return; }
  }
  const full = text + " " + url;
  try { await navigator.clipboard.writeText(full); toast("Copied. Paste it anywhere."); }
  catch { toast(full, 9000); }
}

function fitCanvas(cv, onSize) {
  const fit = () => {
    const r = cv.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
    onSize(r.width, r.height, d);
  };
  new ResizeObserver(fit).observe(cv); fit();
}
