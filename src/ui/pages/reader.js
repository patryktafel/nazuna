/* Tryb czytania (nazuna://reader/?url=...). Artykul wyluskany z otwartej strony
   czeka w procesie glownym (main/czytnik.js) i przychodzi tu jako tekst HTML.

   Ta strona ma dostep do polecen programu, a tresc pochodzi z internetu, wiec
   HTML artykulu NIGDY nie jest wstawiany wprost. Najpierw jest czytany przez
   DOMParser (dokument martwy: skrypty sie nie wykonuja, obrazki nie laduja),
   a potem przepisywany element po elemencie: powstaja tylko znaczniki z listy
   DOZWOLONE, z atrybutami z listy, a adresy linkow i obrazkow musza byc
   http(s). Znaczniki spoza listy znikaja, a ich tekst zostaje; skrypty, style,
   ramki i formularze znikaja razem z zawartoscia. Identyfikatory, klasy i
   style ze strony nie sa przenoszone. */
const page = document.getElementById('page');

const adresStrony = (() => {
  try { const u = new URL(location.href).searchParams.get('url') || ''; return /^https?:\/\//i.test(u) ? u : ''; } catch (_) { return ''; }
})();

const DOZWOLONE = new Set(['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's', 'sub', 'sup', 'small', 'mark', 'abbr', 'cite', 'q', 'time',
  'a', 'img', 'figure', 'figcaption', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'span', 'div', 'section', 'article']);
const USUWANE = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'noscript', 'template', 'svg', 'math',
  'form', 'input', 'button', 'select', 'option', 'textarea', 'link', 'meta', 'base', 'head', 'title', 'video', 'audio', 'source', 'track',
  'canvas', 'dialog', 'slot', 'portal', 'marquee']);
const MAKS_WEZLOW = 60000;
const MAKS_GLEBOKOSC = 120;

