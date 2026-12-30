/* Ride, Tatek: a chase-view horse race. World units are metres: x across the road (0 = centre), pos along it. */
const ROAD = 5.6, CAM_BACK = 6, WALK = 13.5, GALLOP = 18.6, G = 11, JUMP_V = 4.5;
const OBST = { log: { w: 2.9, h: 0.75 }, wall: { w: 3.3, h: 0.95 }, rock: { w: 2.3, h: 9, draw: 1.5 } };
const RIDERS = [["red", "Gojjam", "#d2301f"], ["blue", "Semien", "#4f74e0"], ["green", "Wollo", "#43a854"], ["purple", "Tigray", "#a55cc9"], ["gold", "Begemder", "#f0c02a"]];
// pace: the leader's average speed. need: the place you must reach to ride on.
const RACES = [
  { name: "The Plains of Qwara", when: "Race one", bg: "bg_low", g: "g_high", side: ["acacia", "acacia", "hut", "crowd"], len: 720, pace: 15.6, gap: 46, need: 3, bend: 0.5,
    text: "Home ground. Five riders from five provinces have come to see whether the horse is as good as the stories.", tip: "Slide your thumb to steer. Hold Gallop to race, let go so Tatek can breathe." },
  { name: "The Shore of Lake Tana", when: "Race two", bg: "bg_lake", g: "g_green", side: ["juniper", "hut", "acacia", "crowd"], len: 820, pace: 16.25, gap: 40, need: 3, bend: 0.9,
    text: "The road bends with the water. The other riders know it better than you do.", tip: "Tuck in close behind another rider. Out of the wind, Tatek gets his breath back faster." },
  { name: "The Hills of Gojjam", when: "Race three", bg: "bg_low", flip: 1, g: "g_green", side: ["juniper", "juniper", "crowd", "hut"], len: 900, pace: 16.75, gap: 35, need: 3, bend: 1.1,
    text: "Farm walls cross the road here, and no one is going to open a gate for you.", tip: "A clean jump gives a short burst of speed. Boulders are too high, so go round." },
  { name: "The Simien Heights", when: "Race four", bg: "bg_semien", g: "g_high", side: ["lobelia", "lobelia", "juniper", "rock"], len: 980, pace: 16.9, gap: 31, need: 3, bend: 1.4,
    text: "Thin air, loose stone and a long way down. Most horses slow here. Tatek does not.", tip: "Save half your breath for the last stretch." },
  { name: "The Gates of Gondar", when: "The last race", bg: "bg_gondar", g: "g_green", side: ["crowd", "banner", "juniper", "crowd"], len: 1080, pace: 17.25, gap: 29, need: 1, bend: 1.2,
    text: "The whole city has come out to the walls. Second place will not be remembered.", tip: "Only first place wins today." },
];
const PERKS = [
  { id: "fast", name: "Longer stride", text: "Tatek gallops 3% faster." },
  { id: "wind", name: "Deep lungs", text: "Tatek can gallop 18% longer." },
  { id: "rest", name: "Quick recovery", text: "He gets his breath back 20% faster." },
  { id: "leap", name: "Mountain legs", text: "Bigger speed burst after every clean jump." },
  { id: "tough", name: "Sure feet", text: "Lose less speed when you hit something." },
];
let art, W = 390, H = 780, D = 1, state = "menu", race = 0, best = [], perks = {}, S = null, from = "menu";
let hold = new Set(), keys = {}, ptr = new Map(), parts = [], shake = 0, flash = 0, avg = {};
const cv = $("cv"), cx = cv.getContext("2d");
const has = (id) => perks[id] || 0;
const ord = (n) => n + (["", "st", "nd", "rd"][n] || "th");

