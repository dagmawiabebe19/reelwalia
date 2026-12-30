/* Unite the Provinces: real-time camp conquest across five battles. Owner 0 = neutral, 1 = Kassa, 2+ = rivals. */
const TYPES = {
  village: { cap: 45, grow: 0.85, def: 1, size: 66 },
  fort: { cap: 35, grow: 0.45, def: 1.6, size: 78 },
  market: { cap: 30, grow: 0.5, def: 0.9, size: 66 },
};
const COLORS = ["#d8cdb8", "#d9a21b", "#b3261e", "#3f4fa3", "#6d2f7d"];
const COST = { rally: 10, ambush: 15, cannon: 25 };
const V = "village", F = "fort", M = "market";
// Camps: [type, x, y, owner, warriors]; x and y are fractions of the battlefield, not real geography.
const LEVELS = [
  { name: "The Outlaw of Qwara", when: "Before the crown", map: "map_green", par: 55, think: 3.6, grow: 0.7, rivals: ["", "", "Local lords"],
    text: "Kassa has a few loyal men and no title. The lords of the lowlands think he will not last the season.",
    tip: "Villages raise warriors fastest. Take the empty ones first.",
    camps: [[V, .5, .9, 1, 20], [V, .2, .66, 0, 6], [V, .8, .66, 0, 8], [M, .5, .48, 0, 10], [V, .5, .12, 2, 16]] },
  { name: "Gur Amba", when: "November 1852", map: "map_green", par: 75, think: 3, grow: 0.85, rivals: ["", "", "Dejazmach Goshu"],
    text: "Dejazmach Goshu of Gojjam once gave Kassa work. Now Ras Ali has sent him to finish the rebel.",
    tip: "Forts are hard to take and hard to lose. Markets bring in silver, which pays for orders.",
    camps: [[V, .25, .92, 1, 22], [M, .75, .88, 1, 10], [V, .15, .64, 0, 8], [F, .52, .58, 0, 12], [V, .86, .6, 0, 9], [M, .3, .3, 0, 10], [V, .78, .12, 2, 24], [V, .24, .08, 2, 12]] },
  { name: "Gorgora Bichegn", when: "April 1853", map: "map_green", par: 75, think: 2.8, grow: 0.82, rivals: ["", "", "Birru Aligaz", "His allies"],
    text: "Birru Aligaz and his allies march together. Allies are only allies until the ground is worth taking.",
    tip: "Ambush: tap a marching enemy column to cut it in half. The two armies will also fight each other.",
    camps: [[V, .5, .93, 1, 26], [F, .16, .82, 1, 10], [V, .84, .77, 0, 8], [M, .5, .66, 0, 9], [V, .14, .52, 0, 10], [V, .86, .48, 0, 10], [M, .5, .36, 0, 12], [V, .16, .12, 2, 24], [V, .84, .1, 3, 24]] },
  { name: "Ayshal", when: "June 1853", map: "map_high", par: 90, think: 2.4, grow: 0.95, rivals: ["", "", "Ras Ali II"],
    text: "Ras Ali II is the strongest man in the north, and the family Kassa married into. After today only one of them will rule.",
    tip: "Cannon: tap an enemy camp to destroy 15 warriors. Use it on a fort just before you attack.",
    camps: [[V, .24, .93, 1, 26], [V, .76, .93, 1, 18], [F, .5, .8, 1, 12], [M, .18, .66, 0, 10], [V, .82, .66, 0, 10], [V, .5, .55, 0, 14], [M, .8, .38, 0, 12], [F, .22, .36, 2, 14], [V, .5, .2, 2, 24], [V, .8, .1, 2, 20]] },
  { name: "Derasge", when: "February 1855", map: "map_high", par: 110, think: 2.4, grow: 0.93, rivals: ["", "", "Dejazmach Wube"],
    text: "One rival is left. Dejazmach Wube holds Semien and Tigray from the high rock. Behind him stands the church of Derasge Maryam.",
    tip: "Wube starts with more forts. Take the markets early and let the cannon do the climbing.",
    camps: [[V, .5, .94, 1, 28], [M, .16, .86, 1, 14], [V, .84, .86, 1, 18], [V, .3, .7, 0, 10], [V, .72, .68, 0, 10], [M, .5, .54, 0, 12], [V, .16, .48, 0, 13], [M, .84, .46, 0, 13], [F, .5, .34, 2, 16], [V, .2, .22, 2, 22], [V, .82, .22, 2, 22], [F, .5, .09, 2, 18]] },
];
const PERKS = [
  { id: "march", name: "Fast horses", text: "Your warriors march 20% faster." },
  { id: "grow", name: "Loyal villages", text: "Your camps raise warriors 15% faster." },
  { id: "atk", name: "Spear drill", text: "Your attacks hit 12% harder." },
  { id: "def", name: "Stone walls", text: "Your camps are 20% harder to take." },
  { id: "silver", name: "Full treasury", text: "Start each battle with 20 more silver." },
];
let art, W = 390, H = 780, D = 1, state = "menu", level = 0, best = [], perks = {}, G = null;
let sel = new Set(), drag = null, all = false, aim = null, fx = [], clockT = 0;
const cv = $("cv"), cx = cv.getContext("2d");
const has = (id) => perks[id] || 0;
const px = (n) => 34 + n.x * (W - 68), py = (n) => 104 + n.y * (H - 104 - 178);
const dist = (a, b) => Math.hypot(px(a) - px(b), py(a) - py(b));

