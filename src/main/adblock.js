'use strict';
const fs = require('fs');
const path = require('path');
const { app, ipcMain, webContents } = require('electron');
const { ElectronBlocker, Request, fromElectronDetails } = require('@ghostery/adblocker-electron');
const { resourcesDir } = require('./constants');
const data = require('./data');

let blocker = null;
let ready = false;
let updating = false;
const managedSessions = new Set();     // sesje z naszym wlasnym filtrem sieciowym
const ghosterySessions = new Set();    // sesje oddane bibliotece (tryb agresywny)
const counters = new Map();
const docHosts = new Map();   // webContents.id -> host strony, zeby nie pytac o niego przy kazdym zapytaniu
let onCount = null;

const DAY = 24 * 60 * 60 * 1000;
const REFRESH_AFTER = 3 * DAY;

const COSMETIC_CHANNELS = [
  '@ghostery/adblocker/inject-cosmetic-filters',
  '@ghostery/adblocker/is-mutation-observer-enabled'
];

function cachePath() { return path.join(app.getPath('userData'), 'adblock-cache.bin'); }
function stampPath() { return path.join(app.getPath('userData'), 'adblock-cache.json'); }

function mode() {
  if (!data.settings.get('adblockEnabled', true)) return 'off';
  return data.settings.get('adblockMode', 'safe') === 'aggressive' ? 'aggressive' : 'safe';
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; }
}

function siteAllowed(hostname) {
  if (!hostname) return false;
  const list = data.siteStore.data.adblockOff || [];
  return list.includes(hostname) || list.includes(`www.${hostname}`) || list.includes(hostname.replace(/^www\./, ''));
}

/* ------------------------------------------------------------- wczytywanie */

/* Tryb Agresywny: biblioteka wykonuje kazdy scriptlet osobno, ale wszystkie w
   tym samym zakresie globalnym strony (webContents.executeJavaScript). Scriptlety
   deklaruja pomocnikow o tych samych nazwach (np. proxyApplyFn), wiec kolejny
   nadpisywal poprzedniego, a Proxy na Function.prototype.toString zaczynalo
   wywolywac samo siebie: RangeError przy kazdym toString na kazdej stronie
   (Netflix: blad NSES-UHX po wyborze profilu, YouTube: brakujace elementy).
   Kazdy scriptlet dostaje wlasny zakres funkcji; zmiany w API strony, ktore
   scriptlet ma wprowadzic, dzialaja tak samo. */
function osobneZakresyScriptletow(engine) {
  const oryginal = engine.getCosmeticsFilters.bind(engine);
  engine.getCosmeticsFilters = function (...args) {
    const wynik = oryginal(...args);
    if (!wynik || !Array.isArray(wynik.scripts)) return wynik;
    return { ...wynik, scripts: wynik.scripts.map((skrypt) => `(() => {\n${skrypt}\n})();`) };
  };
  return engine;
}

function deserialise(buffer) {
  return osobneZakresyScriptletow(ElectronBlocker.deserialize(new Uint8Array(buffer)));
}

async function load() {
  for (const file of [cachePath(), path.join(resourcesDir(), 'adblock.bin')]) {
    try {
      if (!fs.existsSync(file)) continue;
      blocker = deserialise(fs.readFileSync(file));
      break;
    } catch (err) {
      console.warn('[adblock] nie mogę wczytać', file, err.message);
    }
  }
  if (!blocker) {
    try {
      blocker = osobneZakresyScriptletow(await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch));
      saveCache(blocker);
    } catch (err) {
      console.warn('[adblock] brak list filtrów (brak sieci?)', err.message);
      return false;
    }
  }
  podepnijLicznik(blocker);
  applyAllowlist();
  ready = true;
  setTimeout(() => refresh(false).catch(() => {}), 8000);
  setInterval(() => refresh(false).catch(() => {}), 6 * 60 * 60 * 1000);
  return true;
}

function saveCache(engine) {
  try {
    fs.writeFileSync(cachePath(), Buffer.from(engine.serialize()));
    fs.writeFileSync(stampPath(), JSON.stringify({ updatedAt: Date.now() }));
  } catch (err) {
    console.warn('[adblock] nie mogę zapisać list', err.message);
  }
}

function updatedAt() {
  try { return JSON.parse(fs.readFileSync(stampPath(), 'utf8')).updatedAt || 0; } catch (_) { return 0; }
}

