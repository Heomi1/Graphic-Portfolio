// Runs craft.js and the lightmaps' unpacking away from the page, which stays responsive (see workshop.js).
import * as craft from './craft.js';
import { readLightmap } from './lightmap.js';

const jobs = { ...craft, readLightmap };
const buffers = (v) => (ArrayBuffer.isView(v) ? [v.buffer] : v && typeof v === 'object' ? Object.values(v).flatMap(buffers) : []);
self.onmessage = async ({ data: { id, job, args } }) => {
  try {
    const result = await jobs[job](...args);
    self.postMessage({ id, result }, [...new Set(buffers(result))]);
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
