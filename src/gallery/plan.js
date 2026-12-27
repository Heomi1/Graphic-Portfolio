// How works are shared out over a room's walls, and when a room is full. Lengths in metres.
// Walls: west (0), north (1), east (2), south (3); you come in through the south wall.
export const DOOR_W = 1.9;
export const SIGN_W = 3.4;           // the thank-you note in the last room
export const CORNER = 0.9;           // bare wall kept free at each corner
export const DOOR_CLEAR = 0.6;       // bare wall either side of a doorway
export const ROOM_SIZES = [9, 11.368, 14]; // the sizes the rooms are baked at, smallest first
export const WALL_T = 0.3;           // rooms stand back to back, each with its own wall
export const LABEL_W = 0.24;
export const LABEL_GAP = 0.16;       // between a frame and its label
const MAX_WORKS = 20;                // in one room: every lamp costs the graphics card work on every wall
const PAD = { share: 0.5, min: 0.35, max: 0.9 };

/** the bare wall kept on either side of a work (with its label): half its longest side, within limits */
export const padding = (wM, hM) => Math.min(PAD.max, Math.max(PAD.min, PAD.share * Math.max(wM, hM)));

const length = (items) => items.reduce((s, it) => s + it.bayW, 0);
const FULL = 1e-6;

// the stretches of wall works can hang on, in walking order: clockwise from just past the entrance, or
// anticlockwise if the exit is on the left, so that the exit comes as late as possible.
// from, to: the bare wall, corner to corner or to the door; space: how much of it works may take up;
// most: how many works hang here unless the artist chooses the wall (none beside the thank-you note)
function stretches(S, exitWall, last) {
  const doorW = { 3: DOOR_W, [exitWall]: last ? SIGN_W : DOOR_W };
  const side = (wall, half) => {
    const edge = doorW[wall] / 2;
    const from = half === 'B' ? S / 2 + edge : 0, to = half === 'A' ? S / 2 - edge : S;
    const most = !half ? 3 : last && wall === exitWall ? 0 : 1;
    return { wall, half, from, to, most, space: to - from - CORNER - (half ? DOOR_CLEAR : CORNER), items: [] };
  };
  const whole = (wall) => (doorW[wall] ? [side(wall, 'A'), side(wall, 'B')] : [side(wall)]);
  const parts = [side(3, 'B'), ...whole(0), ...whole(1), ...whole(2), side(3, 'A')];
  if (exitWall === 0) parts.reverse();
  return { parts, doorW };
}

// the works whose wall the artist chose, left to right. Returns those that find no room on it
function hangChosen(parts, items) {
  const left = [];
  for (const wall of [0, 1, 2, 3]) {
    const mine = items.filter((it) => it.side === wall);
    const own = parts.filter((p) => p.wall === wall).sort((a, b) => a.from - b.from);
    const fits = (list, p) => length(list) <= p.space + FULL;
    for (; mine.length; left.push(mine.pop())) {
      if (own.length === 1) {
        if (fits(mine, own[0])) { own[0].items = mine; break; }
        continue;
      }
      // either side of the door, as evenly as they fit
      const half = mine.length / 2;
      const cut = mine.map((_, k) => k + 1).concat(0).sort((a, b) => Math.abs(a - half) - Math.abs(b - half) || b - a)
        .find((k) => fits(mine.slice(0, k), own[0]) && fits(mine.slice(k), own[1]));
      if (cut === undefined) continue;
      own[0].items = mine.slice(0, cut);
      own[1].items = mine.slice(cut);
      break;
    }
  }
  return left;
}

