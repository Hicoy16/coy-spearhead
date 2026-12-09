// coy-spearhead v1 — Season 3 Combined Arms
// Squad: MBT + missile + 2 scouts. Distance-field navigation (precomputed in hello),
// focus fire with target leading, halt-to-shoot MBT, missile lock via squad sight,
// flank-first then centre at tick 500, artillery dodge, resupply when dry.
const FP = 65536, FULL = 4096;
let R, M, side, W, H, pass, cost, fields = {}, spawnMe, spawnEn, centreIdx = -1, flankIdx = -1, sheltered = [];
let mem = {}; // contact memory: id -> {x,y,vx,vy,tick,kind,hpFrac}
let stuck = {}; // unit id -> ticks remaining of unstick manoeuvre
let abilityCd = {}; // engineer ability last-use ticks
let roleOf = {}; // unit id -> role string

function dist(ax, ay, bx, by) { const dx = bx - ax, dy = by - ay; return Math.sqrt(dx * dx + dy * dy); }
function angleTo(ax, ay, bx, by) { return Math.round(Math.atan2(by - ay, bx - ax) / (2 * Math.PI) * FULL) & (FULL - 1); }
function angDiff(a, b) { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; }
function tileOf(x, y) { return [Math.floor(x / FP), Math.floor(y / FP)]; }
function passableXY(x, y) {
  const tx = Math.floor(x / FP), ty = Math.floor(y / FP);
  if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
  return pass[ty * W + tx];
}

// Dijkstra distance field from a tile (4-connected, integer terrain costs).
// Flat-array binary heap: fast enough for QuickJS hello() budget.
function fieldFrom(sx, sy) {
  const N = W * H;
  const d = new Int32Array(N).fill(2000000000);
  const hd = new Int32Array(N + 8); // heap distances
  const hi = new Int32Array(N + 8); // heap indices
  let hn = 0;
  const si = sy * W + sx;
  d[si] = 0; hd[0] = 0; hi[0] = si; hn = 1;
  while (hn > 0) {
    const cd = hd[0], ci = hi[0];
    hn--;
    if (hn > 0) {
      hd[0] = hd[hn]; hi[0] = hi[hn];
      let i = 0;
      for (;;) {
        let l = 2 * i + 1, r = l + 1, m = i;
        if (l < hn && hd[l] < hd[m]) m = l;
        if (r < hn && hd[r] < hd[m]) m = r;
        if (m === i) break;
        const td = hd[i]; hd[i] = hd[m]; hd[m] = td;
        const ti = hi[i]; hi[i] = hi[m]; hi[m] = ti;
        i = m;
      }
    }
    if (cd > d[ci]) continue;
    const cx = ci % W, cy = (ci / W) | 0;
    if (cx > 0) { const ni = ci - 1; if (pass[ni]) { const nd = cd + cost[ni]; if (nd < d[ni]) { d[ni] = nd; hd[hn] = nd; hi[hn] = ni; let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= hd[i]) break; const td = hd[i]; hd[i] = hd[p]; hd[p] = td; const ti = hi[i]; hi[i] = hi[p]; hi[p] = ti; i = p; } } } }
    if (cx < W - 1) { const ni = ci + 1; if (pass[ni]) { const nd = cd + cost[ni]; if (nd < d[ni]) { d[ni] = nd; hd[hn] = nd; hi[hn] = ni; let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= hd[i]) break; const td = hd[i]; hd[i] = hd[p]; hd[p] = td; const ti = hi[i]; hi[i] = hi[p]; hi[p] = ti; i = p; } } } }
    if (cy > 0) { const ni = ci - W; if (pass[ni]) { const nd = cd + cost[ni]; if (nd < d[ni]) { d[ni] = nd; hd[hn] = nd; hi[hn] = ni; let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= hd[i]) break; const td = hd[i]; hd[i] = hd[p]; hd[p] = td; const ti = hi[i]; hi[i] = hi[p]; hi[p] = ti; i = p; } } } }
    if (cy < H - 1) { const ni = ci + W; if (pass[ni]) { const nd = cd + cost[ni]; if (nd < d[ni]) { d[ni] = nd; hd[hn] = nd; hi[hn] = ni; let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= hd[i]) break; const td = hd[i]; hd[i] = hd[p]; hd[p] = td; const ti = hi[i]; hi[i] = hi[p]; hi[p] = ti; i = p; } } } }
  }
  return d;
}