function setup() {
  const L = LEVELS[level];
  G = { t: 0, L, camps: L.camps.map(([type, x, y, o, n], i) => ({ i, type, x, y, o, n, hit: 0 })), cols: [], silver: 12 + 20 * has("silver"), rally: 0, ai: {}, over: 0, sent: 0, lost: 0 };
  L.rivals.forEach((_, o) => { if (o > 1) G.ai[o] = 3.5 + o * 0.7; });
  sel.clear(); drag = null; aim = null; fx = []; all = false;
}
function send(a, b, frac) {
  if (a === b) return;
  const n = Math.floor(a.n * frac); if (n < 1) return;
  a.n -= n; const d = dist(a, b);
  G.cols.push({ o: a.o, n, a, b, d, p: 0, seed: Math.random() * 9 });
  if (a.o === 1) { G.sent += n; Sound.drum(0, 0.4); Sound.noise(0.12, 0.08, 900); }
}
function land(c) {
  const b = c.b;
  if (b.o === c.o) { b.n = Math.min(b.n + c.n, 99); return; }
  const atk = c.o === 1 ? 1 + 0.12 * has("atk") : 1;
  const def = TYPES[b.type].def * (b.o === 1 ? 1 + 0.2 * has("def") : 1);
  const left = b.n - (c.n * atk) / def;
  b.hit = 1;
  if (c.o === 1 || b.o === 1) Sound.noise(0.18, 0.2, 1500);
  if (left >= 0) { b.n = left; return; }
  if (b.o === 1) Sound.tone(220, 0.5, 0.2, "triangle", 110);
  else if (c.o === 1) [392, 494, 587].forEach((f, i) => Sound.tone(f, 0.3, 0.16, "triangle", 0, i * 0.09));
  b.n = Math.max(1, (-left * def) / atk); b.o = c.o; sel.delete(b);
  fx.push({ k: "ring", x: px(b), y: py(b), t: 0, c: COLORS[c.o] });
}
const speed = (c) => 46 * (c.o === 1 ? (1 + 0.2 * has("march")) * (G.rally > 0 ? 1.8 : 1) : 1) * (H / 780);

