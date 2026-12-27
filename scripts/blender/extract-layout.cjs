// Reads every room's layout and cameras from the built site, for Blender and for the site-vs-Blender check:
//   npm run build && npx vite preview --port 4173 &
//   node scripts/blender/extract-layout.cjs scripts/blender      → layout-room1.json, layout-room2.json …
// SITE: another address than the preview's; QUERY: e.g. baked=0&size=12, every room at 12 m, built in code.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto(`${process.env.SITE || 'http://localhost:4173'}/?${process.env.QUERY || ''}#/room`);
  await p.waitForFunction(() => window.__gallery?.stops.length, null, { timeout: 60000 });
  await p.waitForTimeout(2000);
  const all = await p.evaluate(() => {
    const g = window.__gallery;
    g.parallax = { x: 0, y: 0 };
    return g.spaces.map((sp) => {
      const loc = (v) => { const l = sp.group.worldToLocal(v.clone()); return [l.x, l.y, l.z]; };
      const Q = sp.group.quaternion.clone().invert();
      const ldir = (v) => { const l = v.clone().applyQuaternion(Q); return [l.x, l.y, l.z]; };
      const mine = g.works.filter((w) => w.space === sp);
      const works = mine.map((w) => ({
        id: w.data.id, frame: w.data.frame, sizeCm: w.data.sizeCm, matCm: w.data.matCm, image: w.data.image.large,
        center: loc(w.wall.toWorld(w.px, w.cy, 0)), normal: ldir(w.wall.normal), outerW: w.frame.outerW, outerH: w.frame.outerH,
        wallColor: w.data.wall, label: loc(w.label.mesh.getWorldPosition(w.label.mesh.position.clone().set(0, 0, 0))), labelW: w.label.widthM, labelH: w.label.heightM,
        panel: w.panel ? { center: loc(w.wall.toWorld(w.panel.x, 0, 0)), width: w.panel.width, colour: w.panel.colour } : null,
      }));
      const signs = (sp.last && g.sign ? [g.sign] : []).map((n) => ({ center: loc(n.wall.toWorld(n.x, n.y, 0)), normal: ldir(n.wall.normal), size: n.size }));
      const cams = {};
      const take = (name, stop) => { const v = g.viewFor(stop); cams[name] = { pos: loc(v.pos), look: loc(v.look), vfov: v.fov }; };
      const ov = g.stops[sp.stopIndex];
      g.facing = 1; take('overview', ov); // from the middle of the room: the far wall, then the wall to its right
      g.facing = 2; take('overview-turned', ov); g.facing = 1;
      const ws = g.stops[mine[0].stopIndex];
      take('wall', ws);
      g.zoom = 1; take('close', ws); g.zoom = 0;
      if (mine[1]) take('wall-middle', g.stops[mine[1].stopIndex]);
      // the last room's exit wall holds the thank-you note: no doorway there
      const doors = sp.last ? [3] : [...new Set([sp.exitWall, 3])].sort();
      return { room: sp.index + 1, id: sp.room.id, rebake: Boolean(sp.room.rebake), key: g.bakeKey(sp), baked: Boolean(g.baked), S: sp.S, doors, exitWall: sp.exitWall, last: sp.last, doorW: sp.doorW, works, signs, cams, aspect: g.camera.aspect };
    });
  });
  for (const r of all) {
    require('fs').writeFileSync(`${process.argv[2]}/layout-room${r.room}.json`, `${JSON.stringify(r, null, 1)}\n`);
    console.log(`room ${r.room}: S ${r.S.toFixed(3)}, doors ${r.doors}, works ${r.works.length}`);
  }
  await b.close();
})();
