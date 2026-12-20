const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto('http://localhost:4173/#/room'); await p.waitForTimeout(6000);
  const data = await p.evaluate(() => {
    const g = window.__gallery;
    const sp = g.spaces[0];
    const loc = (v) => { const l = sp.group.worldToLocal(v.clone()); return [l.x, l.y, l.z]; };
    const dir = (v) => { const l = v.clone().applyAxisAngle({x:0,y:1,z:0, isVector3:true}, 0); return l; };
    const Q = sp.group.quaternion.clone().invert();
    const ldir = (v) => { const l = v.clone().applyQuaternion(Q); return [l.x, l.y, l.z]; };
    const works = g.works.filter((w) => w.space === sp).map((w) => ({
      id: w.data.id, frame: w.data.frame, sizeCm: w.data.sizeCm, matCm: w.data.matCm, image: w.data.image.large,
      center: loc(w.wall.toWorld(w.px, w.cy, 0)), normal: ldir(w.wall.normal), outerW: w.frame.outerW, outerH: w.frame.outerH,
      wallColor: w.data.wall, label: loc(w.label.mesh.getWorldPosition(w.label.mesh.position.clone().set(0,0,0))), labelW: w.label.widthM, labelH: w.label.heightM,
    }));
    const cams = {};
    const take = (name, stop) => { const v = g.viewFor(stop); cams[name] = { pos: loc(v.pos), look: loc(v.look), vfov: v.fov }; };
    const ov = g.stops[sp.stopIndex];
    take('overview', ov);
    g.turn = 1; take('overview-turned', ov); g.turn = 0;
    const ws = g.stops[g.works.find((w) => w.space === sp).stopIndex];
    take('wall', ws);
    g.focused = true; g.zoom = 1; take('close', ws); g.focused = false; g.zoom = 0;
    const wsm = g.stops[g.works.filter((w) => w.space === sp)[1].stopIndex]; take('wall-middle', wsm);
    return { S: g.S, exitWall: sp.exitWall, doorW: sp.doorW, works, cams, aspect: g.camera.aspect };
  });
  require('fs').writeFileSync(process.argv[2], JSON.stringify(data, null, 1));
  await b.close();
})();