function think(o) {
  const mine = G.camps.filter((c) => c.o === o), others = G.camps.filter((c) => c.o !== o);
  if (!mine.length || !others.length) return;
  const incoming = (t, own) => G.cols.reduce((s, c) => s + (c.b === t && (own ? c.o === o : c.o !== o) ? c.n : 0), 0);
  // Reinforce a camp about to fall.
  const weak = mine.find((c) => incoming(c, false) > c.n * TYPES[c.type].def + incoming(c, true));
  if (weak) { const h = mine.filter((c) => c !== weak && c.n > 14).sort((a, b) => dist(a, weak) - dist(b, weak))[0]; if (h) { send(h, weak, 0.5); return; } }
  let bestS = -1e9, pick = null;
  for (const t of others) {
    const pool = mine.filter((c) => c.n > 11).sort((a, b) => dist(a, t) - dist(b, t)).slice(0, 3);
    let got = 0; const use = [];
    const need = (t.n + dist(pool[0] || mine[0], t) / 46 * TYPES[t.type].grow * (t.o ? 1 : 0)) * TYPES[t.type].def * 1.15 + 3 - incoming(t, true);
    if (need <= 0) continue;
    for (const c of pool) { if (got > need) break; got += Math.floor(c.n * 0.65); use.push(c); }
    if (got <= need) continue;
    const s = 60 - need - dist(use[0], t) * 0.12 + (t.type === M ? 5 : t.type === V ? 7 : 0) + (t.o === 1 ? 4 : 0) + Math.random() * 10;
    if (s > bestS) { bestS = s; pick = { t, use }; }
  }
  if (pick) pick.use.forEach((c) => send(c, pick.t, 0.65));
  else { // March spare warriors toward the front.
    const full = mine.find((c) => c.n > TYPES[c.type].cap * 0.9);
    if (full) { const to = mine.filter((c) => c !== full && c.n < 25).sort((a, b) => b.y - a.y)[0]; if (to) send(full, to, 0.5); }
  }
}
function tick(dt) {
  if (state !== "play") return;
  if (aim) dt *= 0.12;
  G.t += dt; G.rally = Math.max(0, G.rally - dt);
  for (const c of G.camps) {
    c.hit = Math.max(0, c.hit - dt * 3);
    if (!c.o) continue;
    const T = TYPES[c.type], g = T.grow * (c.o === 1 ? 1 + 0.15 * has("grow") : G.L.grow);
    if (c.n < T.cap) c.n = Math.min(T.cap, c.n + g * dt); else if (c.n > T.cap) c.n = Math.max(T.cap, c.n - dt * 0.6);
    if (c.o === 1) G.silver = Math.min(99, G.silver + (c.type === M ? 0.6 : 0.06) * dt);
  }
  for (const c of G.cols) { c.p += speed(c) * dt; if (c.p >= c.d) { land(c); c.done = 1; } }
  G.cols = G.cols.filter((c) => !c.done && c.n >= 1);
  for (const o in G.ai) { G.ai[o] -= dt; if (G.ai[o] <= 0) { think(+o); G.ai[o] = G.L.think * (0.8 + Math.random() * 0.5); } }
  const alive = new Set([...G.camps, ...G.cols].map((c) => c.o));
  if (!alive.has(1)) finish(false);
  else if (![2, 3, 4].some((o) => alive.has(o))) finish(true);
}

/* Orders */
function order(k) {
  if (state !== "play" || G.silver < COST[k]) return;
  if (k === "rally") { G.silver -= COST.rally; G.rally = 8; [0, 0.15, 0.3, 0.38, 0.46].forEach((t) => Sound.drum(t, 0.6)); hint("Your warriors march faster for 8 seconds", 1800); }
  else { aim = aim === k ? null : k; hint(aim ? (k === "ambush" ? "Tap an enemy column on the march" : "Tap an enemy camp") : "", aim ? 0 : 1); }
  hud();
}
function fire(x, y) {
  if (aim === "ambush") {
    const c = G.cols.filter((c) => c.o !== 1).map((c) => ({ c, q: at(c) })).sort((a, b) => Math.hypot(a.q.x - x, a.q.y - y) - Math.hypot(b.q.x - x, b.q.y - y))[0];
    if (!c || Math.hypot(c.q.x - x, c.q.y - y) > 64) return false;
    c.c.n = Math.floor(c.c.n / 2); fx.push({ k: "burst", x: c.q.x, y: c.q.y, t: 0, c: "#f6ead2" }); Sound.noise(0.4, 0.35, 1800);
  } else {
    const c = near(x, y, 52); if (!c || c.o === 1) return false;
    c.n = Math.max(1, c.n - 15); c.hit = 1; fx.push({ k: "burst", x: px(c), y: py(c), t: 0, c: "#ffb347" });
    Sound.tone(90, 0.7, 0.8, "sine", 28); Sound.noise(0.6, 0.5, 200);
  }
  G.silver -= COST[aim]; aim = null; hint("", 1); return true;
}
let hintT = 0;
function hint(s, ms) { clearTimeout(hintT); $("hint").textContent = s; $("hint").hidden = !s; if (ms) hintT = setTimeout(() => ($("hint").hidden = true), ms); }

