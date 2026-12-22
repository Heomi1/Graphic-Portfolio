// The gallery's lamps in the browser, with the same strengths and beam shapes as in Blender
// (scripts/blender/build_room.py). The wall-washers are baked into the room's lightmap; the works are not in
// that bake, so their materials work out the washers' light themselves and take the rest from the wall behind.
import * as THREE from 'three';

export const SPOT_CD = 61.8;    // candela at the beam's centre, measured in Blender (spot energy 11000)
export const WASHER_CD = 17.4;  // (washer energy 3100)
const WASHERS = 4;              // per wall

/**
 * The camera's white balance, as in the Blender renders (2800 K, tint -10, under 3000 K lamps): applied to the
 * finished light just before tone mapping. Measured against those renders. Call before any material compiles.
 */
export function whiteBalance([r, g, b] = [1.04, 1.11, 1.2]) {
  const line = 'color *= toneMappingExposure;', src = THREE.ShaderChunk.tonemapping_pars_fragment;
  const at = src.indexOf(line, src.indexOf('vec3 NeutralToneMapping'));
  if (at < 0) throw new Error('three.js changed its tone mapping: update whiteBalance()');
  THREE.ShaderChunk.tonemapping_pars_fragment = `${src.slice(0, at)}color *= vec3( ${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)} );\n\t${src.slice(at)}`;
}

const spotShape = (t, core) => {
  const c = Math.cos(core * 2.5), k = Math.min(1, Math.max(0, (Math.cos(t) - c) / (1 - c)));
  return (0.9 * Math.exp(-((t / core) ** 6)) + 0.1 * Math.exp(-((t / (2 * core)) ** 2))) * k * k * (3 - 2 * k);
};

/** a framing spot on a work: an even core just larger than the frame, a steep edge and a faint halo */
export function framingSpot(at, target, size, { colour = new THREE.Color(1, 1, 1), shadow = 2048 } = {}) {
  const core = Math.atan((size / 2 + 0.3) / at.distanceTo(target)), angle = Math.min(core * 2.2, 1.2);
  const N = 256, px = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const r = Math.hypot((x + 0.5) / N - 0.5, (y + 0.5) / N - 0.5) * 2;
    px.fill(255 * spotShape(Math.atan(r * Math.tan(angle)), core), (y * N + x) * 4, (y * N + x) * 4 + 4);
  }
  const map = new THREE.DataTexture(px, N, N);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const s = new THREE.SpotLight(colour, SPOT_CD, 0, angle, 0.05, 2);
  s.map = map;
  s.position.copy(at); s.target.position.copy(target);
  s.castShadow = true;
  s.shadow.mapSize.set(shadow, shadow);
  s.shadow.camera.near = 1; s.shadow.camera.far = 7;
  s.shadow.bias = -0.00004; s.shadow.normalBias = 0.0012; s.shadow.radius = 1.6;
  s.userData.core = core;
  return s;
}

const WASH_GLSL = /* glsl */`
uniform vec3 mlWashPos[ ${WASHERS} ];
uniform vec3 mlWashAim[ ${WASHERS} ];
uniform vec3 mlTint;
float mlWasher( const in vec3 toLight, const in vec3 aim ) { // candela towards a point, over distance squared
  float c = dot( normalize( -toLight ), aim );
  float d = degrees( acos( clamp( c, -1.0, 1.0 ) ) );
  float k = smoothstep( 0.0, 1.0, ( c - 0.1736 ) / 0.8264 );
  return ${WASHER_CD.toFixed(2)} * ( 0.7 * exp( -pow( d / 38.0, 6.0 ) ) + 0.3 * exp( -d * d / 4900.0 ) ) * k / dot( toLight, toLight );
}`;

