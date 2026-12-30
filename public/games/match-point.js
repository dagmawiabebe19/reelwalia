/* Match Point: timing plus aim. Metres: x across the court, y from your baseline (0) to hers (23.8), z up. */
const LEN = 23.8, NET = 11.9, HALF = 4.12, SZ = 1.75;
const RIVALS = [
  { key: "green", name: "Lena", round: "First round", spd: 3.9, react: 0.34, pace: 1.32, wide: 2.2, err: 0.09, drop: 0, serve: "me", games: 1,
    text: "You did not sleep. Your phone is off. The only thing you can control tonight is where the ball goes.", tip: "Swing as the ring closes on the ball. Swipe left, straight or right to aim." },
  { key: "yellow", name: "Imani", round: "Second round", spd: 4.4, react: 0.3, pace: 1.2, wide: 2.6, err: 0.06, drop: 0.04, serve: "her", games: 1,
    text: "Imani hits hard and never says sorry. After last night, that is almost a relief.", tip: "Long swipes land deep. Short swipes drop the ball just over the net." },
  { key: "purple", name: "Tess", round: "Quarterfinal", spd: 4.9, react: 0.28, pace: 1.16, wide: 2.9, err: 0.045, drop: 0.18, serve: "me", games: 1,
    text: "Tess heard what happened at the party. Everyone has. She smiles at you across the net.", tip: "Move her to one side, then hit to the other." },
  { key: "black", name: "Blake", round: "Semifinal", spd: 6.0, react: 0.22, pace: 0.96, wide: 3.1, err: 0.035, drop: 0.08, serve: "her", games: 1,
    text: "Your hands are warm. They have been warm since that night. Keep them closed.", tip: "Swipe straighter when your timing is off. The lines are only safe with a perfect swing." },
  { key: "ashley", name: "Ashley", round: "The final", spd: 6.5, react: 0.2, pace: 0.92, wide: 3.2, err: 0.03, drop: 0.12, serve: "me", games: 2,
    text: "Your teammate. Your friend. She kissed him while you were in the next room. First to two games.", tip: "This is what you saved the light for." },
];
let art, W = 390, H = 780, D = 1, state = "menu", lvl = 0, lights = 3, startLights = 3, used = 0, M = null, B = null, me, op, parts = [], trail = [], marks = [], flash = 0, shake = 0, slow = 1, clockT = 0, wait = 0, waitFn = null, sw = null, streak = 0;
const cv = $("cv"), cx = cv.getContext("2d");
const rnd = (a, b) => a + Math.random() * (b - a);

