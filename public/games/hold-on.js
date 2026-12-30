/* Hold On: an unstable-balance game. lean > 0 is forward (right), lean < 0 is back (left). */
const GOAL = 8, FALL = 0.95, TAP = 1.05;
const HORSES = [
  { name: "Butterscotch", period: 1.2, kick: 1.15, topple: 2.2, trick: 0 },
  { name: "Dust Devil", period: 1.02, kick: 1.4, topple: 2.7, trick: 0.1 },
  { name: "Thunderhead", period: 0.88, kick: 1.6, topple: 3.2, trick: 0.2 },
  { name: "Black Sunday", period: 0.76, kick: 1.78, topple: 3.7, trick: 0.3 },
  { name: "The Reckoning", period: 0.66, kick: 1.95, topple: 4.2, trick: 0.4 },
];
let art, W = 390, H = 844, D = 1, state = "menu", horse = 0, unlocked = 0;
let S = {}, parts = [], shake = 0, flash = 0;
const cv = $("cv"), cx = cv.getContext("2d");

function newRide() {
  S = { t: 0, lean: 0, om: 0, next: 0.9, dir: 1, push: 0, pushT: 0, buck: 1, pose: 1, steady: 0, count: 1.6, fly: null, endT: 0, last: 0 };
  parts = [];
}
function nextBuck() {
  const h = HORSES[horse];
  // Mostly alternates so players find a rhythm; wilder horses break it.
  S.dir = Math.random() < h.trick ? S.dir : -S.dir;
  S.buck = 0; S.pose = S.dir > 0 ? 0 : 1;
  S.push = S.dir * h.kick * (0.9 + Math.random() * 0.25) * lerp(0.8, 1.12, S.t / GOAL);
  S.pushT = 0.16;
  S.next = h.period * (0.9 + Math.random() * 0.2);
  shake = 5;
  dust(S.dir > 0 ? 0.66 : 0.34, 10);
  Sound.drum(0, 0.55); Sound.noise(0.12, 0.25, 300);
}
function lean(d) {
  if (state !== "ride" || S.count > 0) return;
  S.om += d * TAP;
  const el = $(d < 0 ? "sl" : "sr");
  el.classList.add("hit"); setTimeout(() => el.classList.remove("hit"), 110);
  Sound.noise(0.06, 0.12, 2200);
}
function tick(dt) {
  shake *= Math.exp(-dt * 9); flash = Math.max(0, flash - dt * 2);
  for (const p of parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; p.l -= dt; }
  parts = parts.filter((p) => p.l > 0);
  if (state === "ride") {
    if (S.count > 0) { S.count -= dt; if (S.count <= 0) { S.next = 0.25; Sound.tone(700, 0.25, 0.2, "square"); } return; }
    const h = HORSES[horse];
    S.t += dt; S.buck = Math.min(1, S.buck + dt / Math.min(0.62, h.period * 0.9));
    S.next -= dt; if (S.next <= 0) nextBuck();
    if (S.pushT > 0) { S.om += (S.push * dt) / 0.16; S.pushT -= dt; }
    S.om += (h.topple * S.lean - 1.5 * S.om) * dt;
    S.lean += S.om * dt;
    S.steady += Math.max(0, 1 - Math.abs(S.lean) / FALL) * dt;
    if (Math.abs(S.lean) >= FALL) end(false);
    else if (S.t >= GOAL) { S.t = GOAL; end(true); }
  } else if (state === "over") {
    S.endT += dt; S.buck = Math.min(1, S.buck + dt * 1.4);
    if (S.fly) { const f = S.fly; f.vy += 1000 * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.a += f.va * dt;
      if (f.y > f.floor) { f.y = f.floor; if (!f.hit) { f.hit = 1; shake = 14; dust(f.x / W, 26); Sound.drum(0, 0.8); Sound.noise(0.35, 0.4, 250); } f.vx *= 0.9; f.vy = 0; f.va *= 0.8; } }
    if (S.endT > 1.15 && $("result").hidden) showResult();
  }
}
function end(won) {
  state = "over"; S.won = won; S.score = Math.round(40 + horse * 2.5 + (S.steady / S.t) * 50);
  if (won) { flash = 1; [0, 0.02].forEach((a) => Sound.tone(440 + a * 900, 0.9, 0.22, "sawtooth", 0, a)); Sound.noise(2.2, 0.35, 1200, 0.1); }
  else { S.fly = { x: 0, y: 0, vx: Math.sign(S.lean) * 190, vy: -430, a: S.lean, va: Math.sign(S.lean) * 7, init: 0 }; Sound.noise(1, 0.22, 600); }
}
function showResult() {
  Sound.stop();
  const t = Math.floor(S.t * 10) / 10, h = HORSES[horse], last = horse === HORSES.length - 1;
  $("clock").hidden = $("sides").hidden = true; $("result").hidden = false;
  $("rHorse").textContent = h.name; $("rTime").textContent = t.toFixed(1);
  $("rLine").textContent = S.won ? (last ? "You rode them all." : "You held on.") : t < 5 ? "“You can’t even last five seconds.”" : "“Get your mind right.”";
  $("rScore").textContent = S.won ? "Judges’ score: " + S.score + " out of 100" : "The horn sounds at 8.0.";
  if (S.won) { unlocked = Math.max(unlocked, Math.min(horse + 1, HORSES.length - 1)); Saved.set({ unlocked }); }
  $("again").textContent = S.won ? (last ? "Ride again" : "Next horse: " + HORSES[horse + 1].name) : "Ride again";
  $("again").onclick = () => { if (S.won && !last) horse++; begin(); };
  const beaten = horse + (S.won ? 1 : 0);
  $("dots").innerHTML = HORSES.map((_, i) => `<i class="${i < beaten ? "on" : ""}"></i>`).join("");
  $("dots").setAttribute("aria-label", beaten + " of 5 horses beaten");
  $("share").onclick = () => shareScore(S.won ? `I held on for 8 seconds and scored ${S.score} on ${h.name}. Beat me.` : `I lasted ${t.toFixed(1)} seconds on ${h.name}. Can you hold on for 8?`);
  $("again").focus({ preventScroll: true });
}
function begin() {
  Sound.start(); countPlay(); newRide(); state = "ride";
  $("menu").hidden = $("result").hidden = true; $("clock").hidden = $("sides").hidden = false;
  $("horseName").textContent = HORSES[horse].name;
  const bass = [82, 82, 98, 82, 110, 98, 82, 73];
  Sound.loop(230, (b) => { Sound.tone(bass[b % 8], 0.2, 0.17, "sawtooth"); if (b % 2) Sound.noise(0.04, 0.09, 5000); if (b % 4 === 0) Sound.drum(0, 0.28); });
}
function dust(fx, n) {
  const g = H * 0.79;
  for (let i = 0; i < n; i++) parts.push({ x: fx * W + (Math.random() - 0.5) * 60, y: g, vx: (Math.random() - 0.5) * 220, vy: -Math.random() * 170, l: 0.4 + Math.random() * 0.5, r: 3 + Math.random() * 9 });
}