function bezpiecznyAdres(wartosc, obrazek) {
  const tekst = String(wartosc || '').trim();
  if (!tekst) return null;
  try {
    const u = new URL(tekst, adresStrony || undefined);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
  } catch (_) {}
  if (obrazek && /^data:image\/(png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(tekst) && tekst.length < 3000000) return tekst;
  return null;
}

function przepisz(zrodlo, cel, licznik, glebokosc) {
  for (const wezel of zrodlo.childNodes) {
    if (licznik.n++ > MAKS_WEZLOW) return;
    if (wezel.nodeType === Node.TEXT_NODE) { cel.appendChild(document.createTextNode(wezel.nodeValue)); continue; }
    if (wezel.nodeType !== Node.ELEMENT_NODE) continue;
    const nazwa = wezel.namespaceURI === 'http://www.w3.org/1999/xhtml' ? wezel.localName : '';
    if (!nazwa || USUWANE.has(nazwa)) continue;
    if (glebokosc > MAKS_GLEBOKOSC) continue;
    if (!DOZWOLONE.has(nazwa)) { przepisz(wezel, cel, licznik, glebokosc + 1); continue; }
    const nowy = document.createElement(nazwa);
    if (nazwa === 'a') {
      const href = bezpiecznyAdres(wezel.getAttribute('href'), false);
      if (href) { nowy.setAttribute('href', href); nowy.setAttribute('rel', 'noreferrer'); }
    } else if (nazwa === 'img') {
      const src = bezpiecznyAdres(wezel.getAttribute('src'), true);
      if (!src) continue;
      nowy.setAttribute('src', src);
      nowy.setAttribute('alt', String(wezel.getAttribute('alt') || '').slice(0, 500));
      nowy.setAttribute('loading', 'lazy');
      nowy.setAttribute('referrerpolicy', 'no-referrer');
    } else if (nazwa === 'td' || nazwa === 'th') {
      for (const a of ['colspan', 'rowspan']) { const v = parseInt(wezel.getAttribute(a), 10); if (v > 1 && v < 100) nowy.setAttribute(a, String(v)); }
    } else if (nazwa === 'time') {
      const kiedy = wezel.getAttribute('datetime');
      if (kiedy) nowy.setAttribute('datetime', String(kiedy).slice(0, 40));
    }
    przepisz(wezel, nowy, licznik, glebokosc + 1);
    cel.appendChild(nowy);
  }
}

/* Ustawienia czytania: rozmiar pisma, kroj i szerokosc kolumny. Zapisywane w
   ustawieniach programu, wiec kolejny artykul otwiera sie tak samo. */
const ROZMIARY = [15, 16, 17, 18, 19, 20, 22, 24, 26, 28];
let ust = { rozmiar: 19, szeryfy: true, szeroko: false };
function zastosujUstawienia() {
  const s = document.documentElement.style;
  s.setProperty('--cz-rozmiar', `${ust.rozmiar}px`);
  s.setProperty('--cz-szer', ust.szeroko ? '920px' : '700px');
  s.setProperty('--cz-kroj', ust.szeryfy ? 'Georgia, "Times New Roman", serif' : 'var(--font)');
  const r = document.getElementById('czRozmiar'); if (r) r.textContent = `${ust.rozmiar} px`;
  const k = document.getElementById('czKroj'); if (k) { k.setAttribute('aria-pressed', String(ust.szeryfy)); k.textContent = ust.szeryfy ? 'Pismo szeryfowe' : 'Pismo proste'; }
  const w = document.getElementById('czSzer'); if (w) { w.setAttribute('aria-pressed', String(ust.szeroko)); w.textContent = ust.szeroko ? 'Szeroka kolumna' : 'Wąska kolumna'; }
}
function zapiszUstawienia() {
  zastosujUstawienia();
  api.invoke('settings.set', { patch: { czytnikRozmiar: ust.rozmiar, czytnikSzeryfy: ust.szeryfy, czytnikSzeroko: ust.szeroko } }).catch(() => {});
}

function minutyCzytania(znakow) {
  // Okolo 1000 znakow na minute spokojnego czytania.
  const min = Math.max(1, Math.round(znakow / 1000));
  return `${min} min czytania`;
}

function pusto() {
  document.title = 'Tryb czytania';
  page.innerHTML = `<div class="cz-pusto"><div>Nie ma artykułu do pokazania w trybie czytania.</div>
    ${adresStrony ? '<button class="btn" id="czZwykla">Otwórz zwykłą stronę</button>' : ''}</div>`;
  const b = document.getElementById('czZwykla');
  if (b) b.addEventListener('click', () => location.replace(adresStrony));
}

function pokaz(a) {
  const dok = new DOMParser().parseFromString(String(a.tresc || ''), 'text/html');
  const tresc = document.createElement('div');
  tresc.className = 'cz-tresc';
  przepisz(dok.body, tresc, { n: 0 }, 0);
  if (!tresc.textContent.trim()) { pusto(); return; }

  document.title = a.tytul || 'Tryb czytania';
  let host = '';
  try { host = new URL(a.url).hostname.replace(/^www\./, ''); } catch (_) {}
  page.innerHTML = `<div class="cz-pasek">
      <button class="btn" id="czMniej" title="Mniejsze pismo" aria-label="Mniejsze pismo">A-</button>
      <span class="cz-rozmiar" id="czRozmiar"></span>
      <button class="btn" id="czWiecej" title="Większe pismo" aria-label="Większe pismo">A+</button>
      <button class="btn" id="czKroj"></button>
      <button class="btn" id="czSzer"></button>
      <div class="grow"></div>
      <button class="btn" id="czWyjdz">Zwykła strona</button>
    </div>
    <article class="cz-artykul" id="czArtykul">
      <div class="cz-zrodlo">${esc(a.strona && a.strona !== host ? `${a.strona} · ${host}` : host)}</div>
      <h1>${esc(a.tytul || host)}</h1>
      <div class="cz-meta">${esc([a.autor, minutyCzytania(a.znakow)].filter(Boolean).join(' · '))}</div>
    </article>`;
  const artykul = document.getElementById('czArtykul');
  if (a.jezyk && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(a.jezyk)) artykul.setAttribute('lang', a.jezyk);
  if (a.kierunek === 'rtl') artykul.setAttribute('dir', 'rtl');
  artykul.appendChild(tresc);

  const krok = (o) => { const i = Math.max(0, Math.min(ROZMIARY.length - 1, ROZMIARY.indexOf(ust.rozmiar) + o)); ust.rozmiar = ROZMIARY[i]; zapiszUstawienia(); };
  document.getElementById('czMniej').addEventListener('click', () => krok(-1));
  document.getElementById('czWiecej').addEventListener('click', () => krok(1));
  document.getElementById('czKroj').addEventListener('click', () => { ust.szeryfy = !ust.szeryfy; zapiszUstawienia(); });
  document.getElementById('czSzer').addEventListener('click', () => { ust.szeroko = !ust.szeroko; zapiszUstawienia(); });
  document.getElementById('czWyjdz').addEventListener('click', () => api.send('czytnik.przelacz'));
  zastosujUstawienia();
}

(async () => {
  try {
    const cfg = await api.invoke('settings.get');
    const v = (cfg && cfg.values) || {};
    if (ROZMIARY.includes(v.czytnikRozmiar)) ust.rozmiar = v.czytnikRozmiar;
    if (typeof v.czytnikSzeryfy === 'boolean') ust.szeryfy = v.czytnikSzeryfy;
    if (typeof v.czytnikSzeroko === 'boolean') ust.szeroko = v.czytnikSzeroko;
  } catch (_) {}
  let a = null;
  try { a = await api.invoke('czytnik.artykul'); } catch (_) {}
  // Bez artykulu w pamieci (np. karta przywrocona po ponownym uruchomieniu): zwykla strona.
  if (!a || !a.tresc) { if (adresStrony) location.replace(adresStrony); else pusto(); return; }
  pokaz(a);
})();