// the usual hanging: three on the far wall, one each side of a door, the rest on the side walls in turn
function usual(parts, exitWall, n) {
  const counts = parts.map(() => 0);
  const free = (k) => parts[k].most - parts[k].items.length - counts[k];
  const on = (wall) => parts.map((_, k) => k).filter((k) => parts[k].wall === wall);
  const south = on(3).sort((a, b) => parts[a].from - parts[b].from);
  const turns = [on(1), on(1), on(1), south, on(exitWall), ...Array(3).fill([...on(0), ...on(2)])];
  for (const turn of turns) for (const k of turn) if (n && free(k) > 0) { counts[k]++; n--; }
  return n ? null : counts;
}

// otherwise by the space there is: every stretch about equally full, the works still in order
function bySpace(parts, items) {
  const n = items.length;
  let best = Array(n + 1).fill(null); // best[i]: the first i works hung on the stretches so far
  best[0] = { cost: 0, counts: [] };
  for (const { space, most, items: chosen } of parts) {
    const taken = length(chosen), next = Array(n + 1).fill(null);
    for (let i = 0; i <= n; i++) {
      if (!best[i]) continue;
      for (let j = i, used = taken; j <= n; used += items[j]?.bayW ?? 0, j++) {
        if (j > i && (used > space + FULL || j - i + chosen.length > most)) break;
        const cost = best[i].cost + (used ? used * used / space : 0);
        if (!next[j] || cost < next[j].cost) next[j] = { cost, counts: [...best[i].counts, j - i] };
      }
    }
    best = next;
  }
  return best[n]?.counts ?? null;
}

/**
 * Hangs `items` in a room of size S. An item: { contentW, bayW, side }: the work with its label, the same with the
 * bare wall it needs, and the wall the artist chose, if any. Returns { parts, doorW, moved }, each part with its
 * items from left to right, moved: how many are not on their chosen wall; null if they don't fit.
 */
export function hang(items, S, exitWall, last) {
  if (items.length > MAX_WORKS) return null;
  const { parts, doorW } = stretches(S, exitWall, last);
  const homeless = hangChosen(parts, items);
  const others = items.filter((it) => it.side == null || homeless.includes(it));
  const fill = (counts) => { let i = 0; return parts.map((p, k) => others.slice(i, i += counts[k])); };
  const fits = (lists) => lists.every((l, k) => !l.length || length(l) + length(parts[k].items) <= parts[k].space + FULL);
  let counts = usual(parts, exitWall, others.length);
  if (!counts || !fits(fill(counts))) counts = bySpace(parts, others);
  if (!counts) return null;
  fill(counts).forEach((list, k) => {
    const p = parts[k];
    // a wall the artist has a say in hangs left to right in folder order; the others in walking order
    if (p.items.length) p.items = items.filter((it) => p.items.includes(it) || list.includes(it));
    else p.items = exitWall === 0 ? list.reverse() : list;
  });
  return { parts, doorW, moved: parts.flatMap((p) => p.items.filter((it) => it.side != null && it.side !== p.wall)).length };
}

/** where a stretch's works go: the same bare wall before, between and after them. Returns { x, gap }, x: their left edges */
export function spaceEvenly({ from, to, items }) {
  const gap = (to - from - items.reduce((s, it) => s + it.contentW, 0)) / (items.length + 1);
  let at = from;
  return { gap, x: items.map((it) => { const x = at + gap; at = x + it.contentW; return x; }) };
}

/**
 * Gives every room the smallest size its works fit in. Works that no longer fit the largest go on in a new room
 * right after it. rooms: [{ room, items }], items as for hang(); exitOf(k): the exit wall of the k-th room.
 * Returns [{ room, items, S, exitWall, last }].
 */
