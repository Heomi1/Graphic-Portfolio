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

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const touchFirst = matchMedia('(pointer: coarse)').matches;
const lowPower = touchFirst || (navigator.hardwareConcurrency || 8) <= 4;

let lang = initialLang();
let gallery = null;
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
  setHint();
}

function setHint() {
  const h = $('#hint');
  h.textContent = gallery?.focused ? t('focusHint') : (touchFirst ? t('hintTouch') : t('hint'));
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
  if (stop.type === 'end') return t('end');
  if (stop.type === 'room') return stop.room.title[lang];
  return stop.work.data.title[lang];
}

function renderProgress(stop, i) {
  const workIdx = allWorks.findIndex((w) => stop.type === 'work' && w.id === stop.work.data.id);
  const room = stop.type === 'work' ? stop.work.room : stop.type === 'room' ? stop.room : null;
  $('#place').innerHTML = stop.type === 'work'
    ? `${room?.title ? `<span class="room">${esc(room.title[lang])}</span>` : ''}<span class="title">${esc(stop.work.data.title[lang])}${stop.work.data.year ? `, ${esc(stop.work.data.year)}` : ''}</span><span class="count">${workIdx + 1} / ${allWorks.length}</span>`
    : `<span class="count">${esc(stopName(stop))}</span>`;
  [...$('#dots').children].forEach((d, k) => d.setAttribute('aria-current', String(k === i)));
  [...$('#dots').children].forEach((d, k) => d.setAttribute('aria-label', stopName(gallery.stops[k])));
  $('#prev').disabled = i === 0;
  $('#next').disabled = i === gallery.stops.length - 1;
}

// on phones the walk-up view shows the painting alone, with its label as an on-screen card
let captionWork = null;
function renderCaption(work) {
  captionWork = work;
  const el = $('#caption');
  if (!work) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<h3>${esc(work.title[lang])}</h3>
    <p class="meta">${[work.year, work.medium[lang], work.sizeLabel].filter(Boolean).map(esc).join('<br>')}</p>
    ${work.description[lang] ? `<p>${esc(work.description[lang])}</p>` : ''}`;
}

let hintTimer = null;
function hideHintSoon() {
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => document.body.classList.add('walked'), 2500);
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
$('#brand').addEventListener('click', () => gallery?.go(0));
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

// ---------- boot ----------
function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

async function boot() {
  renderStatic();
  if (!webglAvailable()) {
    document.body.classList.add('no-webgl');
    $('#loader').classList.add('done');
    return;
  }
  // Canvas text needs the web fonts (with Cyrillic) loaded before it is drawn.
  const sample = 'Aa Бб Її Єє';
  await Promise.race([
    Promise.all([
      document.fonts.load(`500 40px "Cormorant Garamond"`, sample),
      document.fonts.load(`600 40px "Cormorant Garamond"`, sample),
      document.fonts.load(`italic 400 40px "Cormorant Garamond"`, sample),
      document.fonts.load(`400 40px Manrope`, sample),
      document.fonts.load(`500 40px Manrope`, sample),
    ]),
    new Promise((r) => setTimeout(r, 2500)),
  ]);

  const { Gallery } = await import('./gallery/scene.js');
  gallery = new Gallery($('#stage'), data, {
    lang,
    lowPower,
    onStop: (stop, i) => {
      renderProgress(stop, i);
      $('#live').textContent = stopName(stop);
      const id = stop.type === 'work' ? stop.work.data.id : stop.type === 'room' ? `room/${stop.room.id}` : '';
      history.replaceState(null, '', id ? `#/${id}` : location.pathname);
    },
    onFocus: (on, stop) => {
      document.body.classList.toggle('focused', on);
      renderCaption(on ? stop.work.data : null);
      setHint();
    },
    onFootstep: (s) => sound.footstep(s),
    onStopsChanged: () => { if (gallery) { renderDots(); renderProgress(gallery.stops[gallery.index], gallery.index); } },
  });
  window.__gallery = gallery; // handy for debugging in the console
  renderDots();

  // deep link: #/room/work
  const hash = decodeURIComponent(location.hash.replace(/^#\//, ''));
  const startIndex = hash ? gallery.stops.findIndex((s) => (s.type === 'work' && s.work.data.id === hash) || (s.type === 'room' && `room/${s.room.id}` === hash)) : 0;
  gallery.go(Math.max(startIndex, 0), { jump: true });
  renderProgress(gallery.stops[gallery.index], gallery.index);

  bindInput($('#stage'), gallery, { onActivity: hideHintSoon });
  requestAnimationFrame(() => setTimeout(() => $('#loader').classList.add('done'), 350));
}

boot();
