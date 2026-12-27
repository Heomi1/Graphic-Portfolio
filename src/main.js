import '@fontsource/cormorant-garamond/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/400-italic.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import './styles.css';

import data from './generated/gallery.json';
import { STRINGS, initialLang } from './i18n.js';
import { GallerySound } from './audio.js';
import { bindInput } from './input.js';
import { Intro } from './intro.js';
import { doorsOf, planGallery, sourceId } from './gallery/plan.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const touchFirst = matchMedia('(pointer: coarse)').matches;
const lowPower = touchFirst || (navigator.hardwareConcurrency || 8) <= 4;

let lang = initialLang();
let gallery = null;
let intro = null;
const sound = new GallerySound();
const allWorks = data.rooms.flatMap((r) => r.works.map((w) => ({ ...w, room: r })));

function t(key) { return STRINGS[lang][key] ?? key; }

// ---------- static UI ----------
function renderStatic() {
  document.documentElement.lang = lang === 'uk' ? 'uk' : 'en';
  const a = data.about;
  document.title = `${a.name[lang]} — ${lang === 'uk' ? 'портфоліо' : 'portfolio'}`;
  $('#brand').textContent = a.name[lang];
  $('#loader-name').textContent = a.name[lang];
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-label]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nLabel)));
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  $('#btn-sound').setAttribute('aria-label', sound.enabled ? t('soundOn') : t('soundOff'));

  $('#about-name').textContent = a.name[lang];
  $('#about-tagline').textContent = a.tagline[lang];
  $('#about-bio').textContent = a.bio[lang];
  $('#about-photo').innerHTML = a.photo
    ? `<img src="${a.photo.large}" alt="${esc(a.name[lang])}" />`
    : `<div class="photo-placeholder">${esc(a.name.en.split(/\s+/).map((s) => s[0]).join('').slice(0, 2))}</div>`;
  const sig = $('#about-signature');
  if (a.signature) { sig.src = a.signature; sig.hidden = false; }

  const links = [];
  if (a.email) links.push({ label: a.email, url: `mailto:${a.email}` });
  links.push(...a.links);
  $('#footer-links').innerHTML = links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('');
  $('#contact-list').innerHTML = links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a></li>`).join('');

  // plain list: for screen readers, and the fallback when WebGL is missing
  $('#list').innerHTML = `<h2>${t('works')}</h2>` + (gallery ? '' : `<p>${t('noWebgl')}</p>`) + data.rooms.map((r) => `
    ${r.title ? `<h3>${esc(r.title[lang])}</h3>` : ''}
    <ul>${r.works.map((w) => `
      <li><figure><img loading="lazy" src="${w.image.preview}" alt="${esc(w.title[lang])}" width="${w.image.width}" height="${w.image.height}" />
      <figcaption><strong>${esc(w.title[lang])}</strong>${[w.year, w.medium[lang], w.sizeLabel].filter(Boolean).map((m) => ` · ${esc(m)}`).join('')}
      ${w.description[lang] ? `<span>${esc(w.description[lang])}</span>` : ''}</figcaption></figure></li>`).join('')}
    </ul>`).join('');

  if (gallery) renderProgress(gallery.stops[gallery.index], gallery.index);
  if (captionWork) renderCaption(captionWork);
  intro?.render();
  setHint();
}

// a long jump between rooms: fade to dark, move while dark, fade back in
let fadeTimer = 0;
function fadeThrough(move) {
  const el = $('#fade');
  el.classList.add('show');
  clearTimeout(fadeTimer);
  fadeTimer = setTimeout(() => {
    move();
    // give the new view a couple of frames to render before lifting the dark
    fadeTimer = setTimeout(() => el.classList.remove('show'), 160);
  }, 520);
}

// the turn arrows: shown only in the middle of a room, where the visitor can turn
function updateTurnButtons() {
  const on = Boolean(gallery?.turnAvailable());
  $('#turn-left').hidden = !on;
  $('#turn-right').hidden = !on;
}
$('#turn-left').addEventListener('click', () => { hideHintSoon(); gallery?.turnBy(-1); });
$('#turn-right').addEventListener('click', () => { hideHintSoon(); gallery?.turnBy(1); });

function setHint() {
  const h = $('#hint');
  const mode = gallery?.mode;
  const key = gallery?.zoom === 2 ? 'closeHint' : gallery?.focused ? 'focusHint'
    : gallery?.stop?.type === 'signoff' ? 'signoffHint'
    : mode === 'overview' ? 'overviewHint'
    : mode === 'wall' ? 'wallHint'
    : 'foyerHint';
  h.textContent = t(touchFirst && STRINGS[lang][`${key}Touch`] ? `${key}Touch` : key);
}

// where the visitor is (entrance, middle of a room, at a wall): a body class for the styles, and the hint
let lastMode = null;
function setMode() {
  const mode = gallery.mode;
  document.body.classList.toggle('at-wall', mode === 'wall');
  if (mode !== lastMode) {
    // a new kind of place: show its hint again for a while
    lastMode = mode;
    document.body.classList.remove('walked');
    setHint();
    hintUntil = performance.now() + 6000;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => document.body.classList.add('walked'), 6000);
  }
}

function renderDots() {
  const dots = $('#dots');
  dots.innerHTML = '';
  gallery.stops.forEach((s, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `dot dot-${s.type}`;
    b.addEventListener('click', () => { hideHintSoon(); gallery.go(i); });
    dots.appendChild(b);
  });
}

function stopName(stop) {
  if (stop.type === 'intro') return t('intro');
  if (stop.type === 'overview') return stop.space.room.title ? `${t('roomView')}: ${stop.space.room.title[lang]}` : t('roomView');
  if (stop.type === 'signoff') return t('thanks');
  return stop.work.data.title[lang];
}

// the address in the URL for a stop: a work's id, a room's id for its middle ('room' for room 1)
function stopId(stop) {
  if (stop.type === 'work') return stop.work.data.id;
  if (stop.type === 'overview') return stop.space.index === 0 ? 'room' : stop.space.room.id;
  if (stop.type === 'signoff') return 'thanks';
  return '';
}

function renderProgress(stop, i) {
  const room = stop.type === 'work' ? stop.work.room : null;
  $('#place').innerHTML = stop.type === 'work'
    ? `${room?.title ? `<span class="room">${esc(room.title[lang])}</span>` : ''}<span class="title">${esc(stop.work.data.title[lang])}${stop.work.data.year ? `, ${esc(stop.work.data.year)}` : ''}</span><span class="count">${stop.work.order + 1} / ${gallery.works.length}</span>`
    : stop.type === 'overview'
      ? `${stop.space.room.title ? `<span class="room">${esc(stop.space.room.title[lang])}</span>` : ''}<span class="count">${esc(t('roomView'))}</span>`
      : `<span class="count">${esc(stopName(stop))}</span>`;
  [...$('#dots').children].forEach((d, k) => d.setAttribute('aria-current', String(k === i)));
  [...$('#dots').children].forEach((d, k) => d.setAttribute('aria-label', stopName(gallery.stops[k])));
  $('#prev').disabled = i === 0;
  $('#next').disabled = i === gallery.stops.length - 1; // the walk ends at the thank-you note
}

// a click / tap on a work's wall label, when standing at it, shows the label as a large on-screen card
let captionWork = null;
function renderCaption(work) {
  captionWork = work;
  const el = $('#caption');
  document.body.classList.toggle('caption-open', !!work);
  if (!work) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<button type="button" class="close icon" aria-label="${esc(t('close'))}">×</button>
    <h3>${esc(work.title[lang])}</h3>
    <p class="meta">${[work.year, work.medium[lang], work.sizeLabel].filter(Boolean).map(esc).join('<br>')}</p>
    ${work.description[lang] ? `<p>${esc(work.description[lang])}</p>` : ''}`;
}
$('#caption').addEventListener('click', () => renderCaption(null));