export function planRooms(rooms, exitOf, sizes = ROOM_SIZES) {
  const out = [], queue = rooms.map((r) => ({ ...r, source: r.room, part: 1 }));
  while (queue.length) {
    const { room, items, source, part } = queue.shift();
    const exitWall = exitOf(out.length), last = !queue.length;
    // a larger room rather than a work off its chosen wall
    let S = sizes.find((s) => hang(items, s, exitWall, last)?.moved === 0) ?? sizes.find((s) => hang(items, s, exitWall, last));
    let here = items.length;
    if (!S) {
      S = sizes.at(-1);
      do here--; while (here > 0 && !hang(items.slice(0, here), S, exitWall, false));
      if (!here) { // one work too large for any room: a room of its own size
        here = 1;
        const alone = items.length === 1 && last;
        while (!hang(items.slice(0, 1), S, exitWall, alone)) S += 0.5;
      }
    }
    if (here < items.length) queue.unshift({ room: more(source, part + 1), items: items.slice(here), source, part: part + 1 });
    out.push({ room, items: items.slice(0, here), S, exitWall, last: !queue.length });
  }
  return out;
}

// ---------- the building ----------
// Rooms follow the content's room folders in a snake of columns two rooms tall (1 below to 2, right to 3, up to 4,
// right to 5 …). You always come in through a room's south wall; the exit is the wall facing the next room.
const cell = (k) => { const col = Math.floor(k / 2), r = k % 2; return { col, row: col % 2 === 0 ? r : 1 - r }; };

// the wall of a room turned by `yaw` that faces world direction (dx, dz)
function localWall(yaw, dx, dz) {
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  const x = Math.round(c * dx - sn * dz), z = Math.round(sn * dx + c * dz);
  return x < 0 ? 0 : z < 0 ? 1 : x > 0 ? 2 : 3;
}
function turn(k) {
  const c = cell(k), prev = k > 0 ? cell(k - 1) : { col: c.col - 1, row: c.row }, next = cell(k + 1);
  const yaw = Math.atan2(prev.col - c.col, prev.row - c.row); // the entrance faces the way you came from
  return { yaw, exitWall: localWall(yaw, next.col - c.col, next.row - c.row) };
}

/** the walls with a doorway (the last room's exit wall holds the thank-you note) */
export const doorsOf = ({ exitWall, last }) => (last ? [3] : [exitWall, 3]);

/**
 * The whole building. rooms: gallery.json's; frameWidth(name, width, mat): a framed work's outer width.
 * oneSize: every room at least this large, and all alike (the rooms built in code).
 * Returns the rooms: { room, items, S, exitWall, last, yaw, x, z, parts, doorW, moved }, x and z the room's middle.
 */
export function planGallery(rooms, frameWidth, { oneSize = null } = {}) {
  const items = (room) => room.works.map((work) => {
    const w = work.sizeCm.w / 100, h = work.sizeCm.h / 100;
    const contentW = frameWidth(work.frame, w, work.matCm != null ? work.matCm / 100 : null) + LABEL_GAP + LABEL_W;
    return { work, contentW, bayW: contentW + 2 * padding(w, h), side: work.side ?? null };
  });
  const plans = planRooms(rooms.filter((r) => r.works.length).map((room) => ({ room, items: items(room) })), (k) => turn(k).exitWall);
  if (oneSize !== null) { const S = Math.max(oneSize, ...plans.map((p) => p.S)); for (const p of plans) p.S = S; }
  let x = 0, z = 0;
  plans.forEach((p, k) => {
    if (k) { // the doorways are in the middle of the walls: line them up
      const a = cell(k - 1), b = cell(k), d = (plans[k - 1].S + p.S) / 2 + 2 * WALL_T;
      x += (b.col - a.col) * d;
      z += (b.row - a.row) * d;
    }
    Object.assign(p, turn(k), { x, z }, hang(p.items, p.S, p.exitWall, p.last));
  });
  return plans;
}

// the room a full one goes on in. Two dashes: no folder name turns into such an id
const more = (room, n) => ({
  ...room, id: `${room.id}--${n}`,
  title: room.title && Object.fromEntries(Object.entries(room.title).map(([l, t]) => [l, `${t} (${n})`])),
});
/** the id of the room folder a room's works come from */
export const sourceId = (id) => id.replace(/--\d+$/, '');