/** the washers that light one wall: positions and aims, as wall_washers() in build_room.py places them */
export function washersFor(normal, S, roomH, trackOff) {
  const h = S / 2, r = h - trackOff, n = Math.max(2, Math.round((2 * r) / 2.2));
  const along = new THREE.Vector3(0, 1, 0).cross(normal), out = [];
  for (let k = 0; k < n; k++) {
    const u = -r + ((k + 0.5) * 2 * r) / n;
    const base = along.clone().multiplyScalar(u);
    const track = base.clone().addScaledVector(normal, -r).setY(roomH - 0.045);
    const aim = base.clone().addScaledVector(normal, -h).setY(2.2).sub(track).normalize();
    out.push({ pos: track.setY(track.y - 0.156).addScaledVector(aim, 0.077), aim });
  }
  return out;
}

/**
 * Lights a work's material like the wall it hangs on. The material needs lightMap (the room's) with uv1
 * pointing at the wall behind. opts: normal (the wall's), washers, tint, room { min, max, capture } for its
 * reflections, and for pictures: inverse (world to the work's frame), open (half size of the opening), lip, spot.
 */
export function lightWork(material, { normal, washers, tint, room, inverse = null, open = null, lip = 0, spot = null }) {
  const near = washers.slice(0, WASHERS);
  while (near.length < WASHERS) near.push({ pos: new THREE.Vector3(0, 1e4, 0), aim: new THREE.Vector3(0, 1, 0) });
  const uniforms = {
    mlWashPos: { value: near.map((w) => w.pos) }, mlWashAim: { value: near.map((w) => w.aim) },
    mlTint: { value: tint }, mlWall: { value: normal },
    mlMin: { value: room.min }, mlMax: { value: room.max }, mlCap: { value: room.capture },
    mlInv: { value: inverse || new THREE.Matrix4() }, mlOpen: { value: open || new THREE.Vector2() }, mlLip: { value: lip }, mlSpot: { value: spot || new THREE.Vector3() },
  };
  material.defines = { ...material.defines, ...(open ? { ML_PICTURE: '' } : {}) };
  material.customProgramCacheKey = () => `museum${open ? '-picture' : ''}`;
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 mlPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nmlPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 mlPos;
uniform vec3 mlWall, mlMin, mlMax, mlCap, mlSpot;
uniform mat4 mlInv;
uniform vec2 mlOpen;
uniform float mlLip;${WASH_GLSL}
float mlVis( const in vec3 l ) { // the frame's edge shades the picture
  vec3 p = ( mlInv * vec4( mlPos, 1.0 ) ).xyz, d = ( mlInv * vec4( l, 0.0 ) ).xyz;
  vec2 e = mlOpen - abs( p.xy + d.xy / max( d.z, 0.05 ) * mlLip );
  return smoothstep( -0.004, 0.004, e.x ) * smoothstep( -0.004, 0.004, e.y );
}`)
      .replace('#include <envmap_physical_pars_fragment>', boxProjected('mlMin', 'mlMax', 'mlCap', 'mlPos'))
      .replace('#include <lights_fragment_maps>', `
#ifdef ML_PICTURE // so far only the spotlight has been added
  float mlS = mlVis( normalize( mlSpot - mlPos ) );
  reflectedLight.directDiffuse *= mlS;
  reflectedLight.directSpecular *= mlS;
#endif
#ifdef USE_LIGHTMAP
  vec3 mlE = texture2D( lightMap, vLightMapUv ).rgb * lightMapIntensity;
  float mlDirect = 0.0;
  for ( int i = 0; i < ${WASHERS}; i ++ ) {
    vec3 toL = mlWashPos[ i ] - mlPos;
    float I = mlWasher( toL, mlWashAim[ i ] );
    vec3 l = normalize( toL );
    mlDirect += I * max( dot( l, mlWall ), 0.0 );
    float vis = 1.0;
    #ifdef ML_PICTURE
      vis = mlVis( l );
    #endif
    IncidentLight mlLight;
    mlLight.color = I * vis * mlTint;
    mlLight.direction = normalize( ( viewMatrix * vec4( l, 0.0 ) ).xyz );
    mlLight.visible = true;
    RE_Direct( mlLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
  irradiance += max( mlE - vec3( mlDirect ), 0.08 * mlE ) * mlTint; // what the room bounces back
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
  #ifdef USE_CLEARCOAT
    clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );
  #endif
#endif`);
  };
}