/** Listy filtrów odświeżają się same, bez aktualizowania samej przeglądarki. */
async function refresh(force) {
  if (updating) return { ok: false, reason: 'trwa aktualizacja' };
  if (!force && Date.now() - updatedAt() < REFRESH_AFTER) return { ok: false, reason: 'listy są aktualne' };
  updating = true;
  try {
    const fresh = osobneZakresyScriptletow(await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch));
    saveCache(fresh);
    /* Sesje trybu Agresywnego odpinamy od STAREGO obiektu, zanim go podmienimy -
       odwrotna kolejnosc zostawiala stary wlaczony, a nowy sie nie wlaczal
       (podwojna rejestracja ipcMain.handle) i sesja po cichu wracala do trybu
       Bezpiecznego. */
    const sessions = [...ghosterySessions];
    for (const ses of sessions) disableFor(ses);
    blocker = fresh;
    podepnijLicznik(blocker);
    applyAllowlist();
    ready = true;
    for (const ses of sessions) enableFor(ses);
    return { ok: true, updatedAt: updatedAt() };
  } catch (err) {
    return { ok: false, reason: err.message };
  } finally {
    updating = false;
  }
}

function applyAllowlist() {
  if (!blocker) return;
  const hosts = data.siteStore.data.adblockOff || [];
  if (!hosts.length) return;
  try {
    blocker.updateFromDiff({ added: hosts.map((h) => `@@||${h}^$document`), removed: [] });
  } catch (err) {
    console.warn('[adblock] allowlist', err.message);
  }
}

/* ------------------------------------------------------- blokowanie sieci */

function bump(id) {
  if (id === undefined || id === null) return;
  const n = (counters.get(id) || 0) + 1;
  counters.set(id, n);
  if (onCount) onCount(id, n);
  // Licznik dnia na nowej karcie - okno prywatne (sesja w pamieci) nic nie dopisuje.
  try {
    const wc = webContents.fromId(id);
    if (wc && wc.session && wc.session.isPersistent()) data.dodajBlokade();
  } catch (_) {}
}

/* Tryb Agresywny: blokuje sama biblioteka (enableBlockingInSession), a nie nasz
   attachNetworkFilter, wiec bump() trzeba wolac z jej zdarzenia - inaczej licznik
   na karcie i licznik dnia na nowej karcie staly na 0. Zdarzenie przychodzi tez
   z naszego blocker.match w trybie Bezpiecznym (to ten sam silnik), wiec liczymy
   tylko sesje oddane bibliotece - bez podwojnego liczenia. Okna prywatne pomija
   sam bump() (licznik dnia). load() i refresh() tworza nowy obiekt blocker, wiec
   nasluch podpinamy przy kazdym nowym. */
function podepnijLicznik(engine) {
  if (!engine || typeof engine.on !== 'function') return;
  engine.on('request-blocked', (request) => {
    try {
      const id = request && request.tabId;   // w adblocker-electron tabId = webContentsId
      if (!id || !ghosterySessions.size || engine !== blocker) return;
      const wc = webContents.fromId(id);
      if (wc && !wc.isDestroyed() && ghosterySessions.has(wc.session)) bump(id);
    } catch (_) {}
  });
}

function documentHost(details) {
  const id = details.webContentsId;
  if (id === undefined || id === null) return '';
  const cached = docHosts.get(id);
  if (cached !== undefined) return cached;
  try {
    const wc = webContents.fromId(id);
    if (wc && !wc.isDestroyed()) {
      const host = hostOf(wc.getURL());
      // Pusty host (okienko popup jeszcze na about:blank) nie trafia do
      // pamieci - inaczej zostawal tam na stale i wyjatek "bloker wylaczony
      // na tej stronie" nigdy juz w tym okienku nie zadzialal.
      if (host) docHosts.set(id, host);
      return host;
    }
  } catch (_) {}
  return '';
}

function setDocumentHost(id, url) { docHosts.set(id, hostOf(url)); }
function forget(id) { docHosts.delete(id); counters.delete(id); }

function attachNetworkFilter(session) {
  session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (!blocker || mode() === 'off') return callback({});
    try {
      // Sprawdzanie wyjatkow ma sens tylko wtedy, gdy w ogole jakies sa.
      const exceptions = data.siteStore.data.adblockOff;
      if (exceptions && exceptions.length && siteAllowed(documentHost(details))) return callback({});
      const request = fromElectronDetails(details);
      if (!request.isSupported) return callback({});
      const { match, redirect } = blocker.match(request);
      if (redirect && redirect.dataUrl) return callback({ redirectURL: redirect.dataUrl });
      if (match) {
        if (process.env.NAZUNA_DEBUG) console.log('[zablokowano]', details.url.slice(0, 80));
        bump(details.webContentsId);
        return callback({ cancel: true });
      }
    } catch (_) { /* nigdy nie blokujemy z powodu błędu w nas samych */ }
    callback({});
  });
}

function detachNetworkFilter(session) {
  try { session.webRequest.onBeforeRequest(null); } catch (_) {}
}