function setup() {
  const R = RACES[race];
  S = { R, t: 0, count: 3, pos: 0, x: 0, tx: 0, vx: 0, v: 0, wind: 100, spent: false, y: 0, vy: 0, air: false, boost: 0, hurt: 0, stride: 0, ob: [], side: [], riv: [], done: false, place: 6, clean: 0, hits: 0, tuck: false, endT: 0, finT: 0, clearing: null };
  // Obstacles: always leave a lane open, or make the whole row jumpable.
  let z = 70, lastFull = 0;
  while (z < R.len - 45) {
    const kind = Math.random(), row = [];
    if (race > 1 && kind < 0.24 && !lastFull) { for (const x of [-4.2, -1.4, 1.4, 4.2]) row.push({ k: "wall", x }); lastFull = 1; }
    else {
      lastFull = 0;
      const n = race > 0 && Math.random() < 0.55 ? 2 : 1, xs = [-3.7, 0, 3.7].sort(() => Math.random() - 0.5).slice(0, n);
      for (const x of xs) row.push({ k: Math.random() < 0.38 ? "rock" : Math.random() < 0.6 ? "log" : "wall", x: x + (Math.random() - 0.5) * 0.8 });
    }
    row.forEach((o) => S.ob.push({ ...o, z, hit: 0 }));
    z += R.gap * (0.8 + Math.random() * 0.45);
  }
  for (let q = 8; q < R.len + 150; q += 7 + Math.random() * 6) for (const s of [-1, 1]) if (Math.random() < 0.8) {
    const k = R.side[(Math.random() * R.side.length) | 0];
    S.side.push({ k, z: q + Math.random() * 4, x: s * (k === "crowd" || k === "banner" ? 7.8 + Math.random() * 1.5 : 10 + Math.random() * 11), f: Math.random() < 0.5 && k !== "banner" });
  }
  for (let q = -9; q <= 9; q += 1) if (Math.abs(q) > 6.4 && q % 2) for (let a = 0; a < 3; a++) S.side.push({ k: "crowd", z: R.len + 4 + a * 7, x: q, f: a % 2 });
  const lanes = [-3.6, -1.6, 1.6, 3.6, -2.6], heads = [6, 9, 6, 9, 12];
  RIDERS.forEach(([id, from, col], i) => S.riv.push({ id, from, col, pos: heads[i], x: lanes[i], tx: lanes[i], v: 0, base: R.pace * [1, 0.985, 0.968, 0.95, 0.93][(i + race) % 5], ph: Math.random() * 9, stride: Math.random(), y: 0, vy: 0, hurt: 0, fin: 0 }));
  parts = []; hold.clear(); ptr.clear(); keys = {};
}
const curve = () => Math.sin(S.pos / 95 + race) * S.R.bend * 0.0022 * clamp(S.pos / 60, 0, 1);
function jump() {
  if (state !== "race" || S.count > 0 || S.air || S.done) return;
  S.air = true; S.vy = JUMP_V; Sound.noise(0.16, 0.16, 1400);
}
function dust(n, v = 1) { for (let i = 0; i < n; i++) parts.push({ x: S.x + (Math.random() - 0.5) * 0.9, z: S.pos - 0.2, y: 0.05, vx: (Math.random() - 0.5) * 2.4, vy: 0.6 + Math.random() * 1.8 * v, l: 0.5 + Math.random() * 0.4, r: 0.12 + Math.random() * 0.22 }); }