/* ---- match ---- */
const PT = ["0", "15", "30", "40"];
function newMatch() {
  M = { R: RIVALS[lvl], p: [0, 0], g: [0, 0], server: RIVALS[lvl].serve === "me" ? 0 : 1, rally: 0, best: 0, perfect: 0, winners: 0 };
  startLights = lights; streak = 0; reset(); board();
}
function reset() {
  me = { x: 0.6, y: -0.6, tx: 0.6, ty: -0.6, pose: "ready", pt: 0, spd: 5.5 }; op = { x: -0.4, y: LEN + 0.5, tx: -0.4, ty: LEN + 0.5, pose: "ready", pt: 0 };
  B = null; trail = []; marks = []; M.rally = 0; M.armed = false; slow = 1;
}
const matchPoint = (i) => M.g[i] === M.R.games - 1 && M.p[i] >= 3 && M.p[i] > M.p[1 - i];
function label(i) { const [a, b] = [M.p[i], M.p[1 - i]]; return a >= 3 && b >= 3 ? (a > b ? "Ad" : "40") : PT[Math.min(3, a)]; }
function board() {
  $("n2").textContent = M.R.name; for (const i of [0, 1]) { $("s" + (i + 1)).textContent = (M.R.games > 1 ? M.g[i] + "  " : "") + label(i); $("n" + (i + 1)).className = M.server === i ? "sv" : ""; }
  const b = $("light"); b.disabled = !lights && !M.armed; b.className = "light" + (M.armed ? " on" : "");
  b.innerHTML = (M.armed ? "Light ready" : "Use light") + [0, 1, 2].map((i) => `<svg viewBox="0 0 24 24" class="${i < lights ? "on" : ""}"><path d="M12 21S3 15 3 8.500A4.700 4.700 0 0112 6a4.700 4.700 0 019 2.500C21 15 12 21 12 21z"/></svg>`).join("");
  b.setAttribute("aria-label", `Use light. ${lights} left`);
}
const later = (s, fn) => { wait = s; waitFn = fn; };
function call(t, ms = 900, sub = "", pink) { const c = $("call"); c.innerHTML = t + (sub ? `<small>${sub}</small>` : ""); c.className = "call" + (pink ? " pink" : ""); c.hidden = false; clearTimeout(clockT); clockT = setTimeout(() => (c.hidden = true), ms); }
function point() {
  reset(); board();
  const mp = matchPoint(0) ? 0 : matchPoint(1) ? 1 : -1;
  if (mp >= 0) { call("Match point", 1300, mp ? M.R.name + "’s" : "Yours", !mp); Sound.drum(0, 0.6); Sound.drum(0.25, 0.4); }
  else if (M.p[0] >= 3 && M.p[0] === M.p[1]) call("Deuce", 1000);
  else if (!M.p[0] && !M.p[1]) call(M.server ? M.R.name + " serves" : "You serve", 1100, M.server ? "" : "Swipe up as the ring closes");
  later(mp >= 0 ? 1.4 : 1.1, serve);
}
function serve() {
  if (M.server === 0) { me.x = me.tx = 0.6; me.pose = "serve"; me.pt = 9; B = { mode: "toss", t: 0, T: 1.05, x: 0.95, y: -0.2, z: 1.2, by: 1, tc: 1.05 }; }
  else { op.x = op.tx = -0.4; op.pose = "serve"; op.pt = 0.75; B = { mode: "optoss", t: 0, T: 0.8, x: -0.6, y: LEN - 0.2, z: 1.6 }; }
}
// Fly from the ball's position to (x, y) in T seconds, bounce, and be hit `after` seconds later.
function fly(by, x, y, T, o = {}) {
  const v = { x: (x - B.x) / T, y: (y - B.y) / T }, k = o.keep ?? 0.72, after = o.after ?? 0.46, hx = x + v.x * k * after, hy = y + v.y * k * after;
  B = { mode: "fly", by, t: 0, T, x0: B.x, y0: B.y, z0: B.z, x: B.x, y: B.y, z: B.z, lx: x, ly: y, v, k, after, hx, hy, tc: T + after, light: o.light, out: Math.abs(x) > HALF + 0.06 || (by === 0 ? y > LEN + 0.06 : y < -0.06), net: o.net, bounced: false, q: o.q };
  M.rally++; M.best = Math.max(M.best, M.rally); trail = [];
}
function meHit(ax, power, e) {
  const q = e < 0.07 ? 2 : e < 0.16 ? 1 : 0, light = M.armed, str = B.stretch || 0, isServe = B.mode === "toss";
  if (q === 2) { M.perfect++; streak++; } else streak = 0;
  if (light) { M.armed = false; used++; flash = 1; shake = 14; slow = 0.55; setTimeout(() => (slow = 1), 420); burst(B.x, B.y, B.z, 50, "#ff8cc4"); [523, 784, 1047, 1568].forEach((f, i) => Sound.tone(f, 0.9, 0.16, "sawtooth", f * 1.01, i * 0.05)); Sound.noise(0.9, 0.35, 2600); }
  const sp = [1.5, 0.6, 0.1][q] * (1 + str * 0.6);
  let x = ax * 4.15 + rnd(-sp, sp), y;
  if (isServe) { x = clamp(x, -3.4, 3.4); y = NET + 5.6 + power * 0.6; } else y = power < 0.42 ? NET + 2.7 + rnd(0, sp) : LEN - 1.9 - (1 - power) * 2.4 + rnd(-sp, sp * 0.95);
  if (light) { x = clamp(ax * 3.7, -3.8, 3.8); y = LEN - 2.2; }
  const drop = !isServe && power < 0.42 && !light;
  let T = light ? 0.5 : drop ? 1.02 : [1.2, 1.0, 0.86][q] + (isServe ? -0.08 : 0);
  const side = B.x >= me.x ? "fore" : "back"; me.pose = isServe ? "serve" : side; me.pt = 0.36; me.lock = 0.22;
  fly(0, x, y, T, { light, q, keep: drop ? 0.35 : 0.72, after: drop ? 0.55 : 0.46, net: !light && !isServe && q === 0 && Math.random() < 0.13 + str * 0.2 });
  Sound.noise(0.07, q === 2 ? 0.55 : 0.35, q === 2 ? 1500 : 900); Sound.tone(q === 2 ? 330 : 220, 0.09, 0.3, "triangle", 120);
  if (q === 2) { burst(B.x, B.y, B.z, 12, "#fff6b0"); if (!light) pop("Perfect", B.x, B.y); } else if (q === 0) pop(e.early ? "Early" : "Late", B.x, B.y);
  // she reads the ball after a moment, then runs to where it will be
  op.go = M.R.react * (light ? 2 : 1); op.plan = null; me.home = 0.12;
}
function opPlan() {
  const d = Math.hypot(B.hx - op.x, (B.hy - op.y) * 0.8), time = B.tc - B.t, need = Math.max(0, d - 1.15), can = M.R.spd * time;
  const miss = B.light || need > can; op.plan = { miss, str: clamp(need / Math.max(can, 0.1), 0, 1) };
  const s = B.hx > op.x ? -0.75 : 0.75; op.tx = miss ? op.x + (B.hx - op.x) * 0.72 : B.hx + s; op.ty = miss ? op.y : B.hy + 0.2; op.side = s;
}
function opHit() {
  const R = M.R, s = op.plan.str, mp = matchPoint(0) ? 0.02 : 0; op.pose = "fore"; op.flip = op.side > 0; op.pt = 0.4;
  B.x = B.hx; B.y = B.hy; B.z = 1; const weak = s > 0.72 ? (s - 0.72) * 1.5 : 0;
  let x = rnd(0.5, 1) * R.wide * (Math.random() < 0.72 ? -Math.sign(me.x || 1) : Math.sign(me.x || 1)), y = rnd(1.6, 4.4), T = R.pace * [0.88, 1, 1.05][B.q] * rnd(0.94, 1.08) * (1 + weak * 0.35) * Math.max(0.86, 1 - M.rally * 0.008), o = {};
  if (Math.random() < R.drop && s < 0.6) { y = NET - rnd(3, 3.8); T = 1.12; o = { keep: 0.35, after: 0.62 }; }
  if (Math.random() < R.err + s * s * 0.26 - mp) { if (Math.random() < 0.5) o.net = true; else x = Math.sign(x) * (HALF + rnd(0.25, 0.9)); }
  Sound.noise(0.06, 0.25, 800); Sound.tone(190, 0.08, 0.2, "triangle", 110);
  fly(1, x, y, T, o); chase(); op.go = 0; op.home = 0.15;
}
function chase() { const fore = B.hx - me.x > -0.55; B.fore = fore; me.tx = B.hx + (fore ? -0.95 : 0.95); me.ty = clamp(B.hy - 0.15, -2.6, NET - 1.4); me.home = 0; me.go = 0.16; }
function won(i, why) {
  if (B) B.dead = true; if (M.over) return; M.over = true;
  M.p[i]++; const [a, b] = [M.p[i], M.p[1 - i]]; const game = a >= 4 && a - b >= 2;
  if (i === 0) { if (why !== "Out" && why !== "Net") M.winners++; [523, 659, 784].forEach((f, k) => Sound.tone(f, 0.25, 0.14, "triangle", 0, k * 0.07)); Sound.noise(1.3, 0.2, 1100); } else { Sound.tone(260, 0.4, 0.18, "triangle", 150); Sound.noise(0.8, 0.08, 700); }
  call(why, 1000, "", i === 0); slow = matchPoint(0) || game ? 0.6 : 1;
  later(1.25, () => {
    M.over = false; slow = 1;
    if (game) { M.g[i]++; M.p = [0, 0]; M.server = 1 - M.server; if (M.g[i] >= M.R.games) return finish(i === 0); reset(); board(); call(i ? "Game, " + M.R.name : "Your game", 1200, M.g[0] + " to " + M.g[1]); return later(1.5, point); }
    point();
  });
}
/* ---- swing ---- */
function swing(ax, power, at) {
  if (state !== "play" || !B || B.dead || M.over) return;
  if (!(B.mode === "toss" || (B.mode === "fly" && B.by === 1))) return;
  if (B.swung) return; const d = at - B.tc;
  if (d < -0.42) { if (!B.warn) { B.warn = 1; pop("Wait for the ring", me.x, me.y); } return; }
  const e = new Number(Math.abs(d)); e.early = d < 0; B.swung = { ax, power, e, when: Math.max(B.tc, B.t) };
}
const GRACE = 0.2;
let pops = [];
function pop(t, x, y) { pops.push({ t, x, y, l: 0.8 }); }
function burst(x, y, z, n, c) { for (let i = 0; i < n; i++) parts.push({ x, y, z, vx: rnd(-3, 3), vy: rnd(-2, 3), vz: rnd(0, 4), l: rnd(0.3, 0.8), c }); }