/** the lamps themselves: a stem, a can and a lit lens at each position, and the track they hang from */
export function trackLamps(lamps, S, roomH, trackOff) {
  const g = new THREE.Group(), r = S / 2 - trackOff, w = 0.035;
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d1b19, roughness: 0.4 });
  const can = new THREE.MeshStandardMaterial({ color: 0xe9e6e0, roughness: 0.4 });
  const lens = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 0.86).multiplyScalar(6) });
  // the track is lit only by the room's bounce, so its colours are given directly
  dark.emissive.set(0x1d1b19); dark.emissiveIntensity = 0.35;
  can.emissive.set(0xe6c8a0); can.emissiveIntensity = 0.32;
  for (const [x, z, a, b] of [[0, -r, 2 * r + w, w], [0, r, 2 * r + w, w], [-r, 0, w, 2 * r - w], [r, 0, w, 2 * r - w]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(a, 0.045, b), dark);
    m.position.set(x, roomH - 0.0225, z); g.add(m);
  }
  for (const { pos, aim, radius, length } of lamps) {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.13, 8), dark);
    const c = pos.clone().addScaledVector(aim, -length / 2);
    stem.position.set(c.x, roomH - 0.11, c.z); g.add(stem);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 24), can);
    body.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aim); body.position.copy(c); g.add(body);
    const l = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.82, 24), lens);
    l.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), aim); l.position.copy(pos).addScaledVector(aim, 0.002); g.add(l);
  }
  return g;
}

/** three.js' reflection lookup, corrected for a box-shaped room captured from `cap` */
export function boxProjected(min, max, cap, pos) {
  const line = 'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );';
  const src = THREE.ShaderChunk.envmap_physical_pars_fragment;
  if (!src.includes(line)) throw new Error('three.js changed its environment lookup: update boxProjected()');
  return src.replaceAll(line, `${line}
    vec3 bpA = ( ${max} - ${pos} ) / reflectVec, bpB = ( ${min} - ${pos} ) / reflectVec;
    vec3 bpT = mix( bpB, bpA, step( vec3( 0.0 ), reflectVec ) );
    reflectVec = ${pos} + reflectVec * min( min( bpT.x, bpT.y ), bpT.z ) - ${cap};`);
}

/**
 * The shadow a framed work throws on the wall, from the washers and from its own spotlight, plus the darkening
 * right behind the frame. A plane just off the wall that multiplies what is behind it. Worked out exactly from
 * the lamps' positions, so it has none of a shadow map's steps or grain; the walls need not receive shadows.
 */