function tick(dt) {
  shake *= Math.exp(-dt * 8); flash = Math.max(0, flash - dt * 1.6);
  for (const p of parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy -= 2 * dt; p.l -= dt; p.r += dt * 0.35; }
  parts = parts.filter((p) => p.l > 0);
  if (state !== "race") return;
  if (S.count > 0) {
    const a = Math.ceil(S.count); S.count -= dt * 1.35;
    if (S.count <= 0) { call("Ride", 700); Sound.tone(330, 0.5, 0.25, "sawtooth"); Sound.drum(0, 0.6); flash = 0.35; }
    else if (Math.ceil(S.count) < a) Sound.drum(0, 0.5);
    return;
  }
  S.t += dt; const R = S.R;
  // steering: slide moves the target, the horse follows with some weight
  const kx = (keys.ArrowRight || keys.d ? 1 : 0) - (keys.ArrowLeft || keys.a ? 1 : 0);
  S.tx = clamp(S.tx + kx * 8 * dt, -7, 7);
  if (!S.done) { const want = clamp((S.tx - S.x) * 7, -7.5, 7.5); S.vx = lerp(S.vx, want, 1 - Math.exp(-dt * 12)); S.x += (S.vx - curve() * 420) * dt; if (curve()) S.tx = lerp(S.tx, S.x, dt * 0.5); }
  // breath
  const ahead = S.riv.find((r) => r.pos - S.pos > 1.5 && r.pos - S.pos < 11 && Math.abs(r.x - S.x) < 1.25);
  S.tuck = !!ahead;
  const wants = (hold.size > 0 || keys.ArrowUp || keys.w) && !S.done, gal = wants && !S.spent;
  if (gal) { S.wind -= (S.tuck ? 6.5 : 13) * dt / (1 + 0.18 * has("wind")); if (S.wind <= 0) { S.wind = 0; S.spent = true; Sound.tone(200, 0.4, 0.2, "sawtooth", 90); } }
  else S.wind = Math.min(100, S.wind + (S.tuck ? 21 : 13.5) * (1 + 0.2 * has("rest")) * dt);
  if (S.spent && S.wind > 28) S.spent = false;
  S.boost = Math.max(0, S.boost - dt); S.hurt = Math.max(0, S.hurt - dt);
  let top = gal ? GALLOP * (1 + 0.03 * has("fast")) : S.spent ? WALK * 0.93 : WALK;
  if (S.boost) top += 2.2 + 1.3 * has("leap");
  if (Math.abs(S.x) > ROAD) top *= 0.68;
  if (S.done) top = 9;
  S.v += (top - S.v) * (1 - Math.exp(-dt * (S.v < top ? 1.5 : 2.4)));
  const prev = S.pos; S.pos += S.v * dt;
  if (S.air) { S.vy -= G * dt; S.y += S.vy * dt; if (S.y <= 0) { S.y = 0; S.air = false; dust(9, 1.3); shake = 4; Sound.drum(0, 0.6); } }
  else { const o = S.stride; S.stride = (S.stride + dt * S.v / 7.2) % 1; if ((o < 0.5) !== (S.stride < 0.5)) { Sound.tone(105, 0.08, 0.3, "sine", 55); Sound.noise(0.05, 0.1, 420); if (S.v > 12) dust(1); } }
  for (const o of S.ob) if (o.z > prev && o.z <= S.pos && !S.done) {
    const d = OBST[o.k]; if (Math.abs(o.x - S.x) > d.w / 2 + 0.3) continue;
    if (S.y > d.h * 0.62) { if (!S.boost || S.boost < 1) { S.clean++; Sound.tone(520, 0.18, 0.14); Sound.tone(780, 0.22, 0.12, "triangle", 0, 0.08); } S.boost = 1.1; }
    else if (!S.hurt) { o.hit = 1; S.hits++; S.hurt = 0.9; S.v *= Math.min(0.75, 0.42 + 0.13 * has("tough")); S.wind = Math.max(0, S.wind - 8); shake = 16; dust(16, 1.6); Sound.noise(0.3, 0.5, 260); Sound.drum(0, 0.8); call("Stumbled", 600); }
  }
  // rivals
  for (const r of S.riv) {
    const next = S.ob.filter((o) => o.z > r.pos && o.z < r.pos + 17), wall = next.filter((o) => OBST[o.k].h < 2);
    if (next.length) { const row = next.filter((o) => o.z === next[0].z); const free = (x) => row.every((o) => Math.abs(o.x - x) > OBST[o.k].w / 2 + 0.7); if (!free(r.tx)) { const c = [-4.6, -3.2, -1.8, 0, 1.8, 3.2, 4.6].filter(free).sort((a, b) => Math.abs(a - r.x) - Math.abs(b - r.x))[0]; if (c !== undefined) r.tx = c; } }
    else if (Math.random() < dt * 0.25) r.tx = (Math.random() - 0.5) * 8;
    if (wall.length && wall[0].z - r.pos < 3.2 && !r.y && Math.abs(wall[0].x - r.x) < 2.2) { r.vy = JUMP_V; r.y = 0.01; }
    if (r.y > 0) { r.vy -= G * dt; r.y = Math.max(0, r.y + r.vy * dt); }
    r.x += clamp((r.tx - r.x) * 3, -4.2, 4.2) * dt;
    // surge and rest like the player; a light pull keeps the pack in sight
    const gap = r.pos - S.pos, pull = clamp(-gap * 0.004, -0.035, 0.03), kick = S.pos > R.len * 0.8 ? 0.02 : 0;
    const top2 = r.fin ? 9 : r.base * (1 + pull + kick + Math.sin(S.t * 0.55 + r.ph) * 0.07);
    r.v += (top2 - r.v) * (1 - Math.exp(-dt * 1.3)); r.pos += r.v * dt; r.stride = (r.stride + dt * r.v / 7.2) % 1;
    if (!r.fin && r.pos >= R.len) r.fin = S.t;
    // riders shoulder each other sideways
    if (Math.abs(gap) < 1.8 && Math.abs(r.x - S.x) < 1.05 && S.y < 0.5) { const s = Math.sign(r.x - S.x) || 1; r.x += s * 2.4 * dt; S.x -= s * 2.4 * dt; if (gap > 0.6) S.v = Math.min(S.v, r.v + 0.3); if (S.hurt === 0 && Math.random() < dt * 5) dust(2); }
    for (const q of S.riv) if (q !== r && Math.abs(q.pos - r.pos) < 2.2 && Math.abs(q.x - r.x) < 1.3) r.x += (Math.sign(r.x - q.x) || (r.ph > q.ph ? 1 : -1)) * 1.6 * dt;
    r.x = clamp(r.x, -5.4, 5.4);
  }
  if (!S.done) {
    S.place = 1 + S.riv.filter((r) => r.pos > S.pos).length;
    if (S.pos >= R.len) { S.done = true; S.finT = S.t; S.place = 1 + S.riv.filter((r) => r.fin && r.fin < S.t).length; flash = 0.7; call(S.place === 1 ? "First" : ord(S.place), 1500); $("pad").hidden = true; Sound.stop(); Sound.noise(2.4, 0.35, 1200); if (S.place <= R.need) [392, 523, 659, 784].forEach((f, i) => Sound.tone(f, 0.5, 0.2, "triangle", 0, i * 0.13)); }
  } else { S.endT += dt; if (S.endT > 2.1) finish(); }
}
let callT = 0;
function call(t, ms) { $("call").textContent = t; $("call").hidden = false; clearTimeout(callT); callT = setTimeout(() => ($("call").hidden = true), ms); }