/* ---- simulation ---- */
function move(p, spd, dt) { const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy); p.run = d > 0.12 ? Math.sign(dx) : 0; if (d > 0.01) { const s = Math.min(d, spd * dt); p.x += dx / d * s; p.y += dy / d * s; } p.step = (p.step || 0) + (d > 0.12 ? dt * 9 : 0); }
function tick(dt) {
  flash = Math.max(0, flash - dt * 1.7); shake *= Math.exp(-dt * 8); dt *= slow;
  for (const p of parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vz -= 7 * dt; p.l -= dt; } parts = parts.filter((p) => p.l > 0 && p.z > 0);
  for (const p of pops) p.l -= dt; pops = pops.filter((p) => p.l > 0); for (const m of marks) m.l -= dt; marks = marks.filter((m) => m.l > 0);
  if (state !== "play") return;
  pan = lerp(pan, me.x * 0.42, 1 - Math.exp(-dt * 5));
  if (wait > 0) { wait -= dt; if (wait <= 0 && waitFn) { const f = waitFn; waitFn = null; f(); if (state !== "play") return; } }
  for (const p of [me, op]) { p.pt = Math.max(0, p.pt - dt); if (!p.pt) p.pose = "ready"; }
  if (me.home > 0) { me.home -= dt; if (me.home <= 0) { me.tx = clamp(B && B.by === 0 ? B.lx * 0.12 : 0, -1, 1); me.ty = -0.6; } }
  if (me.go > 0) me.go -= dt; else if (me.pose !== "serve" && !(me.lock > 0)) move(me, me.spd, dt); me.lock = Math.max(0, (me.lock || 0) - dt);
  if (op.home > 0) { op.home -= dt; if (op.home <= 0) { op.tx = 0; op.ty = LEN + 0.5; } }
  if (op.go > 0) { op.go -= dt; if (op.go <= 0 && B && B.mode === "fly" && B.by === 0) opPlan(); } else move(op, M.R.spd, dt);
  if (!B) return; B.t += dt;
  if (B.mode === "optoss") { B.z = 1.6 + Math.sin(Math.min(1, B.t / B.T) * 2.2) * 2; if (B.t >= B.T) { const R = M.R; Sound.noise(0.07, 0.4, 1000); B.z = 2.6; fly(1, rnd(0.5, 1) * 3 * (Math.random() < 0.5 ? -1 : 1), NET - 5.4, R.pace * 0.98, { after: 0.62, keep: 0.95 }); chase(); op.home = 0.3; } return; }
  if (B.mode === "toss") {
    const u = B.t / B.T; B.z = 1.2 + Math.sin(Math.min(1.25, u) * 1.75) * 2.3; B.x = 0.95;
    if (B.swung && B.t >= B.swung.when) { const s = B.swung; B.z = 2.7; meHit(s.ax, s.power, s.e); } else if (B.t > B.tc + 0.3) { B.t = 0; B.warn = 0; }
    return;
  }
  const b = B, t = b.t;
  if (b.net && t >= b.T * ((NET - b.y0) / (b.ly - b.y0)) && !b.dead) { b.dead = true; b.x = lerp(b.x0, b.lx, (NET - b.y0) / (b.ly - b.y0)); b.y = NET + (b.by ? 0.2 : -0.2); b.z = 0.5; Sound.noise(0.18, 0.25, 400); return won(1 - b.by, "Net"); }
  if (b.dead && b.net) { b.z = Math.max(0.08, b.z - dt * 2); return; }
  const g = 9.8, vz = (0.5 * g * b.T * b.T - b.z0 + 0.05) / b.T;
  if (t <= b.T) { b.x = b.x0 + b.v.x * t; b.y = b.y0 + b.v.y * t; b.z = b.z0 + vz * t - 0.5 * g * t * t; }
  else {
    const s = t - b.T, vb = 1.0 / b.after + 0.5 * g * b.after; b.x = b.lx + b.v.x * b.k * s; b.y = b.ly + b.v.y * b.k * s; b.z = Math.max(0.05, vb * s - 0.5 * g * s * s);
    if (!b.bounced) { b.bounced = true; marks.push({ x: b.lx, y: b.ly, l: 1.4 }); Sound.tone(150, 0.06, 0.2, "sine", 90); if (b.out) return won(1 - b.by, "Out"); }
  }
  if (Math.random() < 0.8) trail.push({ x: b.x, y: b.y, z: b.z, l: 1 }); for (const p of trail) p.l -= dt * 4; trail = trail.filter((p) => p.l > 0);
  if (b.light && Math.random() < 0.6) burst(b.x, b.y, b.z, 1, "#ff9ccb");
  if (b.dead) return;
  if (b.by === 0 && t >= b.tc) { if (!op.plan || op.plan.miss) won(0, b.light ? "Light" : M.rally === 1 ? "Ace" : "Winner"); else opHit(); }
  else if (b.by === 1) {
    if (b.swung && t >= b.swung.when) { const d = Math.max(0, Math.hypot(me.tx - me.x, me.ty - me.y)); if (d > 1.6) { b.dead = true; return won(1, "Too far"); } b.stretch = d; meHit(b.swung.ax, b.swung.power, b.swung.e); }
    else if (t > b.tc + GRACE && !b.swung) { b.dead = true; won(1, "Missed"); }
  }
}