/* Screens */
function show(id) {
  ["menu", "story", "result", "end", "about"].forEach((s) => ($(s).hidden = s !== id));
  const on = id === null || id === "result"; $("orders").hidden = $("bar").hidden = !on;
}
function menu() {
  const v = Saved.get(); level = savedLevel(v.level, LEVELS.length); best = level && Array.isArray(v.best) ? [...v.best] : []; perks = level ? { ...savedMap(v.perks) } : {};
  show("menu"); menuButtons(level, "Begin", "Continue battle " + (level + 1), () => { Sound.start(); story(); }, () => { level = 0; best = []; perks = {}; Saved.set({}); });
}
function story() {
  state = "story"; const L = LEVELS[level]; Sound.stop();
  $("sWhen").textContent = `Battle ${level + 1} of 5, ${L.when.replace(/^B/, "b")}`; $("sName").textContent = L.name; $("sText").textContent = L.text; $("sTip").textContent = L.tip;
  setup(); show("story");
}
function start() {
  setup(); state = "play"; show(null); Sound.start(); countPlay();
  const scale = [220, 247, 294, 330, 392, 440];
  Sound.loop(260, (b) => {
    if (b % 8 === 0 || b % 8 === 3 || b % 8 === 6) Sound.drum(0, 0.26);
    if (b % 2 === 0 && Math.random() < 0.7) Sound.tone(scale[(b * 5 + Math.floor(Math.random() * 3)) % 6], 0.35, 0.07, "triangle");
  });
  if (level === 0) hint("Drag from your gold camp to an empty one", 0);
  hud();
}
function starRow(n) { return [0, 1, 2].map((i) => `<svg viewBox="0 0 24 24" class="${i < n ? "on" : ""}"><path d="M12 2l3 6.8 7.2.7-5.400 4.900 1.600 7.200L12 17.800 5.600 21.600l1.600-7.200L1.800 9.500 9 8.800z"/></svg>`).join(""); }
function finish(won) {
  state = "over"; Sound.stop(); aim = null; hint("", 1);
  const L = G.L, n = won ? (G.t <= L.par ? 3 : G.t <= L.par * 1.6 ? 2 : 1) : 0;
  if (won) { best[level] = Math.max(best[level] || 0, n); [392, 494, 587, 784].forEach((f, i) => Sound.tone(f, 0.6, 0.18, "triangle", 0, i * 0.14)); }
  else [294, 247, 196].forEach((f, i) => Sound.tone(f, 0.6, 0.18, "triangle", 0, i * 0.2));
  setTimeout(() => { if (state === "over") outcome(won, n); }, 900);
}
function outcome(won, n) {
  const B = $("rBtns"); B.innerHTML = "";
  const add = (cls, html, fn) => { const b = document.createElement("button"); b.className = cls; b.innerHTML = html; b.onclick = fn; B.append(b); };
  if (won && level === LEVELS.length - 1) {
    const s = best.reduce((a, b) => a + (b || 0), 0);
    $("eText").textContent = `Kassa Hailu united the provinces and took a new name. You earned ${s} of 15 stars.`;
    $("eShare").onclick = () => shareScore(`I united Ethiopia’s provinces with ${s} of 15 stars. Can you win the crown?`);
    Saved.set({}); show("end"); state = "end"; return;
  }
  $("rName").textContent = won ? "Victory at " + (level === 0 ? "Qwara" : G.L.name) : "Your camps have fallen";
  $("stars").innerHTML = starRow(n); $("stars").setAttribute("aria-label", n + " of 3 stars"); $("stars").hidden = !won;
  if (won) {
    $("rText").textContent = "Choose one advantage for the battles ahead.";
    PERKS.map((p) => [Math.random(), p]).sort((a, b) => a[0] - b[0]).slice(0, 3).forEach(([, p]) => add("perk", `<b>${p.name}</b><span>${p.text}</span>`, () => { perks[p.id] = has(p.id) + 1; level++; Saved.set({ level, best, perks }); story(); }));
  } else {
    $("rText").textContent = "Take empty villages early, then attack one camp from several sides.";
    add("btn main", "Try again", start);
    const a = document.createElement("a"); a.className = "btn line"; a.target = "_blank"; a.rel = "noopener"; a.textContent = "Watch Episode 1";
    a.href = $("end").querySelector("a").href; B.append(a);
    add("btn line", "Share", () => shareScore(`I fell at battle ${level + 1} of 5 in Unite the Provinces. Can you win the crown?`));
  }
  show("result");
}
function hud() {
  if (!G) return;
  $("silver").textContent = "Silver " + Math.floor(G.silver); $("clock").textContent = Math.floor(G.t / 60) + ":" + String(Math.floor(G.t % 60)).padStart(2, "0");
  $("half").classList.toggle("on", all); $("half").querySelector("small").textContent = all ? "Everyone" : "Half";
  const open = { rally: level >= 1, ambush: level >= 2, cannon: level >= 3 };
  for (const k in COST) { const b = $(k); b.disabled = !open[k] || G.silver < COST[k]; b.classList.toggle("on", aim === k || (k === "rally" && G.rally > 0)); b.querySelector("small").textContent = open[k] ? COST[k] + " silver" : "Battle " + ({ rally: 2, ambush: 3, cannon: 4 })[k]; }
  const sum = {}; let tot = 0; [...G.camps, ...G.cols].forEach((c) => { sum[c.o] = (sum[c.o] || 0) + c.n; tot += c.n; });
  $("bar").innerHTML = [1, 0, 2, 3, 4].filter((o) => sum[o]).map((o) => `<i style="width:${(sum[o] / tot) * 100}%;background:${COLORS[o]}"></i>`).join("");
}