function begin() {
  Sound.start(); countPlay(); setup(); state = "race"; show();
  ["track", "place", "pad"].forEach((i) => ($(i).hidden = false));
  $("track").innerHTML = S.riv.map((r) => `<i style="background:${r.col}"></i>`).join("") + '<i class="me"></i>';
  // Pentatonic riff over a loping 6/8 drum.
  const n = [220, 262, 294, 330, 392, 330, 294, 262, 220, 196, 220, 262];
  Sound.loop(165, (b) => { if (S.count > 0) return; if (b % 6 === 0) Sound.drum(0, 0.34); if (b % 6 === 4) Sound.drum(0, 0.2); if (b % 2 === 0 && (b >> 4) % 3) Sound.tone(n[(b >> 1) % 12] * ((b >> 5) % 2 ? 2 : 1), 0.24, 0.07, "triangle"); });
}
function show(id) {
  for (const s of ["menu", "story", "result", "end", "about"]) $(s).hidden = s !== id;
  if (id) { ["track", "place", "pad", "call"].forEach((i) => ($(i).hidden = true)); hold.clear(); keys = {}; Sound.stop(); }
}
function menu() {
  const v = Saved.get(); race = savedLevel(v.race, RACES.length); best = race && Array.isArray(v.best) ? [...v.best] : []; perks = race ? { ...savedMap(v.perks) } : {};
  state = "menu"; show("menu"); menuButtons(race, "Start", "Continue race " + (race + 1), () => { Sound.start(); story(); }, () => { race = 0; best = []; perks = {}; Saved.set({}); });
}
function story() {
  const R = RACES[race]; state = "story"; setup(); show("story");
  $("sWhen").textContent = R.when; $("sName").textContent = R.name; $("sText").textContent = R.text; $("sTip").textContent = R.tip;
  $("ride").focus({ preventScroll: true });
}
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2l3 6.6 7.2.8-5.4 4.9 1.5 7.1L12 17.8 5.700 21.400l1.500-7.100L1.800 9.400 9 8.600z"/></svg>';
function finish() {
  const R = S.R, p = S.place, ok = p <= R.need, st = Math.max(0, 4 - p), lead = [...S.riv].sort((a, b) => (a.fin || 1e9) - (b.fin || 1e9) || b.pos - a.pos)[0];
  state = "result"; if (ok) best[race] = Math.max(best[race] || 0, st);
  if (ok && race === RACES.length - 1) return ending();
  show("result");
  $("rName").textContent = p === 1 ? "You won" : ok ? "You came " + ord(p) : ord(p) + " place";
  $("stars").innerHTML = [0, 1, 2].map((i) => STAR.replace("<svg", `<svg class="${i < st ? "on" : ""}"`)).join(""); $("stars").setAttribute("aria-label", st + " of 3 stars");
  const facts = `${S.finT.toFixed(1)} seconds. ${S.clean} clean jump${S.clean === 1 ? "" : "s"}, ${S.hits} stumble${S.hits === 1 ? "" : "s"}.`;
  $("rText").textContent = ok ? facts + " Choose how to train Tatek before the next race." : `The rider from ${lead.from} won. ${facts} ${R.need === 1 ? "Only first place wins here." : "Finish in the top three to ride on."}`;
  const b = $("rBtns"); b.innerHTML = "";
  const add = (html, cls, fn) => { const e = document.createElement("button"); e.className = cls; e.innerHTML = html; e.onclick = fn; b.append(e); return e; };
  if (ok) {
    const at = race, ch = PERKS.map((q) => [Math.random() + has(q.id) * 0.4, q]).sort((a, c) => a[0] - c[0]).slice(0, 3);
    ch.forEach(([, q]) => add(`<b>${q.name}</b><span>${q.text}</span>`, "perk", () => { perks[q.id] = has(q.id) + 1; race = at + 1; Saved.set({ race, best, perks }); story(); }));
  } else add("Race again", "btn main", begin).focus({ preventScroll: true });
  add("Share my result", "btn line", () => shareScore(`I rode Tatek to ${p === 1 ? "first" : ord(p)} place at ${R.name}. Can you beat me?`));
}
function ending() {
  const n = best.reduce((a, b) => a + (b || 0), 0); show("end"); Saved.set({});
  $("eText").textContent = `You won ${n} of 15 stars. Now see how the man on the horse became an emperor.`;
  $("eShare").onclick = () => shareScore(`I won the race to Gondar with ${n} of 15 stars. Can you ride Tatek?`);
}