/* ---- screens ---- */
function show(id) { for (const s of ["menu", "story", "result"]) $(s).hidden = s !== id; $("board").hidden = $("light").hidden = !!id; if (id) { $("call").hidden = true; Sound.stop(); } }
function menu() {
  const v = Saved.get(); lvl = savedLevel(v.lvl, RIVALS.length); lights = lvl && [0, 1, 2, 3].includes(v.lights) ? v.lights : 3; used = lvl && v.used > 0 ? v.used : 0;
  state = "menu"; show("menu"); menuButtons(lvl, "Start", "Continue: " + RIVALS[lvl].name, () => { Sound.start(); story(); }, () => { lvl = 0; lights = 3; used = 0; Saved.set({}); });
}
function story() { const R = RIVALS[lvl]; state = "story"; newMatch(); show("story"); $("sWhen").textContent = R.round; $("sName").textContent = "You vs " + R.name; $("sText").textContent = R.text; $("sTip").textContent = R.tip; $("play").focus({ preventScroll: true }); }
function begin() {
  Sound.start(); countPlay(); newMatch(); state = "play"; show(); waitFn = null; point();
  const ch = [[110, 220, 262], [87, 175, 220], [131, 262, 330], [98, 196, 247]];
  Sound.loop(250, (b) => { const c = ch[(b >> 4) % 4], hot = M && (matchPoint(0) || matchPoint(1)); if (b % 4 === 0) Sound.drum(0, hot ? 0.34 : 0.2); if (hot && b % 4 === 1) Sound.drum(0, 0.22); if (b % 8 === 0) Sound.tone(c[0], 1.6, 0.09, "sawtooth"); if (!hot && b % 2) Sound.tone(c[1 + ((b >> 1) % 2)] * 2, 0.22, 0.035, "triangle"); });
}
function finish(ok) {
  state = "result"; show("result"); const last = lvl === RIVALS.length - 1, R = M.R; let n = ok && last;
  if (ok) Saved.set(last ? {} : { lvl: lvl + 1, lights, used });
  $("rName").textContent = ok ? (last ? "Game, set, match" : "You beat " + R.name) : R.name + " wins";
  $("line").textContent = ok ? (last ? (lights === 3 ? "You beat her without the light. No one will ever know." : used <= 3 && "They saw something flash. They will argue about what it was.") : lights < startLights ? "Someone in the stands stopped clapping. They were looking at your hands." : "Your hands stayed closed.") : lvl === 4 ? "She walks to the net and waits for you to look at her." : "Breathe. Go again.";
  $("rText").textContent = `Longest rally ${M.best}. Perfect swings ${M.perfect}.` + (ok && !last ? ` Light left: ${lights} of 3.` : "");
  $("next").textContent = ok ? (last ? "Play again" : "Next: " + RIVALS[lvl + 1].name) : "Try again";
  $("next").onclick = () => { if (ok) { if (last) { lvl = 0; lights = 3; used = 0; } else lvl++; story(); } else { used -= startLights - lights; lights = startLights; begin(); } };
  $("share").onclick = () => shareScore(n ? (lights === 3 ? "I won Match Point without using the light once. Can you?" : `I beat Ashley at match point with ${lights} of 3 lights left. Can you?`) : ok ? `I beat ${R.name} with ${M.perfect} perfect swings. Your serve.` : `${R.name} beat me after a ${M.best}-shot rally. Think you can take her?`);
  $("next").focus({ preventScroll: true });
}

