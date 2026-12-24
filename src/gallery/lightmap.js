import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';

/** downloads a lightmap (EXR) and unpacks it to half floats: { data, width, height } */
export async function readLightmap(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const { data, width, height } = new EXRLoader().parse(await r.arrayBuffer());
  return { data, width, height };
}