/* ---- drawing ---- */
function draw() {
  cx.setTransform(D, 0, 0, D, 0, 0);
  if (!S) return;
  const R = S.R, f = Math.min(W * 1.12, H * 0.62), camH = H * 0.62 / f * 2.45 + 0.5, hor = H * 0.37 + (S.air ? S.y * 5 : 0), cxw = S.x * 0.82;
  const cv2 = curve(), sx = (Math.random() - 0.5) * shake, sy = (Math.random() - 0.5) * shake;
  const X = (x, z) => W / 2 + ((x - cxw) * f) / z + cv2 * z * z * f / z + sx, Y = (y, z) => hor + ((camH - y) * f) / z + sy;
  // sky and landmarks, sliding a little as the road turns
  const bg = art[R.bg], bs = Math.max((hor + 8) / 640, (W * 1.3) / 1024), bw = 1024 * bs, off = Math.sin(S.pos / 260 + race) * (bw - W) * 0.42;
  cx.save(); if (R.flip) { cx.translate(W, 0); cx.scale(-1, 1); }
  cx.drawImage(bg, (W - bw) / 2 + off, hor + 2 - 640 * bs, bw, 640 * bs); cx.restore();
  // ground, one strip at a time
  const gt = art[R.g], rt = art[R.g + "_road"], far = avg[R.g], TW = 15, TL = 15, step = 2, rw = ROAD + 0.9;
  cx.fillStyle = far; cx.fillRect(0, hor + sy, W, H - hor + 20);
  for (let y = Math.ceil(hor + 3); y < H + 2; y += step) {
    const z = (camH * f) / (y - hor); if (z > 190) continue;
    const p = S.pos - CAM_BACK + z, px = f / z, v = (((p % TL) + TL) % TL) / TL * 511, mx = X(0, z);
    if (z < 75) {
      cx.globalAlpha = clamp((75 - z) / 45, 0, 1); const w = TW * px; let x0 = mx - w / 2; while (x0 > 0) x0 -= w;
      for (; x0 < W; x0 += w) cx.drawImage(gt, 0, v, 512, 1, x0, y, w + 0.6, step + 0.6);
    }
    cx.globalAlpha = 1;
    if (z > 60) { cx.fillStyle = "#c0935f"; cx.fillRect(mx - rw * 0.9 * px, y, rw * 1.8 * px, step + 0.6); }
    else cx.drawImage(rt, 0, v, 384, 1, mx - rw * px, y, rw * 2 * px, step + 0.6);
    if (Math.abs(p - R.len) < 0.9) { cx.fillStyle = "#f6ead2"; cx.fillRect(mx - ROAD * px, y, ROAD * 2 * px, step + 0.6); }
  }
  // haze where the ground meets the hills
  const hz = cx.createLinearGradient(0, hor - 14, 0, hor + 34); hz.addColorStop(0, "rgba(255,226,170,0)"); hz.addColorStop(0.4, "rgba(255,226,170,.6)"); hz.addColorStop(1, "rgba(255,226,170,0)"); cx.fillStyle = hz; cx.fillRect(0, hor - 14, W, 48);
  // sprites, far to near
  const L = [], Z = (p) => p - S.pos + CAM_BACK;
  for (const o of S.side) { const z = Z(o.z); if (z > 2.4 && z < 170) L.push([z, 0, o]); }
  for (const o of S.ob) { const z = Z(o.z); if (z > 1.6 && z < 150) L.push([z, 1, o]); }
  for (const r of S.riv) { const z = Z(r.pos); if (z > 2.2 && z < 170) L.push([z, 2, r]); }
  for (const p of parts) { const z = Z(p.z); if (z > 1.5) L.push([z, 3, p]); }
  { const z = Z(R.len); if (z > 2 && z < 170) L.push([z, 4]); }
  L.push([CAM_BACK, 5]); L.sort((a, b) => b[0] - a[0]);
  const HT = { juniper: 7.5, acacia: 6.5, lobelia: 4.2, hut: 4.6, crowd: 2.3, banner: 4.4, rock: 1.6 };
  const shadow = (x, z, w) => { cx.fillStyle = "rgba(40,22,6,.26)"; cx.beginPath(); cx.ellipse(X(x, z), Y(0, z), (w * f) / z, (w * 0.2 * f) / z + 1, 0, 0, 7); cx.fill(); };
  const horse = (im, x, y, z, st, hh, tilt) => {
    const fr = Math.floor(st * 4) % 4, fw = im.width / 4, h = (hh * f) / z, w = h * fw / im.height, bob = Math.sin(st * 6.283) * 0.07;
    cx.save(); cx.translate(X(x, z), Y(y + bob - 0.05, z)); cx.rotate(tilt); cx.drawImage(im, fr * fw, 0, fw, im.height, -w / 2, -h, w, h); cx.restore();
  };
  for (const [z, k, o] of L) {
    const s = f / z; cx.globalAlpha = clamp((170 - z) / 30, 0, 1) * (z < CAM_BACK - 0.5 ? clamp((z - 2) / 9, 0, 0.42) : 1);
    if (k === 0) { const im = art[o.k], h = HT[o.k] * s, w = h * im.width / im.height, x = X(o.x, z); if (x > -w && x < W + w) { shadow(o.x, z, HT[o.k] * 0.32); cx.save(); cx.translate(x, Y(0, z)); if (o.f) cx.scale(-1, 1); cx.drawImage(im, -w / 2, -h * 0.98 - (o.k === "crowd" ? Math.abs(Math.sin(S.t * 7 + o.x * 3)) * 0.12 * s : 0), w, h); cx.restore(); } }
    else if (k === 1) { const im = art[o.k], d = OBST[o.k], w = d.w * s * 1.05, h = o.k === "rock" ? d.draw * s : w * im.height / im.width; shadow(o.x, z, d.w * 0.55); cx.drawImage(im, X(o.x, z) - w / 2, Y(0, z) - h * 0.93, w, h); }
    else if (k === 2) { shadow(o.x, z, 0.75); horse(art["r_" + o.id], o.x, o.y, z, o.stride, 2.75, 0); }
    else if (k === 3) { cx.globalAlpha = Math.min(0.5, o.l); cx.fillStyle = "#d9b27c"; cx.beginPath(); cx.arc(X(o.x, z), Y(o.y, z), o.r * s, 0, 7); cx.fill(); }
    else if (k === 4) { for (const q of [-1, 1]) { const im = art.banner, h = 5.2 * s, w = h * im.width / im.height; cx.drawImage(im, X(q * 6.3, z) - w / 2, Y(0, z) - h, w, h); } }
    else if (!(S.hurt > 0 && Math.floor(S.hurt * 14) % 2)) { shadow(S.x, z, 0.8 * (1 - S.y * 0.2)); horse(art.tatek, S.x, S.y, z, S.air ? 0.55 : S.stride, 3.05, clamp(S.vx * 0.022, -0.16, 0.16)); }
    cx.globalAlpha = 1;
  }
  // speed streaks at full gallop
  const sp = clamp((S.v - 16.5) / 4, 0, 1);
  if (sp > 0 && state === "race") { cx.strokeStyle = `rgba(255,246,222,${sp * 0.4})`; cx.lineWidth = 2; cx.beginPath(); for (let i = 0; i < 12; i++) { const a = (i * 2.399 + Math.floor(S.t * 24) * 0.7) % 6.283, r0 = W * 0.56 + (i % 3) * 20, ca = Math.cos(a), sa = Math.sin(a) * 1.4; cx.moveTo(W / 2 + ca * r0, H * 0.46 + sa * r0); cx.lineTo(W / 2 + ca * (r0 + 46), H * 0.46 + sa * (r0 + 46)); } cx.stroke(); }
  if (flash > 0) { cx.fillStyle = `rgba(255,244,214,${flash * 0.6})`; cx.fillRect(0, 0, W, H); }
  if (state === "race") hud();
}
let hudKey = "";
function hud() {
  if (S.count > 0) call(String(Math.max(1, Math.ceil(S.count))), 500);
  const d = $("track").children, L = S.R.len;
  S.riv.forEach((r, i) => (d[i].style.left = clamp(r.pos / L, 0, 1) * 100 + "%")); d[5].style.left = clamp(S.pos / L, 0, 1) * 100 + "%";
  $("wind").firstChild.style.width = S.wind + "%";
  const k = [S.place, S.spent, S.wind < 28, S.tuck, hold.size > 0].join(); if (k === hudKey) return; hudKey = k;
  const o = ord(S.place); $("place").innerHTML = `${o}<small>of 6</small>`;
  $("wind").className = "wind" + (S.spent || S.wind < 28 ? " low" : S.tuck ? " tuck" : "");
  $("gal").className = S.spent ? "spent" : hold.size ? "on" : ""; $("gal").textContent = S.spent ? "Out of breath" : "Hold to gallop";
}