export function wallShadow({ lightMap, outerW, outerH, depth, standoff, washers, normal, spot, spotCore, inverse }) {
  const near = washers.slice(0, WASHERS);
  while (near.length < WASHERS) near.push({ pos: new THREE.Vector3(0, 1e4, 0), aim: new THREE.Vector3(0, 1, 0) });
  const pad = 0.35;
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true, toneMapped: false,
    uniforms: {
      mlWashPos: { value: near.map((w) => w.pos) }, mlWashAim: { value: near.map((w) => w.aim) }, mlTint: { value: new THREE.Color(1, 1, 1) },
      lm: { value: lightMap }, wall: { value: normal }, inv: { value: inverse }, half2: { value: new THREE.Vector2(outerW / 2, outerH / 2) },
      z: { value: new THREE.Vector2(standoff, depth) }, spot: { value: spot }, target: { value: spot.clone() }, core: { value: spotCore },
    },
    vertexShader: `attribute vec2 uv1; varying vec2 vUv1; varying vec3 vP; varying vec2 vXY;
void main() { vUv1 = uv1; vXY = position.xy; vec4 w = modelMatrix * vec4( position, 1.0 ); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec2 vUv1; varying vec3 vP; varying vec2 vXY;
uniform sampler2D lm; uniform vec3 wall, spot, target; uniform mat4 inv; uniform vec2 half2, z; uniform float core;
${WASH_GLSL}
float blocked( vec3 l ) { // how much of the ray towards the light runs through the frame's box
  vec3 d = ( inv * vec4( l, 0.0 ) ).xyz;
  vec2 k = d.xy / max( d.z, 0.05 );
  k = mix( vec2( 1e-5 ), k, step( vec2( 1e-5 ), abs( k ) ) );
  vec2 a = ( -half2 - vXY ) / k, b = ( half2 - vXY ) / k, lo = min( a, b ), hi = max( a, b );
  float run = min( min( hi.x, hi.y ), z.y ) - max( max( lo.x, lo.y ), z.x );
  return smoothstep( 0.0, 0.004, run );
}
void main() {
  vec3 E = texture2D( lm, vUv1 ).rgb * ${Math.PI.toFixed(5)}; // the bounced light left in the shade is warmer
  float lost = 0.0, washed = 0.0;
  for ( int i = 0; i < ${WASHERS}; i ++ ) {
    vec3 t = mlWashPos[ i ] - vP, l = normalize( t );
    float w = mlWasher( t, mlWashAim[ i ] ) * max( dot( l, wall ), 0.0 );
    washed += w; lost += w * blocked( l );
  }
  vec3 s = spot - vP, sl = normalize( s );
  float a = acos( clamp( dot( sl, normalize( spot - target ) ), -1.0, 1.0 ) );
  float lit = ${SPOT_CD.toFixed(1)} * exp( -pow( a / core, 6.0 ) ) * max( dot( sl, wall ), 0.0 ) / dot( s, s );
  lost += lit * blocked( sl );
  // bounced light is blocked close to the frame too
  vec2 q = max( abs( vXY ) - half2, 0.0 );
  float ao = 0.4 * exp( -length( q ) / ( z.y * 0.7 ) );
  lost += max( E.g - washed, 0.0 ) * ao;
  lost *= 0.88; // the spotlights' own bounce is not in the bake: it lifts the shade a little
  vec3 k = clamp( 1.0 - lost / max( E + lit, vec3( 1e-3 ) ), 0.0, 1.0 );
  vec2 f = smoothstep( vec2( 0.0 ), vec2( 0.1 ), half2 + ${pad.toFixed(2)} - abs( vXY ) );
  gl_FragColor = vec4( pow( mix( vec3( 1.0 ), k, f.x * f.y ), vec3( 1.0 / 2.2 ) ), 1.0 );
}`,
  });
  const o = new THREE.Mesh(new THREE.PlaneGeometry(outerW + 2 * pad, outerH + 2 * pad), m);
  o.position.z = 0.0008;
  o.userData.setTarget = (v) => m.uniforms.target.value.copy(v);
  return o;
}

/**
 * Finds where the room's lightmap covers the wall behind a work: returns (x, y) in the work's own frame -> uv1.
 * One flat wall is one flat piece of the lightmap, so three hits give the whole mapping.
 */
export function wallUV(shell, centre, normal) {
  const right = new THREE.Vector3(0, 1, 0).cross(normal).normalize(), up = new THREE.Vector3(0, 1, 0);
  const ray = new THREE.Raycaster();
  const hit = (x, y) => {
    ray.set(centre.clone().addScaledVector(right, x).addScaledVector(up, y).addScaledVector(normal, 0.2), normal.clone().negate());
    const h = ray.intersectObject(shell, true)[0];
    if (!h?.uv1) throw new Error('no baked wall behind this work');
    return h.uv1;
  };
  const d = 0.15, o = hit(0, 0), x = hit(d, 0).clone().sub(o).divideScalar(d), y = hit(0, d).clone().sub(o).divideScalar(d);
  return (px, py) => [o.x + px * x.x + py * y.x, o.y + px * x.y + py * y.y];
}

/** gives every mesh of a work its uv1 on the wall's lightmap */
export function setWallUV(group, toUV) {
  group.updateMatrixWorld(true);
  const inv = group.matrixWorld.clone().invert(), v = new THREE.Vector3();
  group.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv);
      uv.set(toUV(v.x, v.y), i * 2);
    }
    o.geometry.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
  });
}
