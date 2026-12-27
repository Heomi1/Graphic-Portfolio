// The gallery's lamps in the browser, with the same strengths and beam shapes as in Blender
// (scripts/blender/build_room.py). The wall-washers are baked into the room's lightmap; the works are not in
// that bake, so their materials work out the washers' light themselves and take the rest from the wall behind.
import * as THREE from 'three';

export const SPOT_CD = 61.8;    // candela at the beam's centre, measured in Blender (spot energy 11000)
export const WASHER_CD = 17.4;  // (washer energy 3100)
export const WASHERS = 4;       // on a work, at most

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

/** a framing spot on a work: an even core just larger than the frame, a steep edge and a faint halo */
export function framingSpot(at, target, size, cd = SPOT_CD) {
  return { pos: at, target, aim: target.clone().sub(at).normalize(), core: Math.atan((size / 2 + 0.3) / at.distanceTo(target)), cd };
}

const SPOT_GLSL = /* glsl */`
uniform vec3 mlSpotPos[ ML_SPOTS ];
uniform vec3 mlSpotAim[ ML_SPOTS ];
uniform vec2 mlSpotBeam[ ML_SPOTS ]; // the core's half angle, candela
float mlSpotlight( const in vec3 toLight, const in vec3 aim, const in vec2 beam ) {
  float c = dot( normalize( -toLight ), aim ), t = acos( clamp( c, -1.0, 1.0 ) ), e = cos( min( beam.x * 2.5, 3.1 ) );
  float k = smoothstep( 0.0, 1.0, ( c - e ) / ( 1.0 - e ) );
  float a = t / beam.x;
  return beam.y * ( 0.9 * exp( -pow( a, 6.0 ) ) + 0.1 * exp( -a * a / 4.0 ) ) * k / dot( toLight, toLight );
}`;
const spotUniforms = (spots) => ({
  mlSpotPos: { value: spots.map((s) => s.pos) }, mlSpotAim: { value: spots.map((s) => s.aim) },
  mlSpotBeam: { value: spots.map((s) => new THREE.Vector2(s.core, s.cd)) },
});

// The baked rooms take no light from three.js' own lamps (those only serve the entrance hall): this stands in
// for its light loop and leaves just the surface's set-up.
function noSceneLights() {
  const src = THREE.ShaderChunk.lights_fragment_begin, cut = src.indexOf('IncidentLight directLight;');
  if (cut < 0) throw new Error('three.js changed its light loop: update noSceneLights()');
  return `${src.slice(0, cut)}
#ifdef STANDARD
  material.multiScatteringCompensation = 1.0 + material.specularColorBlended * ( 1.0 / ( material.dfg.x + material.dfg.y ) - 1.0 );
#endif
vec3 iblIrradiance = vec3( 0.0 );
vec3 irradiance = vec3( 0.0 );
vec3 radiance = vec3( 0.0 );
vec3 clearcoatRadiance = vec3( 0.0 );`;
}
const WORLD_POS = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 mlPos;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nmlPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
};
const direct = (colour, l) => `
    IncidentLight mlLight;
    mlLight.color = vec3( ${colour} );
    mlLight.direction = normalize( ( viewMatrix * vec4( ${l}, 0.0 ) ).xyz );
    mlLight.visible = true;
    RE_Direct( mlLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );`;

/**
 * Lights the room itself (walls, floor, mouldings): its lightmap, plus the spotlights on the works, which are not
 * baked. room: { min, max, capture, bounce }, bounce: the light the room's works send round it, if baked (REBAKE); clip: stop halfway through the doorways, where the next room takes over;
 * reflect: mirror the room in the right place (needs envMap).
 */