// one gradient step on a field from tile (tx,ty); returns [nx,ny]
function gradStep(field, tx, ty) {
  let bx = tx, by = ty, bd = field[ty * W + tx];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = tx + dx, ny = ty + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const ni = ny * W + nx;
    if (!pass[ni]) continue;
    if (dx && dy && (!pass[ty * W + nx] || !pass[ny * W + tx])) continue;
    const v = field[ni] + (dx && dy ? 1 : 0);
    if (v < bd) { bd = v; bx = nx; by = ny; }
  }
  return [bx, by];
}

// steer unit along distance field toward its source (2-step lookahead waypoint)
function moveAlong(u, field, goalX, goalY, speedFrac) {
  const [tx, ty] = tileOf(u.x, u.y);
  const s1 = gradStep(field, tx, ty);
  const s2 = gradStep(field, s1[0], s1[1]);
  let wx, wy;
  if (s1[0] === tx && s1[1] === ty) { wx = goalX; wy = goalY; }
  else { wx = s2[0] * FP + FP / 2; wy = s2[1] * FP + FP / 2; }
  return steerTo(u, wx, wy, speedFrac);
}

// clamp a goal point to passable ground by walking it toward (cx,cy)
function clampGoal(gx, gy, cx, cy) {
  for (let i = 0; i < 8; i++) {
    if (passableXY(gx, gy)) return [gx, gy];
    gx = Math.round(gx + (cx - gx) * 0.35);
    gy = Math.round(gy + (cy - gy) * 0.35);
  }
  return [cx, cy];
}

// nearest sheltered tile to (x,y) within search radius; returns [x,y] centre or null
function nearestShelter(x, y, maxR) {
  const [tx, ty] = tileOf(x, y);
  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const nx = tx + dx, ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      if (sheltered[ny * W + nx]) return [nx * FP + FP / 2, ny * FP + FP / 2];
    }
  }
  return null;
}

function steerTo(u, gx, gy, speedFrac) {
  const spec = R.units[u.kind];
  const want = angleTo(u.x, u.y, gx, gy);
  const d = angDiff(u.heading, want);
  const steer = Math.max(-FP, Math.min(FP, Math.round(d / spec.turnRate * FP)));
  let thr = Math.abs(d) > 700 ? Math.round(FP * 0.25) : Math.round(FP * speedFrac);
  if (dist(u.x, u.y, gx, gy) < FP * 0.4) thr = 0;
  return { steer, throttle: thr };
}

function laneClear(u, ax, ay, units) {
  // friendly-fire check: no friendly hull near the shot line (excluding shooter)
  for (const f of units) {
    if (!f.alive || f.id === u.id) continue;
    if (R.units[f.kind].air) continue;
    const vx = ax - u.x, vy = ay - u.y;
    const wx = f.x - u.x, wy = f.y - u.y;
    const L2 = vx * vx + vy * vy;
    if (L2 === 0) continue;
    let t = (wx * vx + wy * vy) / L2;
    if (t < 0.03 || t > 1.05) continue;
    const px = u.x + vx * t, py = u.y + vy * t;
    if (dist(f.x, f.y, px, py) < FP * 0.85) return false;
  }
  return true;
}