// the thank-you wall's email address: copy it, and say so
let toastTimer = null;
async function copyEmail(email) {
  try {
    await navigator.clipboard.writeText(email);
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: email });
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  showToast(t('copied'));
}

function showToast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

// F1: hide the menus, hints and arrows for a clean view of the gallery; F1 again brings them back
window.addEventListener('keydown', (e) => {
  if (e.key !== 'F1') return;
  e.preventDefault(); // not the browser's help page
  const clean = document.body.classList.toggle('clean');
  if (clean) showToast(t('cleanOn'));
});

let hintTimer = null;
let hintUntil = 0; // a hint for a newly reached place stays at least this long
function hideHintSoon() {
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => document.body.classList.add('walked'), Math.max(2500, hintUntil - performance.now()));
}

// ---------- dialogs ----------
function openDialog(id) {
  const d = $(id);
  d.showModal();
}
document.querySelectorAll('dialog').forEach((d) => {
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
});
$('#btn-about').addEventListener('click', () => openDialog('#dlg-about'));
$('#btn-contacts').addEventListener('click', () => openDialog('#dlg-contacts'));
$('#brand').addEventListener('click', () => { if (!intro?.active) gallery?.go(0); });
document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => {
  lang = b.dataset.lang;
  localStorage.setItem('lang', lang);
  renderStatic();
  gallery?.setLanguage(lang);
}));
$('#btn-sound').addEventListener('click', () => {
  sound.setEnabled(!sound.enabled);
  $('#btn-sound').setAttribute('aria-pressed', String(sound.enabled));
  renderStatic();
});
$('#prev').addEventListener('click', () => { hideHintSoon(); gallery?.prev(); });
$('#next').addEventListener('click', () => { hideHintSoon(); gallery?.next(); });
$('#btn-room').addEventListener('click', () => { hideHintSoon(); gallery?.toMiddle(); });