export function lightRoom(material, { spots, room, clip = false, reflect = false }) {
  const n = spots.length;
  material.defines = { ...material.defines, ...(n ? { ML_SPOTS: n } : {}), ...(clip ? { ML_CLIP: '' } : {}) };
  material.customProgramCacheKey = () => `room-${n}-${clip}-${reflect}-${Boolean(room.bounce)}`;
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, n ? spotUniforms(spots) : {}, { mlMin: { value: room.min }, mlMax: { value: room.max }, mlCap: { value: room.capture }, ...(room.bounce ? { mlBounce: { value: room.bounce } } : {}) });
    WORLD_POS(sh);
    if (room.bounce) {
      sh.fragmentShader = `uniform sampler2D mlBounce;\n${sh.fragmentShader}`.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#ifdef USE_LIGHTMAP
  irradiance += texture2D( mlBounce, vLightMapUv ).rgb * lightMapIntensity;
#endif`);
    }
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 mlPos;
uniform vec3 mlMin, mlMax, mlCap;${n ? SPOT_GLSL : ''}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
#ifdef ML_CLIP
  vec2 mlOut = max( mlMin.xz - mlPos.xz, mlPos.xz - mlMax.xz );
  if ( max( mlOut.x, mlOut.y ) > 0.3 ) discard;
#endif`)
      .replace('#include <lights_fragment_begin>', `${noSceneLights()}
${n ? `for ( int i = 0; i < ML_SPOTS; i ++ ) {
  vec3 toL = mlSpotPos[ i ] - mlPos;
  float I = mlSpotlight( toL, mlSpotAim[ i ], mlSpotBeam[ i ] );
  if ( I > 0.0005 ) {${direct('I', 'normalize( toL )')}
  }
}` : ''}`);
    if (reflect) sh.fragmentShader = sh.fragmentShader.replace('#include <envmap_physical_pars_fragment>', boxProjected('mlMin', 'mlMax', 'mlCap', 'mlPos'));
  };
  return material;
}

const WASH_GLSL = /* glsl */`
uniform vec3 mlWashPos[ ${WASHERS} ];
uniform vec3 mlWashAim[ ${WASHERS} ];
float mlWasher( const in vec3 toLight, const in vec3 aim ) { // candela towards a point, over distance squared
  float c = dot( normalize( -toLight ), aim );
  float d = degrees( acos( clamp( c, -1.0, 1.0 ) ) );
  float k = smoothstep( 0.0, 1.0, ( c - 0.1736 ) / 0.8264 );
  return ${WASHER_CD.toFixed(2)} * ( 0.7 * exp( -pow( d / 38.0, 6.0 ) ) + 0.3 * exp( -d * d / 4900.0 ) ) * k / dot( toLight, toLight );
}`;

/** the washers that light one wall of the room round `centre`: positions and aims, as wall_washers() in build_room.py places them */
export function washersFor(normal, S, roomH, trackOff, centre = new THREE.Vector3()) {
  const h = S / 2, r = h - trackOff, n = Math.max(2, Math.round((2 * r) / 2.2));
  const along = new THREE.Vector3(0, 1, 0).cross(normal), out = [];
  for (let k = 0; k < n; k++) {
    const u = -r + ((k + 0.5) * 2 * r) / n;
    const base = along.clone().multiplyScalar(u);
    const track = base.clone().addScaledVector(normal, -r).setY(roomH - 0.045);
    const aim = base.clone().addScaledVector(normal, -h).setY(2.2).sub(track).normalize();
    out.push({ pos: track.setY(track.y - 0.156).addScaledVector(aim, 0.077).add(centre), aim });
  }
  return out;
}

/**
 * Lights the material of something on a wall (a frame, picture, label or lettering). It needs lightMap (the
 * room's) with uv1 pointing at the wall behind. opts: normal (the wall's), washers, spots (its own spotlight),
 * room { min, max, capture } for its reflections, and for what lies inside a frame: inverse (world to the work's
 * frame), open (half size of the opening) and lip (the height of the edge that shades it).
 */
