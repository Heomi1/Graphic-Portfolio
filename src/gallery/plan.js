// How works are shared out over a room's walls, and when a room is full. Lengths in metres.
// Walls: west (0), north (1), east (2), south (3); you come in through the south wall.
export const DOOR_W = 1.9;
export const SIGN_W = 3.4;           // the thank-you note in the last room
export const CORNER = 0.9;           // bare wall kept free at each corner
export const DOOR_CLEAR = 0.6;       // bare wall either side of a doorway
export const ROOM_SIZES = [11.368];  // the sizes the rooms are baked at, smallest first
const MAX_WORKS = 20;                // in one room: every lamp costs the graphics card work on every wall
const PAD = { share: 0.5, min: 0.35, max: 0.9 };

/** the bare wall kept on either side of a work (with its label): half its longest side, within limits */
export const padding = (wM, hM) => Math.min(PAD.max, Math.max(PAD.min, PAD.share * Math.max(wM, hM)));

const length = (items) => items.reduce((s, it) => s + it.bayW, 0);

// the stretches of wall works can hang on, in walking order: clockwise from just past the entrance, or
// anticlockwise if the exit is on the left, so that the exit comes as late as possible
function stretches(S, exitWall, last) {
  const doorW = { 3: DOOR_W, [exitWall]: last ? SIGN_W : DOOR_W };
  const side = (wall, half) => {
    const dw = doorW[wall];
    const x0 = half === 'B' ? S / 2 + dw / 2 + DOOR_CLEAR : CORNER;
    const x1 = half === 'A' ? S / 2 - dw / 2 - DOOR_CLEAR : S - CORNER;
    return { wall, half, x0, x1, items: [] };
  };
  const whole = (wall) => (doorW[wall] ? [side(wall, 'A'), side(wall, 'B')] : [side(wall)]);
  const parts = [side(3, 'B'), ...whole(0), ...whole(1), ...whole(2), side(3, 'A')];
  if (exitWall === 0) parts.reverse();
  return { parts, doorW };
}

// the usual hanging: three on a far wall without a door, two beside each door, the rest on the side walls
function usual(parts, doorW, exitWall, n) {
  const counts = [0, 0, 0, 0];
  let left = n;
  const give = (i, k) => { const g = Math.min(k, left); counts[i] += g; left -= g; };
  if (!doorW[1]) give(1, 3);
  give(3, 2);
  give(exitWall, 2);
  const sides = [0, 2].filter((i) => !doorW[i]);
  for (let j = 0; left > 0; j++) give(sides[j % sides.length], 1);
  return parts.map(({ wall, half }) => (half === 'A' ? Math.ceil(counts[wall] / 2) : half === 'B' ? Math.floor(counts[wall] / 2) : counts[wall]));
}

// otherwise by the space there is: every stretch about equally full, the works still in order
function bySpace(parts, items) {
  const n = items.length;
  let best = Array(n + 1).fill(null); // best[i]: the first i works hung on the stretches so far
  best[0] = { cost: 0, counts: [] };
  for (const { x0, x1 } of parts) {
    const room = x1 - x0, next = Array(n + 1).fill(null);
    for (let i = 0; i <= n; i++) {
      if (!best[i]) continue;
      for (let j = i, used = 0; j <= n; used += items[j]?.bayW ?? 0, j++) {
        if (used > Math.max(room, 0) + 1e-6) break;
        const cost = best[i].cost + (used ? used * used / room : 0);
        if (!next[j] || cost < next[j].cost) next[j] = { cost, counts: [...best[i].counts, j - i] };
      }
    }
    best = next;
  }
  return best[n]?.counts ?? null;
}

/** hangs `items` ({ bayW }) in a room of size S. Returns { parts, doorW }, each part with its items from left to right; null if they don't fit */
export function hang(items, S, exitWall, last) {
  if (items.length > MAX_WORKS) return null;
  const { parts, doorW } = stretches(S, exitWall, last);
  const fill = (counts) => { let i = 0; parts.forEach((p, k) => { p.items = items.slice(i, i += counts[k]); }); };
  fill(usual(parts, doorW, exitWall, items.length));
  if (parts.some((p) => length(p.items) > p.x1 - p.x0 + 1e-6)) {
    const counts = bySpace(parts, items);
    if (!counts) return null;
    fill(counts);
  }
  if (exitWall === 0) parts.forEach((p) => p.items.reverse()); // walked past from right to left
  return { parts, doorW };
}

/**
 * Gives every room the smallest size its works fit in. Works that no longer fit the largest go on in a new room
 * right after it. rooms: [{ room, items }]; exitOf(k): the exit wall of the k-th room.
 * Returns [{ room, items, S, exitWall, last }].
 */
export function planRooms(rooms, exitOf, sizes = ROOM_SIZES) {
  const out = [], queue = rooms.map((r) => ({ ...r, source: r.room, part: 1 }));
  while (queue.length) {
    const { room, items, source, part } = queue.shift();
    const exitWall = exitOf(out.length), last = !queue.length;
    let S = sizes.find((s) => hang(items, s, exitWall, last));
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

// the room a full one goes on in. Two dashes: no folder name turns into such an id
const more = (room, n) => ({
  ...room, id: `${room.id}--${n}`,
  title: room.title && Object.fromEntries(Object.entries(room.title).map(([l, t]) => [l, `${t} (${n})`])),
});
/** the id of the room folder a room's works come from */
export const sourceId = (id) => id.replace(/--\d+$/, '');