// ---------- opening scene ----------
function introText(key) {
  if (key === 'name') return data.about.name[lang];
  if (key === 'cue') return document.body.classList.contains('loading-rooms') ? t('loading') : t(touchFirst ? 'cueTouch' : 'cue');
  return t(key);
}

let resolveReady;
const galleryReady = new Promise((r) => { resolveReady = r; });

async function enterGallery() {
  if (!gallery) {
    $('#loader').classList.remove('done', 'quiet');
    await galleryReady;
    setTimeout(() => $('#loader').classList.add('done'), 350);
  }
  // the gallery opens at the entrance wall
  gallery.go(0, { jump: true, arrive: true });
  lastMode = null; // the hint for where we land starts now, not while the card was up
  setMode();
}

// ---------- boot ----------
function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2'));
  } catch { return false; }
}

// The rooms baked in Blender. If they cannot be shown (files missing, or the works have outgrown the baked
// size), the visitor gets the rooms built in code instead; ?baked=0 shows those on purpose.
// A phone that runs out of memory reloads the page without a word: if the last try never got as far as standing
// steadily in the gallery, this visit uses the lighter rooms too.
const TRY = 'rooms-try';
const session = { get: () => { try { return sessionStorage.getItem(TRY); } catch { return null; } }, set: (v) => { try { sessionStorage.setItem(TRY, v); } catch { /* private window */ } } };
const BAKED = new URLSearchParams(location.search).get('baked') !== '0' && !['started', 'failed'].includes(session.get());
if (session.get() === 'started') session.set('failed');
// how much has loaded (0 to 1), shown on the glass card and the plain loader; null when done
function setLoading(share) {
  const was = document.body.classList.contains('loading-rooms');
  document.body.classList.toggle('loading-rooms', share !== null);
  document.documentElement.style.setProperty('--load', String(share ?? 1));
  if (was !== (share !== null)) intro?.render();
}
async function loadRooms() {
  setLoading(0);
  const [{ loadBaked, BakedRooms }, { default: list }, { frameWidth }] = await Promise.all([import('./gallery/baked.js'), import('./generated/baked.json'), import('./gallery/craft.js')]);
  const rooms = planGallery(data.rooms, frameWidth).map((p) => ({ doors: doorsOf(p), S: p.S }));
  const assets = await loadBaked(list, { rooms, frames: allWorks.map((w) => w.frame), rebaked: Object.keys(list.bounces).filter((id) => data.rooms.some((r) => r.rebake && r.id === sourceId(id))), onProgress: (n, of) => setLoading(n / of) });
  return (o) => new BakedRooms(assets, o);
}
async function bakedGallery(Gallery, options, rooms) {
  try {
    const make = await rooms;
    session.set('started');
    addEventListener('pagehide', () => { if (session.get() === 'started') session.set(''); });
    const g = new Gallery($('#stage'), data, { ...options, baked: make(Gallery.bakedOptions) });
    g.renderer.setAnimationLoop(null);
    await g.baked.warmUp(g.scene, g.camera);
    g.renderer.setAnimationLoop(() => g.tick());
    setTimeout(() => session.set(''), 10000);
    return g;
  } catch (e) {
    console.warn('Baked rooms not shown:', e);
    session.set('');
    $('#stage').querySelectorAll('canvas').forEach((c) => c.remove());
    return null;
  } finally {
    setLoading(null);
  }
}