// Shadow edges soften with distance from what casts them, as from a lamp with a diffuser: the width of the blur
// is this share of the gap (track lamps with a bare bulb would be nearer 0.05, which looks cut out with a knife).
const SOFT = 0.16;

/** fine detail for close views, which costs nothing from afar as it fades with the texture's smaller copies */
function closeDetail(material, sh) {
  const { grain, weave, mitre } = material.userData;
  if (grain) {
    sh.uniforms.mlGrain = { value: grain.map }; sh.uniforms.mlGrainScale = { value: grain.scale };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
  float mlPore = texture2D( mlGrain, vMapUv * mlGrainScale ).r * 2.0; // average 1
  diffuseColor.rgb *= mlPore;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = min( 1.0, roughnessFactor + 0.5 * ( 1.0 - mlPore ) );`);
  }
  if (weave) {
    sh.uniforms.mlWeave = { value: weave.map }; sh.uniforms.mlWeaveScale = { value: weave.scale };
    const line = 'normal = normalize( tbn * mapN );';
    if (!THREE.ShaderChunk.normal_fragment_maps.includes(line)) throw new Error('three.js changed its normal maps: update closeDetail()');
    // thick paint fills the weave: it shows where the brushwork's own relief is low
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace(line, `
    vec2 mlThread = texture2D( mlWeave, vNormalMapUv * mlWeaveScale ).xy * 2.0 - 1.0;
    mapN.xy += mlThread * ( 1.0 - 0.75 * smoothstep( 0.05, 0.35, length( mapN.xy ) ) );
    ${line}`));
  }
  const pars = `${grain ? 'uniform sampler2D mlGrain; uniform vec2 mlGrainScale;\n' : ''}${weave ? 'uniform sampler2D mlWeave; uniform vec2 mlWeaveScale;\n' : ''}`;
  if (mitre) { // the hairline where two lengths of moulding meet
    sh.vertexShader = sh.vertexShader.replace('#include <uv_pars_vertex>', 'attribute vec2 mitre;\nvarying vec2 mlMitre;\n#include <uv_pars_vertex>')
      .replace('#include <uv_vertex>', 'mlMitre = mitre;\n#include <uv_vertex>');
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
  float mlGap = mlMitre.y - abs( mlMitre.x ), mlLine = max( 0.00035, fwidth( mlGap ) );
  diffuseColor.rgb *= 1.0 - ${mitre.toFixed(2)} * ( 0.00035 / mlLine ) * ( 1.0 - smoothstep( 0.0, mlLine * 1.5, mlGap ) );`);
  }
  sh.fragmentShader = `${pars}${mitre ? 'varying vec2 mlMitre;\n' : ''}${sh.fragmentShader}`;
}