/* ---- input: any finger steers by sliding, wherever it rests ---- */
const stage = $("stage");
stage.addEventListener("pointerdown", (e) => {
  if (state !== "race" || e.target.closest(".top")) return;
  e.preventDefault(); const b = e.target.closest("button");
  ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp, up: 0 });
  try { stage.setPointerCapture(e.pointerId); } catch {}
  if (b && b.id === "gal") hold.add(e.pointerId);
  if (b && b.id === "jump") { jump(); b.classList.add("on"); setTimeout(() => b.classList.remove("on"), 120); }
});
stage.addEventListener("pointermove", (e) => {
  const p = ptr.get(e.pointerId); if (!p || state !== "race") return;
  S.tx = clamp(S.tx + ((e.clientX - p.x) / W) * 9.5, -7, 7); p.x = e.clientX;
  if (e.timeStamp - p.t > 160) { p.t = e.timeStamp; p.y = e.clientY; }
  if (p.y - e.clientY > 42) { jump(); p.y = e.clientY; p.t = e.timeStamp; }
});
for (const n of ["pointerup", "pointercancel"]) stage.addEventListener(n, (e) => { ptr.delete(e.pointerId); hold.delete(e.pointerId); });
addEventListener("keydown", (e) => { if (state !== "race") return; keys[e.key] = 1; if (e.key === " " || e.key.startsWith("Arrow")) e.preventDefault(); if (e.key === " " && !e.repeat) jump(); });
addEventListener("keyup", (e) => { delete keys[e.key]; });
addEventListener("blur", () => { keys = {}; hold.clear(); ptr.clear(); });
addEventListener("contextmenu", (e) => e.preventDefault());