async function boot() {
  renderStatic();
  if (!webglAvailable()) {
    document.body.classList.add('no-webgl');
    $('#loader').classList.add('done');
    return;
  }
  // a deep link goes straight to its work; otherwise open with the glass card
  const hash = decodeURIComponent(location.hash.replace(/^#\//, ''));
  if (!hash && allWorks.length) {
    $('#intro').hidden = false;
    $('#loader').classList.add('quiet');
    intro = new Intro($('#intro'), { getText: introText, onEnter: enterGallery });
  }

  const rooms = BAKED && loadRooms(); // starts now, alongside the fonts and the rest of the code
  if (rooms) rooms.catch(() => {}); // dealt with in bakedGallery

  // Canvas text needs the web fonts (with Cyrillic) loaded before it is drawn.
  const sample = 'Aa Бб Її Єє';
  const fontsReady = Promise.race([
    Promise.all([
      document.fonts.load(`500 40px "Cormorant Garamond"`, sample),
      document.fonts.load(`600 40px "Cormorant Garamond"`, sample),
      document.fonts.load(`italic 400 40px "Cormorant Garamond"`, sample),
      document.fonts.load(`400 40px Manrope`, sample),
      document.fonts.load(`500 40px Manrope`, sample),
    ]),
    new Promise((r) => setTimeout(r, 2500)),
  ]);
  if (intro) {
    // the card is plain HTML: show it as soon as its font is in, while the 3D scene loads behind
    await Promise.race([document.fonts.load(`500 40px "Cormorant Garamond"`, sample), new Promise((r) => setTimeout(r, 1200))]);
    $('#loader').classList.add('done');
  }
  await fontsReady;

  const { Gallery } = await import('./gallery/scene.js');
  const options = {
    size: +new URLSearchParams(location.search).get('size') || 0, // to lay out rooms for a bake (scripts/bake/plan.mjs)
    lang,
    lowPower,
    onStop: (stop, i) => {
      renderProgress(stop, i);
      $('#live').textContent = stopName(stop);
      setMode();
      setHint();
      updateTurnButtons();
      if (stop.type === 'signoff') { document.body.classList.remove('walked'); hintUntil = performance.now() + 5000; hideHintSoon(); }
      if (captionWork && stop.work?.data !== captionWork) renderCaption(null);
      if (intro?.active) return; // keep the address clean while the opening card is up
      const id = stopId(stop);
      history.replaceState(null, '', id ? `#/${id}` : location.pathname + location.search);
    },
    onFade: fadeThrough,
    onTurn: () => {
      if (captionWork) renderCaption(null);
      setHint();
      updateTurnButtons();
    },
    onFocus: (on) => {
      updateTurnButtons();
      document.body.classList.toggle('focused', on);
      setHint();
    },
    onLabel: (work) => renderCaption(captionWork === work ? null : work),
    onCopyEmail: copyEmail,
    onFootstep: (s) => sound.footstep(s),
    onStopsChanged: () => { if (gallery) { renderDots(); renderProgress(gallery.stops[gallery.index], gallery.index); } },
  };
  gallery = (rooms && await bakedGallery(Gallery, options, rooms)) || new Gallery($('#stage'), data, options);
  window.__gallery = gallery; // handy for debugging in the console
  window.__intro = intro;
  renderDots();

  // deep link: #/room, #/<room id>, #/<room id>/<work>, #/thanks
  const startIndex = hash ? gallery.stops.findIndex((s) => stopId(s) === hash) : 0;
  gallery.go(Math.max(startIndex, 0), { jump: true });
  renderProgress(gallery.stops[gallery.index], gallery.index);

  bindInput($('#stage'), gallery, {
    onActivity: hideHintSoon,
    onEscape: () => { if (!captionWork) return false; renderCaption(null); return true; },
  });
  resolveReady();
  if (!intro) requestAnimationFrame(() => setTimeout(() => $('#loader').classList.add('done'), 350));
}

boot();