export function lightWork(material, { normal, washers, spots, room, inverse = null, open = null, lip = 0 }) {
  const near = washers.slice(0, WASHERS), n = spots.length;
  while (near.length < WASHERS) near.push({ pos: new THREE.Vector3(0, 1e4, 0), aim: new THREE.Vector3(0, 1, 0) });
  const uniforms = {
    mlWashPos: { value: near.map((w) => w.pos) }, mlWashAim: { value: near.map((w) => w.aim) }, ...(n ? spotUniforms(spots) : {}),
    mlWall: { value: normal }, mlMin: { value: room.min }, mlMax: { value: room.max }, mlCap: { value: room.capture },
    ...(open ? { mlInv: { value: inverse }, mlOpen: { value: open }, mlLip: { value: lip } } : {}),
  };
  material.defines = { ...material.defines, ...(n ? { ML_SPOTS: n } : {}) };
  const { grain, weave, mitre } = material.userData;
  material.customProgramCacheKey = () => `work-${n}-${Boolean(open)}-${Boolean(grain)}-${Boolean(weave)}-${mitre || 0}`;
  const vis = open ? ' * mlVis( l )' : '';
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    WORLD_POS(sh);
    closeDetail(material, sh);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 mlPos;
uniform vec3 mlWall, mlMin, mlMax, mlCap;${WASH_GLSL}${n ? SPOT_GLSL : ''}
${open ? `uniform mat4 mlInv;
uniform vec2 mlOpen;
uniform float mlLip;
float mlVis( const in vec3 l ) { // the frame's edge shades what lies inside it
  vec3 p = ( mlInv * vec4( mlPos, 1.0 ) ).xyz, d = ( mlInv * vec4( l, 0.0 ) ).xyz;
  vec2 e = mlOpen - abs( p.xy + d.xy / max( d.z, 0.05 ) * mlLip );
  float w = 0.0008 + ${(SOFT / 2).toFixed(3)} * mlLip;
  return smoothstep( -w, w, e.x ) * smoothstep( -w, w, e.y );
}` : ''}`)
      .replace('#include <envmap_physical_pars_fragment>', boxProjected('mlMin', 'mlMax', 'mlCap', 'mlPos'))
      .replace('#include <lights_fragment_begin>', noSceneLights())
      .replace('#include <lights_fragment_maps>', `
#ifdef USE_LIGHTMAP
  vec3 mlE = texture2D( lightMap, vLightMapUv ).rgb * lightMapIntensity;
  float mlDirect = 0.0;
  for ( int i = 0; i < ${WASHERS}; i ++ ) {
    vec3 toL = mlWashPos[ i ] - mlPos, l = normalize( toL );
    float I = mlWasher( toL, mlWashAim[ i ] );
    mlDirect += I * max( dot( l, mlWall ), 0.0 );${direct(`I${vis}`, 'l')}
  }
${n ? `  for ( int i = 0; i < ML_SPOTS; i ++ ) {
    vec3 toL = mlSpotPos[ i ] - mlPos, l = normalize( toL );
    float I = mlSpotlight( toL, mlSpotAim[ i ], mlSpotBeam[ i ] );${direct(`I${vis}`, 'l')}
  }` : ''}
  irradiance += max( mlE - vec3( mlDirect ), 0.08 * mlE ); // what the room bounces back
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
  #ifdef USE_CLEARCOAT
    clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );
  #endif
#endif`);
  };
  return material;
}

/** the lamps themselves: a stem, a can and a lit lens at each position, and the track they hang from. The cans
 * are lit by the room round them: give the returned `materials` its envMap. */