function draw() {
  cx.setTransform(D, 0, 0, D, 0, 0);
  const g = H * 0.79, sx = (Math.random() - 0.5) * shake, sy = (Math.random() - 0.5) * shake;
  const bs = Math.max(H / 941, W / 1672) * 1.04, bw = 1672 * bs, bh = 941 * bs;
  cx.drawImage(art.arena, (W - bw) / 2 + sx - (S.lean || 0) * 14, (H - bh) / 2 + sy, bw, bh);
  if (!S.buck && S.buck !== 0) return;
  const k = Math.min(W * 0.98, H * 0.52) / 768, b = Math.sin(Math.PI * S.buck), kickPose = S.pose === 0;
  // Front-kick pose pivots on the front hooves; the rear pose pivots on the back hooves.
  const P = kickPose ? { im: "horse_", px: 620, py: 492, sx: 388, sy: 176, strap: 0 } : { im: "horse2_", px: 272, py: 487, sx: 372, sy: 190, strap: -0.26 };
  const rot = kickPose ? 0.05 + b * 0.2 : -b * 0.17 + 0.05, lift = b * 26 * k * 2;
  const ox = W / 2 + (P.px - 392) * k + sx, oy = g - lift * 0.45 + sy;
  cx.fillStyle = "rgba(20,8,2,.42)"; cx.beginPath(); cx.ellipse(W / 2, g + 4, 250 * k * (1 - b * 0.15), 20 * k, 0, 0, 7); cx.fill();
  const dx = (P.sx - P.px) * k, dy = (P.sy - P.py) * k, c = Math.cos(rot), s = Math.sin(rot);
  const seatX = ox + dx * c - dy * s, seatY = oy + dx * s + dy * c, rs = k * 0.68;
  const rider = (im, x, y, a) => { cx.save(); cx.translate(x, y); cx.rotate(a); cx.scale(rs, rs); cx.drawImage(im, -235, -412); cx.restore(); };
  if (S.fly && !S.fly.init) { S.fly.init = 1; S.fly.x = seatX; S.fly.y = seatY - 40; S.fly.floor = g + 34; }
  const a = S.lean * 0.95 + rot * 0.25;
  if (!S.fly) rider(art.rider, seatX, seatY, a);
  cx.save(); cx.translate(ox, oy); cx.rotate(rot); cx.scale(k, k); cx.drawImage(art[P.im + horse], -P.px, -P.py); cx.restore();
  if (!S.fly) rider(art.rider_front, seatX, seatY, a); else rider(art.rider, S.fly.x, S.fly.y, S.fly.a);
  for (const p of parts) { cx.globalAlpha = Math.min(0.75, p.l * 1.6); cx.fillStyle = "#d59a4a"; cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 7); cx.fill(); }
  cx.globalAlpha = 1;
  if (state === "ride") {
    $("time").textContent = S.count > 0 ? (S.count > 1.05 ? "Ready" : S.count > 0.5 ? "Set" : "Hold on") : (Math.floor(S.t * 10) / 10).toFixed(1);
    // balance bar
    const y = H - 116, x0 = W * 0.12, w = W * 0.76, m = x0 + w / 2 + clamp(S.lean / FALL, -1, 1) * (w / 2);
    const danger = Math.abs(S.lean) > FALL * 0.55;
    cx.fillStyle = "rgba(11,9,8,.8)"; cx.beginPath(); cx.roundRect(x0 - 6, y - 12, w + 12, 24, 12); cx.fill();
    cx.fillStyle = "#e03c2f"; cx.beginPath(); cx.roundRect(x0, y - 6, w * 0.2, 12, 6); cx.roundRect(x0 + w * 0.8, y - 6, w * 0.2, 12, 6); cx.fill();
    cx.fillStyle = "#f6ead2"; cx.fillRect(x0 + w / 2 - 1.5, y - 8, 3, 16);
    cx.fillStyle = danger ? "#ff8a70" : "#fff"; cx.beginPath(); cx.arc(m, y, 13, 0, 7); cx.fill(); cx.lineWidth = 3; cx.strokeStyle = "#0b0908"; cx.stroke();
  }
  if (flash > 0) { cx.fillStyle = `rgba(255,240,210,${flash * 0.7})`; cx.fillRect(0, 0, W, H); }
}