/* Input: drag through your camps to gather them, release on a target. Tap then tap also works. */
function near(x, y, r = 46) { return G.camps.map((c) => [Math.hypot(px(c) - x, py(c) - y), c]).filter((q) => q[0] < r).sort((a, b) => a[0] - b[0]).map((q) => q[1])[0]; }
const pt = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function go(t) { [...sel].filter((c) => c.o === 1).forEach((c) => send(c, t, all ? 1 : 0.5)); sel.clear(); if (level === 0) hint(G.sent > 25 ? "" : "Good. Now drag across two of your camps to attack together", 5000); }
cv.addEventListener("pointerdown", (e) => {
  if (state !== "play") return; e.preventDefault(); const [x, y] = pt(e);
  if (aim) { fire(x, y); hud(); return; }
  const c = near(x, y);
  if (!c) { sel.clear(); return; }
  if (sel.size && !sel.has(c)) { go(c); return; }
  if (sel.has(c)) { sel.clear(); return; }
  if (c.o === 1) { sel.add(c); drag = { x, y, from: c, moved: false }; try { cv.setPointerCapture(e.pointerId); } catch {} }
});
cv.addEventListener("pointermove", (e) => {
  if (!drag || state !== "play") return; const [x, y] = pt(e);
  drag.x = x; drag.y = y; const c = near(x, y, 38);
  if (c !== drag.from) drag.moved = true;
  drag.over = c; if (c && c.o === 1) sel.add(c);
});
const up = () => {
  if (!drag) return; const t = drag.over; const m = drag.moved; drag = null;
  if (!m || state !== "play") return; // plain tap keeps the camp selected
  if (t) { if (sel.size > 1 || !sel.has(t)) { sel.delete(t); go(t); } else sel.clear(); } else sel.clear();
};
cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", () => { drag = null; sel.clear(); });