/* ---- drawing ---- */
const CAMY = -22;
let pan = 0;
function draw() {
  cx.setTransform(D, 0, 0, D, 0, 0); if (!M) return;
  const f = (W * 0.9 * -CAMY) / (HALF * 2), hor = -H * 0.03, camH = (H * 0.8 - hor) * -CAMY / f, sx = rnd(-0.5, 0.5) * shake, sy = rnd(-0.5, 0.5) * shake;
  const X = (x, y) => W / 2 + ((x - pan) * f) / (y - CAMY) + sx, Y = (y, z = 0) => hor + ((camH - z) * f) / (y - CAMY) + sy;
  const im = art.bg_campus, gy = Y(LEN + 5.2), s = Math.max((W * 1.12) / 938, gy / 700, (H - gy) / 839), bw = 938 * s; cx.drawImage(im, (W - bw) / 2 - pan * 6, gy - 838 * s, bw, 1677 * s);
  // court
  const quad = (x0, y0, x1, y1, c) => { cx.fillStyle = c; cx.beginPath(); cx.moveTo(X(x0, y0), Y(y0)); cx.lineTo(X(x1, y0), Y(y0)); cx.lineTo(X(x1, y1), Y(y1)); cx.lineTo(X(x0, y1), Y(y1)); cx.fill(); };
  quad(-HALF, 0, HALF, LEN, "rgba(64,104,232,.5)");
  const ln = (x0, y0, x1, y1) => { const w = 0.05; x0 === x1 ? quad(x0 - w, y0, x1 + w, y1, "#eef3ff") : quad(x0, y0 - w * 1.6, x1, y0 + w * 1.6, "#eef3ff"); };
  ln(-HALF, 0, HALF, 0); ln(-HALF, LEN, HALF, LEN); ln(-HALF, 0, -HALF, LEN); ln(HALF, 0, HALF, LEN); ln(-HALF, NET - 6.4, HALF, NET - 6.4); ln(-HALF, NET + 6.4, HALF, NET + 6.4); ln(0, NET - 6.4, 0, NET + 6.4);
  for (const m of marks) { cx.globalAlpha = clamp(m.l, 0, 0.7); cx.fillStyle = "#dcf24a"; cx.beginPath(); cx.ellipse(X(m.x, m.y), Y(m.y), 0.2 * f / (m.y - CAMY), 0.09 * f / (m.y - CAMY), 0, 0, 7); cx.fill(); cx.globalAlpha = 1; }
  const player = (p, key, img, scale, flip) => {
    const o = SPR[key], fr = o[p.f], k = (SZ * scale * f) / (p.y - CAMY) / o.h, x = X(p.x, p.y), y = Y(p.y), hop = p.run && !p.pt ? Math.abs(Math.sin(p.step)) * 0.07 * f / (p.y - CAMY) : 0;
    cx.fillStyle = "rgba(3,6,26,.4)"; cx.beginPath(); cx.ellipse(x, y, o.h * k * 0.3, o.h * k * 0.07, 0, 0, 7); cx.fill();
    cx.save(); cx.translate(x, y - hop); if (flip) cx.scale(-1, 1); cx.drawImage(img, fr[0], 0, fr[1], fr[2], -fr[3] * k, -fr[2] * k, fr[1] * k, fr[2] * k); cx.restore();
  };
  op.f = op.pt ? op.pose : op.run ? "run" : "ready"; player(op, M.R.key, art["p_" + M.R.key], 2.05, op.pt ? op.pose === "fore" && op.flip : op.run > 0);
  const ballFar = B && B.y > NET; if (ballFar) ball(X, Y, f);
  // net
  const n0 = X(-5.2, NET), n1 = X(5.2, NET), nb = Y(NET), nt = Y(NET, 1.05); cx.fillStyle = "rgba(6,10,34,.55)"; cx.fillRect(n0, nt, n1 - n0, nb - nt);
  cx.strokeStyle = "rgba(200,212,255,.28)"; cx.lineWidth = 1; cx.beginPath(); for (let x = n0; x <= n1; x += 5) { cx.moveTo(x, nt); cx.lineTo(x, nb); } for (let y = nt; y < nb; y += 5) { cx.moveTo(n0, y); cx.lineTo(n1, y); } cx.stroke();
  cx.fillStyle = "#fff"; cx.fillRect(n0, nt - 2, n1 - n0, 4); cx.fillStyle = "#1a2350"; cx.fillRect(n0 - 3, nt - 4, 5, nb - nt + 5); cx.fillRect(n1 - 2, nt - 4, 5, nb - nt + 5);
  if (M.armed) { const x = X(me.x, me.y), y = Y(me.y, 1.6), g = cx.createRadialGradient(x, y, 4, x, y, W * 0.24); g.addColorStop(0, `rgba(255,120,190,${0.55 + 0.15 * Math.sin(performance.now() / 90)})`); g.addColorStop(1, "rgba(255,80,170,0)"); cx.fillStyle = g; cx.fillRect(0, y - W * 0.25, W, W * 0.5); }
  me.f = me.pt ? me.pose : me.run ? (me.run > 0 ? "runR" : "runL") : "ready"; player(me, "maya", art.p_maya, 1.85, false);
  if (B && !ballFar) ball(X, Y, f);
  for (const p of parts) { cx.globalAlpha = clamp(p.l * 2, 0, 1); cx.fillStyle = p.c; cx.beginPath(); cx.arc(X(p.x, p.y), Y(p.y, p.z), 0.07 * f / (p.y - CAMY) + 0.8, 0, 7); cx.fill(); } cx.globalAlpha = 1;
  cx.font = "800 26px 'Barlow Condensed', sans-serif"; cx.textAlign = "center"; cx.lineWidth = 5; cx.strokeStyle = "#080c22"; cx.lineJoin = "round";
  for (const p of pops) { const x = clamp(X(p.x, p.y), 70, W - 70), y = Math.min(H - 110, Y(p.y, 4)) - (0.8 - p.l) * 34; cx.globalAlpha = clamp(p.l * 3, 0, 1); cx.strokeText(p.t, x, y); cx.fillStyle = p.t === "Perfect" ? "#ffe27a" : "#fff"; cx.fillText(p.t, x, y); } cx.globalAlpha = 1;
  if (flash > 0) { cx.fillStyle = `rgba(255,190,225,${flash * 0.75})`; cx.fillRect(0, 0, W, H); }
}
function ball(X, Y, f) {
  const b = B, k = f / (b.y - CAMY), x = X(b.x, b.y), y = Y(b.y, b.z), r = Math.max(4, 0.13 * k), c = b.light ? "#ff7dbb" : "#dcf24a";
  cx.fillStyle = "rgba(3,6,26,.5)"; cx.beginPath(); cx.ellipse(x, Y(b.y), r * 1.1, r * 0.45, 0, 0, 7); cx.fill();
  for (const p of trail) { cx.globalAlpha = p.l * (b.light ? 0.7 : 0.3); cx.fillStyle = c; cx.beginPath(); cx.arc(X(p.x, p.y), Y(p.y, p.z), r * (b.light ? 1.5 : 0.8) * p.l, 0, 7); cx.fill(); } cx.globalAlpha = 1;
  cx.fillStyle = b.light ? "#fff" : c; cx.strokeStyle = b.light ? "#ff5fa8" : "#4b5a00"; cx.lineWidth = b.light ? 4 : 1.5; cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fill(); cx.stroke();
  // timing ring closes on the place the ball will be struck
  if (b.dead || M.over || !(b.mode === "toss" || (b.mode === "fly" && b.by === 1))) return;
  const left = b.tc - b.t; if (left > 0.85 || left < -GRACE) return;
  const serve = b.mode === "toss", hx = serve ? X(0.95, -0.2) : X(b.hx, b.hy), hy = serve ? Y(-0.2, 2.9) : Y(b.hy, 1), near = Math.abs(left) < 0.075, R0 = 17;
  cx.lineWidth = 3; cx.strokeStyle = "rgba(255,255,255,.85)"; cx.beginPath(); cx.arc(hx, hy, R0, 0, 7); cx.stroke();
  cx.lineWidth = near ? 7 : 4; cx.strokeStyle = near ? "#ffe27a" : M.armed ? "#ff7dbb" : "#dcf24a"; cx.beginPath(); cx.arc(hx, hy, R0 + Math.max(0, left) * 95, 0, 7); cx.stroke();
}