let last = 0, acc = 0;
function frame(ts) {
  acc += Math.min(0.1, (ts - last) / 1000 || 0); last = ts;
  while (acc >= 1 / 120) { if (!window.__manual) tick(1 / 120); acc -= 1 / 120; }
  draw(); requestAnimationFrame(frame);
}
$("back").innerHTML = ICONS.back; wireMute($("mute"));
$("stage").addEventListener("pointerdown", (e) => {
  if (state !== "ride" || e.target.closest(".top")) return;
  e.preventDefault(); const r = cv.getBoundingClientRect(); lean(e.clientX - r.left < r.width / 2 ? -1 : 1);
});
addEventListener("keydown", (e) => { if (e.repeat) return; if (e.key === "ArrowLeft" || e.key === "a") lean(-1); if (e.key === "ArrowRight" || e.key === "d") lean(1); });
addEventListener("contextmenu", (e) => e.preventDefault());
loadArt(["arena", "rider", "rider_front", ...HORSES.flatMap((_, i) => ["horse_" + i, "horse2_" + i])]).then((a) => {
  art = a; newRide(); fitCanvas(cv, (w, h, d) => { W = w; H = h; D = d; });
  horse = unlocked = savedLevel(Saved.get().unlocked, HORSES.length);
  menuButtons(horse, "Ride", "Ride " + HORSES[horse].name, begin, () => { horse = unlocked = 0; Saved.set({}); }); requestAnimationFrame(frame);
}).catch(() => { $("go").textContent = "Could not load. Refresh the page."; });
window.__g = { tick, begin, lean, get S() { return S; }, get state() { return state; }, set horse(v) { horse = v; }, HORSES };