function at(c) { const t = clamp(c.p / c.d, 0, 1); return { x: lerp(px(c.a), px(c.b), t), y: lerp(py(c.a), py(c.b), t) }; }
function label(s, x, y, bg, fg, size = 17) {
  cx.font = `700 ${size}px Barlow, sans-serif`; const w = Math.max(30, cx.measureText(s).width + 14);
  cx.fillStyle = bg; cx.strokeStyle = "#17110c"; cx.lineWidth = 2; cx.beginPath(); cx.roundRect(x - w / 2, y - size * 0.7, w, size * 1.4, 6); cx.fill(); cx.stroke();
  cx.fillStyle = fg; cx.textAlign = "center"; cx.textBaseline = "middle"; cx.fillText(s, x, y + 1);
}
const ink = (o) => (o < 2 ? "#17110c" : "#fff");
function banner(x, y, o, h = 30) {
  cx.strokeStyle = "#2b1c10"; cx.lineWidth = 3; cx.beginPath(); cx.moveTo(x, y); cx.lineTo(x, y - h); cx.stroke();
  const f = Math.sin(clockT * 4 + x) * 2; cx.fillStyle = COLORS[o]; cx.strokeStyle = "#17110c"; cx.lineWidth = 1.5;
  cx.beginPath(); cx.moveTo(x, y - h); cx.quadraticCurveTo(x + 10, y - h + f, x + 20, y - h + 3); cx.lineTo(x + 14, y - h + 8 + f / 2); cx.lineTo(x + 20, y - h + 14); cx.quadraticCurveTo(x + 10, y - h + 11 + f, x, y - h + 14); cx.closePath(); cx.fill(); cx.stroke();
}
function draw(dt) {
  clockT += dt; cx.setTransform(D, 0, 0, D, 0, 0); if (!G) { cx.fillStyle = "#0b0908"; cx.fillRect(0, 0, W, H); return; }
  const im = art[G.L.map], s = Math.max(W / im.width, H / im.height); cx.drawImage(im, (W - im.width * s) / 2, (H - im.height * s) / 2, im.width * s, im.height * s);
  if (aim) { cx.fillStyle = "rgba(20,12,6,.45)"; cx.fillRect(0, 0, W, H); }
  const tgt = drag && drag.over;
  if (drag) for (const c of sel) { if (c === tgt) continue; const ex = tgt ? px(tgt) : drag.x, ey = tgt ? py(tgt) : drag.y; cx.setLineDash([10, 8]); cx.lineDashOffset = -clockT * 40; cx.lineCap = "round"; cx.lineWidth = 7; cx.strokeStyle = "#17110c"; cx.beginPath(); cx.moveTo(px(c), py(c)); cx.lineTo(ex, ey); cx.stroke(); cx.lineWidth = 4; cx.strokeStyle = "#ffd66b"; cx.stroke(); cx.setLineDash([]); }
  for (const c of G.camps) {
    const x = px(c), y = py(c), z = TYPES[c.type].size, r = z * 0.52;
    cx.fillStyle = COLORS[c.o] + (c.o ? "88" : "44"); cx.strokeStyle = c.o ? COLORS[c.o] : "rgba(40,28,16,.5)"; cx.lineWidth = c.o ? 4 : 2;
    cx.beginPath(); cx.ellipse(x, y + z * 0.2, r, r * 0.62, 0, 0, 7); cx.fill(); cx.stroke();
    if (sel.has(c) || c === tgt || (aim === "cannon" && c.o !== 1)) { cx.strokeStyle = "#fff"; cx.lineWidth = 4; cx.beginPath(); cx.ellipse(x, y + z * 0.2, r + 7, r * 0.62 + 6, 0, 0, 7); cx.stroke(); }
    const j = c.hit * Math.sin(clockT * 60) * 3, ic = art[c.type]; cx.drawImage(ic, x - z / 2 + j, y - z * 0.62, z, (z * ic.height) / ic.width);
    if (c.o) banner(x + z * 0.34, y - z * 0.12, c.o);
    label(String(Math.floor(c.n)), x, y + z * 0.5, COLORS[c.o], ink(c.o));
  }
  for (const c of G.cols) {
    const q = at(c), k = Math.min(14, Math.ceil(c.n / 2.5)), a = Math.atan2(py(c.b) - py(c.a), px(c.b) - px(c.a));
    for (let i = 0; i < k; i++) {
      const u = -Math.floor(i / 3) * 9 + 14, v = ((i % 3) - 1) * 9, b = Math.abs(Math.sin(clockT * 9 + i + c.seed)) * 2;
      const x = q.x + Math.cos(a) * u - Math.sin(a) * v, y = q.y + Math.sin(a) * u + Math.cos(a) * v - b;
      cx.strokeStyle = "#2b1c10"; cx.lineWidth = 1.5; cx.beginPath(); cx.moveTo(x + 3, y + 3); cx.lineTo(x + 5, y - 11); cx.stroke();
      cx.fillStyle = "#f3ead6"; cx.beginPath(); cx.ellipse(x, y, 3.4, 4.6, 0, 0, 7); cx.fill(); cx.stroke();
      cx.fillStyle = "#4a2a18"; cx.beginPath(); cx.arc(x, y - 5.5, 2.3, 0, 7); cx.fill();
      cx.fillStyle = COLORS[c.o]; cx.beginPath(); cx.arc(x - 2.5, y + 0.5, 2.6, 0, 7); cx.fill();
    }
    label(String(Math.floor(c.n)), q.x, q.y - 22, COLORS[c.o], ink(c.o), 14);
    if (aim === "ambush" && c.o !== 1) { cx.strokeStyle = "#fff"; cx.lineWidth = 3; cx.beginPath(); cx.arc(q.x, q.y, 30, 0, 7); cx.stroke(); }
  }
  // Rival names sit under their first camp.
  if (state === "play" && G.t < 9) for (let o = 2; o < G.L.rivals.length; o++) { const c = G.camps.find((c) => c.o === o); if (c) { const w = G.L.rivals[o].length * 4.6; label(G.L.rivals[o], clamp(px(c), w + 8, W - w - 8), py(c) + 62, "#17110c", "#fff", 15); } }
  for (const f of fx) { f.t += dt; const u = f.t / 0.6; cx.globalAlpha = Math.max(0, 1 - u); cx.strokeStyle = cx.fillStyle = f.c; cx.lineWidth = 5; cx.beginPath();
    if (f.k === "ring") { cx.arc(f.x, f.y, 24 + u * 40, 0, 7); cx.stroke(); } else for (let i = 0; i < 12; i++) { const a = i * 0.52; cx.beginPath(); cx.arc(f.x + Math.cos(a) * u * 52, f.y + Math.sin(a) * u * 40, 7 * (1 - u) + 1, 0, 7); cx.fill(); } }
  cx.globalAlpha = 1; fx = fx.filter((f) => f.t < 0.6);
}
let last = 0, hudT = 0;
function frame(ts) {
  const dt = Math.min(0.05, (ts - last) / 1000 || 0); last = ts;
  if (!window.__manual) tick(dt);
  draw(dt); hudT += dt; if (hudT > 0.2 && state === "play") { hudT = 0; hud(); }
  requestAnimationFrame(frame);
}
$("back").innerHTML = ICONS.back; wireMute($("mute"));
$("back").onclick = () => { if (state === "menu") { if (!$("about").hidden) show("menu"); else location.href = "/games"; } else { state = "menu"; Sound.stop(); hint("", 1); menu(); } };
$("half").onclick = () => { all = !all; hud(); };
["rally", "ambush", "cannon"].forEach((k) => ($(k).onclick = () => order(k)));
$("fight").onclick = start; $("aboutBtn").onclick = () => show("about"); $("aboutClose").onclick = () => show("menu");
$("eAgain").onclick = () => { level = 0; perks = {}; best = []; story(); };
addEventListener("contextmenu", (e) => e.preventDefault());
loadArt(["map_green", "map_high", "village", "fort", "market"]).then((a) => {
  art = a; fitCanvas(cv, (w, h, d) => { W = w; H = h; D = d; });
  menu(); requestAnimationFrame(frame);
}).catch(() => { $("go").textContent = "Could not load. Refresh the page."; });
window.__g = { tick, think, send, start, setup, story, fire, dist, px, py, get G() { return G; }, get state() { return state; }, set state(v) { state = v; }, get level() { return level; }, set level(v) { level = v; }, set perks(v) { perks = v; }, set aim(v) { aim = v; }, order, TYPES, LEVELS };