/** Ukrywanie pozostałych po reklamach dziur, bez wstrzykiwania skryptów na stronę. */
async function applyCosmetics(wc, url) {
  if (!blocker || mode() === 'off' || !/^https?:/i.test(url || '')) return;
  const host = hostOf(url);
  if (siteAllowed(host)) return;
  if (mode() === 'aggressive') return;   // w tym trybie robi to biblioteka
  try {
    const req = Request.fromRawDetails({ url, type: 'main_frame', sourceUrl: url });
    const { styles } = blocker.getCosmeticsFilters({
      url,
      hostname: req.hostname,
      domain: req.domain,
      getBaseRules: true,
      getInjectionRules: false,     // <- zero scriptletów, to one psuły YouTube
      getExtendedRules: false,
      getRulesFromDOM: false,
      getRulesFromHostname: true
    });
    if (styles && styles.length) await wc.insertCSS(styles, { cssOrigin: 'user' });
  } catch (_) { /* strona ma działać nawet gdy kosmetyka zawiedzie */ }
}

/* ----------------------------------------------------------------- sesje */

/* Tryb Agresywny: biblioteka zaklada na sesji wlasny nasluch odpowiedzi
   serwera i przy wylaczaniu zdejmuje wszystkie. session.js zaklada wtedy swoj
   od nowa (poZmianie) i sam pyta bloker o naglowki CSP (odbiorBlokera). */
let poZmianie = null;
function poZmianieNasluchow(fn) { poZmianie = fn; }
function przywrocNasluch(session) {
  if (!poZmianie) return;
  try { poZmianie(session); } catch (err) { console.warn('[adblock] nasluch sesji', err.message); }
}
/* true = bloker odpowie przez callback (zawsze dokladnie raz). */
function odbiorBlokera(session, details, callback) {
  if (!blocker || !ghosterySessions.has(session)) return false;
  blocker.onHeadersReceived(details, callback);
  return true;
}

function enableFor(session) {
  if (!blocker) return;
  const current = mode();
  if (current === 'off') return disableFor(session);

  if (current === 'aggressive') {
    if (ghosterySessions.has(session)) return;
    detachNetworkFilter(session);
    managedSessions.delete(session);
    try {
      if (ghosterySessions.size) for (const channel of COSMETIC_CHANNELS) ipcMain.removeHandler(channel);
      blocker.enableBlockingInSession(session);
      ghosterySessions.add(session);
      przywrocNasluch(session);
    } catch (err) {
      console.warn('[adblock] tryb agresywny', err.message);
      przywrocNasluch(session);
      attachNetworkFilter(session);
      managedSessions.add(session);
    }
    return;
  }

  if (managedSessions.has(session)) return;
  if (ghosterySessions.has(session)) {
    try { blocker.disableBlockingInSession(session); } catch (_) {}
    ghosterySessions.delete(session);
    przywrocNasluch(session);
  }
  attachNetworkFilter(session);
  managedSessions.add(session);
}

function disableFor(session) {
  if (ghosterySessions.has(session)) {
    try { blocker.disableBlockingInSession(session); } catch (_) {}
    ghosterySessions.delete(session);
    przywrocNasluch(session);
  }
  if (managedSessions.has(session)) {
    detachNetworkFilter(session);
    managedSessions.delete(session);
  }
}

function reapply(sessions) {
  for (const ses of sessions) {
    disableFor(ses);
    enableFor(ses);
  }
}

function setGlobal(enabled, sessions) {
  data.settings.set('adblockEnabled', !!enabled);
  reapply(sessions);
}

function setMode(value, sessions) {
  data.settings.set('adblockMode', value === 'aggressive' ? 'aggressive' : 'safe');
  reapply(sessions);
}

function setSiteEnabled(hostname, enabled, prywatnie = false) {
  data.setAdblockForSite(hostname, enabled, prywatnie);
  if (!blocker) return;
  const filter = `@@||${hostname}^$document`;
  try {
    blocker.updateFromDiff(enabled ? { added: [], removed: [filter] } : { added: [filter], removed: [] });
  } catch (err) {
    console.warn('[adblock] zmiana dla strony', err.message);
  }
}

function resetCount(id) { counters.set(id, 0); if (onCount) onCount(id, 0); }
function getCount(id) { return counters.get(id) || 0; }
function onCountChanged(fn) { onCount = fn; }
function status() {
  return { ready, mode: mode(), updatedAt: updatedAt(), updating };
}

module.exports = {
  load, enableFor, disableFor, setGlobal, setMode, setSiteEnabled, applyCosmetics,
  refresh, status, resetCount, getCount, onCountChanged, setDocumentHost, forget,
  poZmianieNasluchow, odbiorBlokera,
  get ready() { return ready; }
};