/* ---- input ---- */
const stage = $("stage");
function arm() { if (state !== "play" || M.over || (!lights && !M.armed)) return; M.armed = !M.armed; lights += M.armed ? -1 : 1; if (M.armed) { Sound.tone(440, 0.7, 0.14, "sawtooth", 880); } board(); }
stage.addEventListener("pointerdown", (e) => { if (state !== "play" || e.target.closest(".top")) return; e.preventDefault(); if (e.target.closest("#light")) return arm(); if (sw) return; sw = { id: e.pointerId, x: e.clientX, y: e.clientY, at: null, B }; });
const release = () => { if (!sw) return; const s = sw; sw = null; if (s.at === null || s.B !== B) return; const dx = s.lx - s.x, dy = s.y - s.ly, len = Math.hypot(dx, dy); swing(clamp(Math.atan2(dx, Math.max(10, dy)) / 0.85, -1.12, 1.12), clamp(len / (H * 0.17), 0.2, 1), s.at); };
stage.addEventListener("pointermove", (e) => {
  if (!sw || e.pointerId !== sw.id) return; sw.lx = e.clientX; sw.ly = e.clientY;
  if (sw.B !== B) { sw.B = B; sw.x = e.clientX; sw.y = e.clientY; sw.at = null; }
  if (sw.at === null && Math.hypot(sw.lx - sw.x, sw.ly - sw.y) > 14) { sw.at = B ? B.t : 0; const me2 = sw; setTimeout(() => sw === me2 && release(), 130); }
});
stage.addEventListener("pointerup", (e) => { if (sw && e.pointerId === sw.id) { if (sw.at !== null) { sw.lx = e.clientX; sw.ly = e.clientY; } release(); } });
stage.addEventListener("pointercancel", () => (sw = null));
addEventListener("keydown", (e) => { if (state !== "play" || e.repeat) return; const a = { ArrowLeft: -0.8, ArrowUp: 0, ArrowRight: 0.8 }[e.key]; if (a !== undefined && B) { e.preventDefault(); swing(a, e.shiftKey ? 0.3 : 0.95, B.t); } if (e.key === "l") arm(); });
addEventListener("contextmenu", (e) => e.preventDefault());

$("back").innerHTML = ICONS.back; wireMute($("mute"));
$("back").onclick = () => { if (state === "menu") location.href = "/games"; else menu(); };
$("play").onclick = begin;
$("light").addEventListener("click", (e) => { if (e.detail === 0) arm(); });

let last = 0, acc = 0;
function frame(ts) { acc += Math.min(0.1, (ts - last) / 1000 || 0); last = ts; while (acc >= 1 / 120) { if (!window.__manual) tick(1 / 120); acc -= 1 / 120; } if (state !== "menu") draw(); requestAnimationFrame(frame); }
loadArt(["bg_campus", "p_maya", ...RIVALS.map((r) => "p_" + r.key)]).then((a) => { art = a; newMatch(); fitCanvas(cv, (w, h, d) => { W = w; H = h; D = d; }); menu(); requestAnimationFrame(frame); }).catch(() => { $("go").textContent = "Could not load. Refresh the page."; });
window.__g = { tick, begin, story, swing, arm, RIVALS, get B() { return B; }, get M() { return M; }, get me() { return me; }, get op() { return op; }, get state() { return state; }, get lvl() { return lvl; }, set lvl(v) { lvl = v; }, get lights() { return lights; }, set lights(v) { lights = v; } };