globalThis.controller = {
  draft(h) {
    const d = h.draft;
    if (!d) return undefined;
    const pick = ["mbt", "missile", "scout", "drone"];
    const c = pick.reduce((s, k) => s + (d.costs[k] ?? 99), 0);
    return c <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },

  hello(h) {
    R = h.rules; M = h.map; side = h.side; W = M.width; H = M.height;
    pass = new Array(W * H); cost = new Int32Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const sp = R.terrainSpeed[M.terrain[i]] ?? 0;
      pass[i] = sp > 0;
      cost[i] = sp > 0 ? Math.round(1024 * FP / sp) : 2000000000;
    }
    spawnMe = M.spawns[side]; spawnEn = M.spawns[1 - side];
    // fields per objective + spawns
    fields.objs = h.objectives.map(o => { const [tx, ty] = tileOf(o.x, o.y); return fieldFrom(tx, ty); });
    fields.spawn = fieldFrom(spawnMe[0], spawnMe[1]);
    fields.enemy = fieldFrom(spawnEn[0], spawnEn[1]);
    // sheltered tiles: passable tiles next to a tall blocker (building/ruin/high rock) — lock-breaking cover
    sheltered = new Array(W * H).fill(false);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!pass[i]) continue;
      const nb = [i - 1, i + 1, i - W, i + W];
      const ok = [x > 0, x < W - 1, y > 0, y < H - 1];
      for (let k = 0; k < 4; k++) {
        if (!ok[k]) continue;
        const j = nb[k];
        if (!pass[j] && (M.heights[j] || 0) >= 24) { sheltered[i] = true; break; }
      }
    }
    // centre objective = highest weight; own flank = objective nearest our spawn (not centre)
    let bestW = -1;
    h.objectives.forEach((o, i) => { if (o.weight > bestW) { bestW = o.weight; centreIdx = i; } });
    let bd = 1e18;
    h.objectives.forEach((o, i) => {
      if (i === centreIdx && h.objectives.length > 1) return;
      const d = fields.objs[i][spawnMe[1] * W + spawnMe[0]];
      if (d < bd) { bd = d; flankIdx = i; }
    });
    if (flankIdx < 0) flankIdx = centreIdx;
    // roles
    let scoutN = 0, mbtN = 0;
    for (const u of h.units) {
      if (u.kind === "scout") roleOf[u.id] = scoutN++ === 0 ? "scoutA" : "scoutB";
      else if (u.kind === "mbt") roleOf[u.id] = mbtN++ === 0 ? "mbtA" : "mbtB";
      else roleOf[u.id] = u.kind;
    }
    mem = {}; stuck = {}; abilityCd = {};
  },

  tick(o) {
    const t = o.tick;
    const units = o.units.filter(u => u.alive);
    const orders = [];
    // update contact memory
    const seenNow = {};
    for (const c of o.contacts) {
      seenNow[c.id] = c;
      const rad = c.heading / FULL * 2 * Math.PI;
      mem[c.id] = { x: c.x, y: c.y, vx: Math.cos(rad) * c.speed, vy: Math.sin(rad) * c.speed, tick: t, kind: c.kind, hpFrac: c.hpFrac, heading: c.heading };
    }
    // focus target (squad-wide): threat + wounded bonus (carriers first when hunting)
    const huntingNow = (() => { let c = 0, mbt = false; for (const id in mem) { const m = mem[id]; if (t - m.tick >= 600) continue; if (m.kind === "missile") c++; if (m.kind === "mbt") mbt = true; } return c >= 2 || (c >= 1 && !mbt); })();
    const threat = { mbt: 5, missile: huntingNow ? 7 : 4.5, artillery: 4, apc: 3, engineer: 2.5, scout: 2, drone: 1 };
    let focus = null, focusScore = -1e9;
    for (const c of o.contacts) {
      const s = (threat[c.kind] ?? 2) + (1 - c.hpFrac / FP) * 4;
      if (s > focusScore) { focusScore = s; focus = c; }
    }
    // squad goal objective
    const centreOpens = R.objectives && R.objectives.centreOpensAt ? R.objectives.centreOpensAt : 500;
    let goalIdx = flankIdx;
    if (t >= centreOpens - 80 && centreIdx >= 0) goalIdx = centreIdx;
    // late game: if trailing badly, attack enemy-held objective with most weight
    const myScore = o.score[side], enScore = o.score[1 - side];
    const totalW = o.objectives.reduce((s, x) => s + x.weight, 0);
    const remaining = R.maxTicks - t;
    if (t > 3000 && enScore - myScore > remaining * totalW * 0.35) {
      let bw = -1;
      o.objectives.forEach((x, i) => { if (x.owner !== side && x.weight > bw) { bw = x.weight; goalIdx = i; } });
    }
    const goal = o.objectives[goalIdx];
    const goalField = fields.objs[goalIdx];
    // HUNT mode: kill missile carriers before they delete us. Gate: 2+ carriers, or 1 carrier
    // with no enemy MBT seen recently (pure missile meta). Vs mixed squads, hold objectives instead.
    let huntTarget = null, huntAge = 1e9, carrierCount = 0, enemyMbtSeen = false;
    for (const id in mem) {
      const m = mem[id];
      const age = t - m.tick;
      if (m.kind === "missile" && age < 600) {
        carrierCount++;
        if (age < huntAge) { huntAge = age; huntTarget = m; }
      }
      if (m.kind === "mbt" && age < 600) enemyMbtSeen = true;
    }
    const hunting = huntTarget && (carrierCount >= 2 || !enemyMbtSeen);
    let huntPos = null;
    if (hunting) {
      const dt = Math.min(huntAge, 120);
      huntPos = [Math.round(huntTarget.x + huntTarget.vx * dt), Math.round(huntTarget.y + huntTarget.vy * dt)];
    }
    const enemyDroneSeen = Object.values(mem).some(m => m.kind === "drone" && t - m.tick < 200);
    // squad centroid for cohesion checks
    let cx = 0, cy = 0;
    for (const u of units) { cx += u.x; cy += u.y; }
    if (units.length) { cx /= units.length; cy /= units.length; }
    const anyContact = o.contacts.length > 0;
    const nearestContactDist = (u) => {
      let b = Infinity, bc = null;
      for (const c of o.contacts) { const d = dist(u.x, u.y, c.x, c.y); if (d < b) { b = d; bc = c; } }
      return [b, bc];
    };

    for (const u of units) {
      const spec = R.units[u.kind];
      const role = roleOf[u.id] || u.kind;
      const order = { id: u.id };
      const [nd, nc] = nearestContactDist(u);
      const hpFrac = u.hp / u.maxHp;

      // --- movement goal by role ---
      let gx = goal.x, gy = goal.y, field = goalField, speedFrac = 1;
      const toEnemy = angleTo(goal.x, goal.y, spawnEn[0] * FP, spawnEn[1] * FP);
      const er = toEnemy / FULL * 2 * Math.PI;
      const ex = Math.cos(er), ey = Math.sin(er);
      const enemyMbtNear = o.contacts.some(c => c.kind === "mbt" && dist(u.x, u.y, c.x, c.y) < FP * 26);
      if (role === "mbtA") { gx = goal.x + ex * FP * 2.2; gy = goal.y + ey * FP * 2.2; }
      else if (role === "mbtB") { gx = goal.x + ex * FP * 1.0 - ey * FP * 3.2; gy = goal.y + ey * FP * 1.0 + ex * FP * 3.2; }
      else if (role === "missile") { gx = goal.x - ex * FP * 3.2; gy = goal.y - ey * FP * 3.2; }
      else if (role === "drone") {
        // spotter with preservation: hover 26 tiles ahead of the squad toward the hunt/goal
        // with a slow flank sway; break sight when an enemy drone/carrier closes to lock range.
        const anchor = hunting && huntPos ? huntPos : [goal.x, goal.y];
        let ax = anchor[0] - cx, ay = anchor[1] - cy;
        const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;
        const flank = Math.sin(t / 300) * FP * 10;
        gx = Math.round(cx + ax * FP * 26 - ay * flank);
        gy = Math.round(cy + ay * FP * 26 + ax * flank);
        field = null;
        let threat = null, td = Infinity;
        for (const c of o.contacts) {
          if (c.kind === "drone" || c.kind === "missile" || c.kind === "scout" || c.kind === "apc") {
            const d = dist(u.x, u.y, c.x, c.y); if (d < td) { td = d; threat = c; }
          }
        }
        const enemyDroneAlive = Object.values(mem).some(m => m.kind === "drone" && t - m.tick < 900);
        if (threat && td < FP * 26 && (threat.kind !== "missile" || enemyDroneAlive)) {
          const away = angleTo(threat.x, threat.y, u.x, u.y) / FULL * 2 * Math.PI;
          gx = Math.round(u.x + Math.cos(away) * FP * 14); gy = Math.round(u.y + Math.sin(away) * FP * 14);
        }
      }
      else if (role === "scoutA") {
        // screen ahead only when no enemy MBT is near; otherwise stay behind the MBT line
        const off = enemyMbtNear ? -1.5 : 3.4;
        gx = goal.x + ex * FP * off; gy = goal.y + ey * FP * off;
      }
      else if (role === "scoutB") {
        const off = enemyMbtNear ? -1.5 : 3.4;
        gx = goal.x - ey * FP * off; gy = goal.y + ex * FP * off;
      }
      else if (role === "apc") { gx = goal.x; gy = goal.y; }
      else if (role === "engineer") {
        // shadow the MBT (or squad centroid), slightly behind
        gx = cx - ex * FP * 3; gy = cy - ey * FP * 3;
      }
      [gx, gy] = clampGoal(Math.round(gx), Math.round(gy), goal.x, goal.y);
      // HUNT override: push on the carriers — only with our drone alive (spotting) or a live
      // carrier contact; a blind push into locked missiles is suicide.
      const ourDroneAlive = units.some(x => x.kind === "drone");
      const liveCarrierContact = o.contacts.some(c => c.kind === "missile");
      const huntActive = hunting && huntPos && (ourDroneAlive || liveCarrierContact);
      if (huntActive) {
        if (u.kind === "mbt" || u.kind === "apc" || u.kind === "engineer") {
          gx = huntPos[0]; gy = huntPos[1];
          field = dist(u.x, u.y, gx, gy) > FP * 30 ? fields.enemy : null;
        } else if (u.kind === "scout") {
          // scout supports the push but never strays beyond 16 tiles from the nearest friendly gun
          let best = null, bd = Infinity;
          for (const f of units) { if (f.kind === "drone" || f.id === u.id) continue; const d = dist(u.x, u.y, f.x, f.y); if (d < bd) { bd = d; best = f; } }
          gx = huntPos[0]; gy = huntPos[1];
          field = dist(u.x, u.y, gx, gy) > FP * 30 ? fields.enemy : null;
          if (best && bd > FP * 16) { gx = best.x; gy = best.y; field = null; }
        }
      } else if (enemyDroneSeen && huntTarget && huntAge < 1200 && (u.kind === "mbt" || u.kind === "apc")) {
        // carriers may still be alive and drones are spotting: prefer sheltered ground near the goal
        const sh = nearestShelter(gx, gy, 6);
        if (sh) { gx = sh[0]; gy = sh[1]; }
      }
      // scout splits to far flank when centre is held by us and no enemy drone needs AA cover
      const enemyDroneRecent = Object.values(mem).some(m => m.kind === "drone" && t - m.tick < 300);
      if ((role === "scoutB" || (role === "scoutA" && !enemyDroneRecent)) && t > centreOpens + 200 && t < 3800 && goalIdx === centreIdx && goal.owner === side && goal.state === "held") {
        let far = -1, bw = -1;
        o.objectives.forEach((x, i) => { if (i !== centreIdx && x.owner !== side && x.weight > bw) { bw = x.weight; far = i; } });
        if (far >= 0) { field = fields.objs[far]; gx = o.objectives[far].x; gy = o.objectives[far].y; }
      }
      // retreat / resupply
      let resupply = false;
      if ((u.kind === "mbt" && u.ammo >= 0 && u.ammo <= 2) || (u.kind === "missile" && u.ammo === 0)) resupply = true;
      if (resupply && !anyContact) { field = fields.spawn; gx = spawnMe[0] * FP + FP / 2; gy = spawnMe[1] * FP + FP / 2; }
      else if (hpFrac < 0.22 && nc && nd < FP * 22) {
        // fall back toward spawn side of goal, keep shooting
        gx = goal.x - ex * FP * 6; gy = goal.y - ey * FP * 6;
      }
      // missile keeps standoff
      if (u.kind === "missile" && nc && nd < FP * 9) {
        gx = u.x + (u.x - nc.x); gy = u.y + (u.y - nc.y); field = null;
      }
      // artillery dodge
      let dodging = false;
      for (const inc of o.incoming || []) {
        if (dist(u.x, u.y, inc.x, inc.y) < FP * 4.6) {
          const a = angleTo(inc.x, inc.y, u.x, u.y) / FULL * 2 * Math.PI;
          gx = u.x + Math.cos(a) * FP * 6; gy = u.y + Math.sin(a) * FP * 6;
          field = null; dodging = true; break;
        }
      }
      // unstick
      if (u.blocked) stuck[u.id] = 14;
      if (o.canMove) {
        if (stuck[u.id] > 0) {
          stuck[u.id]--;
          order.throttle = -FP; order.steer = FP;
        } else if (field) {
          const mv = moveAlong(u, field, gx, gy, speedFrac);
          order.throttle = mv.throttle; order.steer = mv.steer;
          // arrived: settle on role point
          if (dist(u.x, u.y, gx, gy) < FP * 1.1) { order.throttle = 0; }
        } else {
          const mv = steerTo(u, gx, gy, 1);
          order.throttle = mv.throttle; order.steer = mv.steer;
        }
      }
      // separation: only when hulls are about to touch (avoids wall-scraping overrides)
      if (o.canMove && !(stuck[u.id] > 0) && order.throttle > 0 && !spec.air) {
        for (const f of units) {
          if (f.id === u.id || R.units[f.kind].air) continue;
          const d = dist(u.x, u.y, f.x, f.y);
          if (d > 0 && d < FP * 1.05) {
            const away = angleTo(f.x, f.y, u.x, u.y);
            const dd = angDiff(u.heading, away);
            order.steer = Math.max(-FP, Math.min(FP, Math.round(dd / spec.turnRate * FP)));
            order.throttle = Math.round(FP * 0.5);
            break;
          }
        }
      }

      // --- weapons ---
      const leadAim = (c, shellSpeed) => {
        const m = mem[c.id];
        const d = dist(u.x, u.y, c.x, c.y);
        const lt = shellSpeed > 0 ? d / shellSpeed : 0;
        const vx = m ? m.vx : 0, vy = m ? m.vy : 0;
        return [Math.round(c.x + vx * lt), Math.round(c.y + vy * lt)];
      };
      if (u.kind === "mbt") {
        let tgt = focus && focus.kind !== "drone" ? focus : null;
        if (!tgt) { // nearest non-drone
          let b = Infinity;
          for (const c of o.contacts) { if (c.kind === "drone") continue; const d = dist(u.x, u.y, c.x, c.y); if (d < b) { b = d; tgt = c; } }
        }
        if (tgt) {
          const aim = leadAim(tgt, spec.gun.shellSpeed);
          order.aimAt = aim;
          const dAim = dist(u.x, u.y, aim[0], aim[1]);
          const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, aim[0], aim[1]))) <= spec.gun.aimTolerance;
          if (dAim <= spec.gun.maxRange && !dodging) {
            // brake early so the hull is steady (low dispersion) when the gun is ready,
            // and turn the front armour toward the target while halted
            if (u.reload <= 14) {
              order.throttle = 0;
              const face = angleTo(u.x, u.y, tgt.x, tgt.y);
              const fd = angDiff(u.heading, face);
              order.steer = Math.max(-FP, Math.min(FP, Math.round(fd / spec.turnRate * FP)));
            }
            if (u.reload === 0 && aimed && u.speed < 4500 && laneClear(u, aim[0], aim[1], units)) order.fire = aim;
            // outnumbered by enemy MBTs and gun not ready: reverse-kite, front armour to the threat
            const enemyMbts = o.contacts.filter(c => c.kind === "mbt" && dist(u.x, u.y, c.x, c.y) < FP * 28).length;
            const ourMbts = units.filter(x => x.kind === "mbt").length;
            if (enemyMbts > ourMbts && u.reload > 25 && hpFrac < 0.9) {
              order.throttle = -FP;
              const face = angleTo(u.x, u.y, tgt.x, tgt.y);
              const fd = angDiff(u.heading, face);
              order.steer = Math.max(-FP, Math.min(FP, Math.round(fd / spec.turnRate * FP)));
            }
          }
        } else {
          // pre-aim toward enemy approach to goal
          order.aimAt = [Math.round(goal.x + ex * FP * 14), Math.round(goal.y + ey * FP * 14)];
        }
      } else if (u.kind === "missile") {
        // lock priority: enemy drones first (kill the spotter), then focus; keep sending target
        let tgt = null;
        for (const c of o.contacts) { if (c.kind === "drone") { tgt = c; break; } }
        if (!tgt) tgt = focus;
        if (!tgt && o.contacts.length) tgt = o.contacts[0];
        if (tgt) {
          order.target = tgt.id;
          const d = dist(u.x, u.y, tgt.x, tgt.y);
          const lockNeed = spec.gun.lockTicks || 50;
          if (u.reload === 0 && u.ammo !== 0 && u.lockTarget === tgt.id && u.lockTicks >= lockNeed && d >= spec.gun.minRange * 1.05 && d <= spec.gun.maxRange * 0.98) {
            order.fire = true;
          }
          order.aimAt = [tgt.x, tgt.y];
        }
      } else if (u.kind === "scout") {
        // AA first: drones; else focus, but avoid MBT fronts
        let tgt = null, b = Infinity;
        for (const c of o.contacts) {
          const d = dist(u.x, u.y, c.x, c.y);
          if (c.kind === "drone" && d < b) { b = d; tgt = c; }
        }
        if (!tgt) {
          b = Infinity;
          for (const c of o.contacts) {
            const d = dist(u.x, u.y, c.x, c.y);
            if (d > spec.gun.maxRange) continue;
            if (c.kind === "mbt") {
              const facing = Math.abs(angDiff(c.heading, angleTo(c.x, c.y, u.x, u.y)));
              if (facing < 700 && hpFrac > 0.5) continue; // don't tickle MBT fronts
            }
            const s = d - (1 - c.hpFrac / FP) * FP * 6;
            if (s < b) { b = s; tgt = c; }
          }
        }
        if (tgt) {
          const aim = leadAim(tgt, spec.gun.shellSpeed);
          order.aimAt = aim;
          const d = dist(u.x, u.y, tgt.x, tgt.y);
          const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, aim[0], aim[1]))) <= spec.gun.aimTolerance;
          if (u.reload === 0 && aimed && d <= spec.gun.maxRange && laneClear(u, aim[0], aim[1], units)) order.fire = aim;
          // kite: if an MBT is close and facing us, break away
          if (tgt.kind === "mbt" && d < FP * 13) {
            const away = angleTo(tgt.x, tgt.y, u.x, u.y) / FULL * 2 * Math.PI;
            const mv = steerTo(u, u.x + Math.cos(away) * FP * 8, u.y + Math.sin(away) * FP * 8, 1);
            order.throttle = mv.throttle; order.steer = mv.steer;
          }
        }
      } else if (u.kind === "apc") {
        // AA first (drones), then focus; capture platform with a real gun
        let tgt = null, b = Infinity;
        for (const c of o.contacts) { const d = dist(u.x, u.y, c.x, c.y); if (c.kind === "drone" && d < b) { b = d; tgt = c; } }
        if (!tgt) tgt = focus;
        if (tgt) {
          const aim = leadAim(tgt, spec.gun.shellSpeed);
          order.aimAt = aim;
          const dAim = dist(u.x, u.y, aim[0], aim[1]);
          const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, aim[0], aim[1]))) <= spec.gun.aimTolerance;
          if (u.reload === 0 && aimed && dAim <= spec.gun.maxRange && laneClear(u, aim[0], aim[1], units)) order.fire = aim;
        } else {
          order.aimAt = [Math.round(goal.x + ex * FP * 12), Math.round(goal.y + ey * FP * 12)];
        }
      } else if (u.kind === "engineer") {
        // MG straight ahead: steer hull at nearest close enemy and fire
        let tgt = null, b = Infinity;
        for (const c of o.contacts) { const d = dist(u.x, u.y, c.x, c.y); if (d < b) { b = d; tgt = c; } }
        if (tgt && b <= (spec.secondary ? spec.secondary.maxRange : FP * 8)) {
          const mv = steerTo(u, tgt.x, tgt.y, 0.4);
          order.steer = mv.steer;
          if (u.reload2 === 0 && Math.abs(angDiff(u.heading, angleTo(u.x, u.y, tgt.x, tgt.y))) <= 200) order.fire = true;
        }
        // smoke to break missile locks when drones are spotting us
        const ch = u.charges || {};
        if (!abilityCd[u.id]) abilityCd[u.id] = { smoke: -9999, mine: -9999 };
        if (ch.smoke > 0 && hunting && enemyDroneSeen && t - abilityCd[u.id].smoke > 320) {
          order.ability = "smoke"; abilityCd[u.id].smoke = t;
        } else if (ch.mine > 0 && dist(u.x, u.y, goal.x, goal.y) < FP * 7 && t - abilityCd[u.id].mine > 500) {
          order.ability = "mine"; abilityCd[u.id].mine = t;
        }
      }
      orders.push(order);
    }
    return { units: orders };
  },
};