$("back").innerHTML = ICONS.back; wireMute($("mute"));
$("back").onclick = () => { if (state === "menu" && $("about").hidden) location.href = "/games"; else menu(); };
$("ride").onclick = begin; $("aboutBtn").onclick = () => show("about"); $("aboutClose").onclick = () => show("menu");
$("eAgain").onclick = () => { race = 0; best = []; perks = {}; story(); };

let last = 0, acc = 0;
function frame(ts) {
  acc += Math.min(0.1, (ts - last) / 1000 || 0); last = ts;
  while (acc >= 1 / 90) { if (!window.__manual) tick(1 / 90); acc -= 1 / 90; }
  if (state !== "menu") draw(); requestAnimationFrame(frame);
}
loadArt(["tatek", ...RIDERS.map((r) => "r_" + r[0]), "juniper", "acacia", "lobelia", "hut", "crowd", "banner", "log", "wall", "rock", "bg_low", "bg_lake", "bg_semien", "bg_gondar", "g_green", "g_green_road", "g_high", "g_high_road"]).then((a) => {
  art = a; avg = { g_green: "rgb(172,147,44)", g_high: "rgb(207,150,52)" }; setup(); fitCanvas(cv, (w, h, d) => { W = w; H = h; D = d; });
  menu(); requestAnimationFrame(frame);
}).catch(() => { $("go").textContent = "Could not load. Refresh the page."; });
window.__g = { tick, begin, story, jump, hold, RACES, OBST, get S() { return S; }, get state() { return state; }, get race() { return race; }, set race(v) { race = v; }, perks: () => perks, setPerks: (p) => (perks = p) };
