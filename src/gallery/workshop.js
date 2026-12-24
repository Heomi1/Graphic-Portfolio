// Hands slow jobs to a few background workers. Where workers cannot run, the page does the job itself.
const HANDS = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));
let hands = null, broken = typeof Worker === 'undefined', next = 0;
const waiting = new Map();

function hire() {
  return Array.from({ length: HANDS }, () => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.busy = 0;
    w.onmessage = ({ data: { id, result, error } }) => {
      const j = waiting.get(id);
      waiting.delete(id);
      w.busy--;
      if (error) j?.fail(new Error(error)); else j?.done(result);
    };
    w.onerror = (e) => { // the worker itself would not start
      e.preventDefault?.();
      broken = true;
      for (const j of waiting.values()) j.lost();
      waiting.clear();
    };
    return w;
  });
}

async function here(job, args) {
  const jobs = job === 'readLightmap' ? await import('./lightmap.js') : await import('./craft.js');
  return jobs[job](...args);
}

/** runs one of worker.js's jobs */
export function work(job, args) {
  if (broken) return here(job, args);
  try { hands ??= hire(); } catch { broken = true; return here(job, args); }
  return new Promise((done, fail) => {
    const id = next++, w = hands.reduce((a, b) => (b.busy < a.busy ? b : a));
    waiting.set(id, { done, fail, lost: () => here(job, args).then(done, fail) });
    w.busy++;
    w.postMessage({ id, job, args }); // copied, not handed over: the page may still have to do it itself
  });
}