export function trackLamps(lamps, S, roomH, trackOff, room) {
  const g = new THREE.Group(), r = S / 2 - trackOff, w = 0.035;
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d1b19, roughness: 0.4 });
  const can = new THREE.MeshStandardMaterial({ color: 0xe9e6e0, roughness: 0.4 });
  for (const m of [dark, can]) lightRoom(m, { spots: [], room });
  const lens = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 0.86).multiplyScalar(6) });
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
  return { group: g, materials: [dark, can] };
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
export function wallShadow({ lightMap, outerW, outerH, depth, standoff, washers, normal, spot, inverse, pad = 0.35 }) {
  const near = washers.slice(0, WASHERS);
  while (near.length < WASHERS) near.push({ pos: new THREE.Vector3(0, 1e4, 0), aim: new THREE.Vector3(0, 1, 0) });
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true, toneMapped: false,
    uniforms: {
      mlWashPos: { value: near.map((w) => w.pos) }, mlWashAim: { value: near.map((w) => w.aim) },
      lm: { value: lightMap }, wall: { value: normal }, inv: { value: inverse }, half2: { value: new THREE.Vector2(outerW / 2, outerH / 2) },
      z: { value: new THREE.Vector2(standoff, depth) }, spot: { value: spot.pos }, target: { value: spot.target }, core: { value: spot.core },
    },
    vertexShader: `attribute vec2 uv1; varying vec2 vUv1; varying vec3 vP; varying vec2 vXY;
void main() { vUv1 = uv1; vXY = position.xy; vec4 w = modelMatrix * vec4( position, 1.0 ); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec2 vUv1; varying vec3 vP; varying vec2 vXY;
uniform sampler2D lm; uniform vec3 wall, spot, target; uniform mat4 inv; uniform vec2 half2, z; uniform float core;
${WASH_GLSL}
// How much of a lamp the frame's box hides. Seen along the light, each depth z of the box throws its outline on the
// wall, shifted by k * z and blurred in proportion to z; the point is as dark as the darkest of them. That one is
// at the front or back of the box, or where the ray crosses its middle or passes equally far outside two sides.
vec2 shift;
float cover( float at ) {
  float zz = clamp( at, z.x, z.y ), w = 0.0006 + ${(SOFT / 2).toFixed(3)} * zz;
  vec2 e = half2 - abs( vXY + shift * zz );
  return smoothstep( -w, w, e.x ) * smoothstep( -w, w, e.y );
}
float over( float v ) { return abs( v ) < 1e-4 ? 1e-4 : v; }
float blocked( vec3 l ) {
  vec3 d = ( inv * vec4( l, 0.0 ) ).xyz;
  shift = d.xy / max( d.z, 0.05 );
  vec2 side = sign( vXY ), out2 = abs( vXY ) - half2, k = side * shift;
  float c = max( cover( z.x ), cover( z.y ) );
  c = max( c, cover( -vXY.x / over( shift.x ) ) );
  c = max( c, cover( -vXY.y / over( shift.y ) ) );
  return max( c, cover( ( out2.y - out2.x ) / over( k.x - k.y ) ) );
}
void main() {
  // nothing behind the work itself: from far off or from the side it could show through a thin label
  if ( all( lessThan( abs( vXY ), half2 - z.x ) ) ) discard;
  vec3 E = texture2D( lm, vUv1 ).rgb * ${Math.PI.toFixed(5)}; // the bounced light left in the shade is warmer
  float lost = 0.0, washed = 0.0;
  for ( int i = 0; i < ${WASHERS}; i ++ ) {
    vec3 t = mlWashPos[ i ] - vP, l = normalize( t );
    float w = mlWasher( t, mlWashAim[ i ] ) * max( dot( l, wall ), 0.0 );
    washed += w; lost += w * blocked( l );
  }
  vec3 s = spot - vP, sl = normalize( s );
  float a = acos( clamp( dot( sl, normalize( spot - target ) ), -1.0, 1.0 ) );
  float lit = ${spot.cd.toFixed(1)} * exp( -pow( a / core, 6.0 ) ) * max( dot( sl, wall ), 0.0 ) / dot( s, s );
  lost += lit * blocked( sl );
  // bounced light is blocked close to the frame too
  vec2 q = max( abs( vXY ) - half2, 0.0 );
  float ao = 0.4 * exp( -length( q ) / ( z.y * 0.7 ) );
  lost += max( E.g - washed, 0.0 ) * ao;
  lost *= 0.88; // the spotlights' own bounce is not in the bake: it lifts the shade a little
  vec3 k = clamp( 1.0 - lost / max( E + lit, vec3( 1e-3 ) ), 0.0, 1.0 );
  vec2 f = smoothstep( vec2( 0.0 ), vec2( ${(pad * 0.28).toFixed(4)} ), half2 + ${pad.toFixed(3)} - abs( vXY ) );
  gl_FragColor = vec4( pow( mix( vec3( 1.0 ), k, f.x * f.y ), vec3( 1.0 / 2.2 ) ), 1.0 );
}`,
  });
  const o = new THREE.Mesh(new THREE.PlaneGeometry(outerW + 2 * pad, outerH + 2 * pad), m);
  o.position.z = 0.0008;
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

/** gives every mesh of `group` its uv1 on the wall's lightmap; inv: world to the frame toUV works in */
export function setWallUV(group, toUV, inv) {
  group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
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
