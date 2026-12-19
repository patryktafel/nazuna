'use strict';
const fs = require('fs');
const path = require('path');
const { app, webFrameMain } = require('electron');

/* Diagnostyka zawieszonego ladowania kart - dziennik zdarzen do wylapania
   przerywanego buga "strona laduje sie w nieskonczonosc" (rzadki, znika
   sam, zbyt krotki, zeby zlapac go recznie na zywo, patrz rozmowa z
   uzytkownikiem). Zamiast zgadywac, ten modul siedzi cicho w tle podczas
   ZWYKLEGO korzystania z przegladarki i sam zapisuje pelny zrzut stanu w
   chwili, gdy cos faktycznie wyglada na zawieszone - zeby bylo co
   przeanalizowac PO fakcie.

   Dwa poziomy:
   - pierscien (ring buffer) w pamieci: ostatnie zdarzenia (start/koniec
     ladowania, nawigacje, przelaczenia kart, usypianie/budzenie, bledy) -
     nic sam z siebie nie zapisuje na dysk, wiec kosztuje praktycznie zero
     przez cale dnie zwyklego uzywania.
   - zrzut na dysk: odpala sie tylko wtedy, gdy watchdog ponizej wykryje
     realny problem - karta "laduje sie" dluzej niz PROG_ZAWIESZENIA_MS,
     jej proces przestal odpowiadac (unresponsive) albo sam sie wywrocil
     (render-process-gone). Zrzut to caly pierscien (kontekst PRZED
     zdarzeniem) plus pelny stan wszystkich okien/kart w tej chwili plus
     zuzycie pamieci.

   Pliki ladują sie w folderze danych Nazuny (nazuna://about -> "Ta
   instalacja" -> "Otworz"), w podfolderze diagnostyka/. Trzymane jest tylko
   ostatnie ZACHOWAJ_DUMPOW zrzutow, starsze kasuja sie same - to ma zyc
   miesiacami na czyims dysku bez pilnowania, wiec nie moze rosnac bez
   konca. */

const PROG_ZAWIESZENIA_MS = 20000;
const SPRAWDZAJ_CO_MS = 5000;
const PIERSCIEN_LIMIT = 400;
const ZACHOWAJ_DUMPOW = 30;
// Szczegoly zawieszonego ladowania (patrz szczegolyLadowania nizej).
const RAMEK_W_ZRZUCIE = 40;
const HOSTOW_W_RAMCE = 12;
const NAWIGACJI_W_TOKU = 200;
const CZEKAJ_NA_RAMKE_MS = 1500;

const pierscien = [];
let dumpDir = null;
let watchdogTimer = null;
// Karty, dla ktorych juz zrzucilismy stan przy TYM konkretnym (wciaz
// trwajacym) ladowaniu - zeby nie zrzucac tego samego zawieszenia co
// SPRAWDZAJ_CO_MS w kolko, dopoki sie nie skonczy.
const zrzuconeDlaLadowania = new Set();

function folder() {
  if (!dumpDir) dumpDir = path.join(app.getPath('userData'), 'diagnostyka');
  try { fs.mkdirSync(dumpDir, { recursive: true }); } catch (_) {}
  return dumpDir;
}

function zdarzenie(typ, dane = {}) {
  try {
    pierscien.push({ t: Date.now(), iso: new Date().toISOString(), typ, ...dane });
    if (pierscien.length > PIERSCIEN_LIMIT) pierscien.shift();
  } catch (_) {}
}

function posprzatajStareZrzuty() {
  try {
    const dir = folder();
    const pliki = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    while (pliki.length > ZACHOWAJ_DUMPOW) {
      const stary = pliki.shift();
      try { fs.unlinkSync(path.join(dir, stary)); } catch (_) {}
    }
  } catch (_) {}
}

function pamiec() {
  try {
    return {
      proces: process.memoryUsage(),
      procesySystemowe: app.getAppMetrics().map((m) => ({ pid: m.pid, typ: m.type, pamiec: m.memory })),
      wolnaPamiecSystemu: process.getSystemMemoryInfo ? process.getSystemMemoryInfo() : null
    };
  } catch (_) { return null; }
}

function bezpiecznyBounds(view) {
  try { return view.getBounds(); } catch (_) { return null; }
}

/* Zrzuty laduja na dysku i zyja tam tygodniami, a okno prywatne ma nie
   zostawiac sladu. Adresow i tytulow z takiego okna wiec nie zapisujemy. */
const UKRYTE = '(okno prywatne)';
function prywatna(tab) { return !!(tab && tab.owner && tab.owner.isPrivate); }

/* Ze zwyklych okien tez nie trzymamy pelnych adresow: sciezka, query i hash
   potrafia niesc tokeny (reset hasla, #access_token=...), a do diagnozy
   zawieszenia wystarczy sama strona (origin). */
function skrocAdres(url) {
  if (!url || typeof url !== 'string') return url;
  try {
    const u = new URL(url);
    return u.host ? `${u.protocol}//${u.host}` : u.protocol;
  } catch (_) { return '(adres)'; }
}

function stanWszystkichOkien(windows) {
  const wynik = [];
  for (const w of windows) {
    try {
      const ukryj = !!w.isPrivate;
      wynik.push({
        windowId: w.id,
        isPrivate: !!w.isPrivate,
        activeTabId: w.activeTabId,
        expanded: !!w.expanded,
        tabs: w.tabs.map((t) => ({
          id: t.id,
          url: ukryj ? UKRYTE : skrocAdres(t.url),
          displayUrl: ukryj ? UKRYTE : skrocAdres(t.displayUrl),
          // Tytul to tez historia przegladania; do diagnozy wystarczy, czy jest.
          title: ukryj ? UKRYTE : (t.title ? '(jest)' : ''),
          loading: !!t.loading,
          ladujeSieOdMs: t._ladowanieOd ? Date.now() - t._ladowanieOd : null,
          sleeping: !!t.sleeping,
          audible: !!t.audible,
          hadAudio: !!t.hadAudio,
          muted: !!t.muted,
          lastActiveAt: t.lastActiveAt,
          bounds: (t.view && !t.sleeping) ? bezpiecznyBounds(t.view) : null,
          aktywna: t.id === w.activeTabId
        }))
      });
    } catch (_) {}
  }
  return wynik;
}

/* Kod pytajacy jedna ramke o jej stan: czy dokument jest wczytany, od kiedy
   istnieje i na jakie zasoby jeszcze czeka (obrazki, skrypty, arkusze, ramki,
   ktorych nie ma wsrod zakonczonych pobran). Zwraca same nazwy hostow z
   licznikiem - bez sciezek i parametrow. Lista zasobow jest przyblizona:
   przegladarka pamieta ograniczona liczbe zakonczonych pobran. */
const KOD_STANU = `(() => { try {
  const host = (u) => { try { return new URL(u, location.href).host || '(inne)'; } catch (_) { return '(inne)'; } };
  const gotowe = new Set(performance.getEntriesByType('resource').map((e) => e.name));
  const licz = {};
  const dodaj = (u) => {
    if (!u || /^(data|blob|about|javascript):/i.test(u) || gotowe.has(u)) return;
    const k = host(u); licz[k] = (licz[k] || 0) + 1;
  };
  for (const i of document.images) if (!i.complete) dodaj(i.currentSrc || i.src);
  for (const s of document.querySelectorAll('script[src]')) dodaj(s.src);
  for (const l of document.querySelectorAll('link[rel~="stylesheet"][href]')) if (!l.sheet) dodaj(l.href);
  for (const f of document.querySelectorAll('iframe[src]')) dodaj(f.src);
  const czeka = {};
  for (const k of Object.keys(licz).sort((a, b) => licz[b] - licz[a]).slice(0, ${HOSTOW_W_RAMCE})) czeka[k] = licz[k];
  return { stan: document.readyState, od: performance.now(), czeka };
} catch (e) { return { blad: String((e && e.message) || e).slice(0, 80) }; } })()`;

/* Odpowiedz przychodzi ze strony, wiec nie mozna jej ufac: do zrzutu trafiaja
   tylko krotkie napisy i liczby, w ograniczonej ilosci. */
function przesiej(w) {
  if (!w || typeof w !== 'object') return { blad: 'zla odpowiedz' };
  if (typeof w.blad === 'string') return { blad: w.blad.slice(0, 80) };
  const czeka = {};
  let n = 0;
  if (w.czeka && typeof w.czeka === 'object') {
    for (const [host, ile] of Object.entries(w.czeka)) {
      if (n >= HOSTOW_W_RAMCE) break;
      if (typeof ile !== 'number' || !Number.isFinite(ile)) continue;
      czeka[String(host).slice(0, 100)] = ile;
      n++;
    }
  }
  return {
    stan: typeof w.stan === 'string' ? w.stan.slice(0, 20) : null,
    odStartuMs: typeof w.od === 'number' && Number.isFinite(w.od) ? Math.round(w.od) : null,
    czeka
  };
}

function stanRamki(ramka) {
  const opis = { url: null, glowna: false };
  // Ramka, ktorej pierwszy dokument jeszcze nie przyszedl, nie ma adresu.
  try { opis.url = skrocAdres(ramka.url) || '(pusta)'; opis.glowna = !ramka.parent; } catch (_) {}
  let pytanie;
  try { pytanie = ramka.executeJavaScript(KOD_STANU).then(przesiej, () => ({ blad: 'odmowa' })); } catch (_) { pytanie = Promise.resolve({ blad: 'odmowa' }); }
  // Ramka z zawieszonym procesem nie odpowie nigdy - zrzut nie moze na nia czekac.
  const limit = new Promise((gotowe) => {
    const zegar = setTimeout(() => gotowe({ blad: 'brak odpowiedzi' }), CZEKAJ_NA_RAMKE_MS);
    if (zegar.unref) zegar.unref();
  });
  return Promise.race([pytanie, limit]).then((w) => ({ ...opis, ...w }));
}

/* Co dokladnie wisi w karcie, ktora "laduje sie" zbyt dlugo: czy brak pierwszej
   odpowiedzi serwera, czy glowny dokument, czy tylko ramka w jego srodku, i na
   ktore hosty czekaja poszczegolne ramki. Sam stan "loading" tego nie mowi, a
   od tego zalezy, gdzie szukac przyczyny. Okno prywatne: nic (zrzut zostaje na
   dysku, a ono ma nie zostawiac sladu). */
async function szczegolyLadowania(tab) {
  const wc = tab && tab.wc;
  if (!wc || wc.isDestroyed() || prywatna(tab)) return null;
  const wynik = { tabId: tab.id, czekaNaOdpowiedz: null, glownaRamkaSieLaduje: null, liczbaRamek: 0, nawigacjeWToku: [], ramki: [] };
  try { wynik.czekaNaOdpowiedz = wc.isWaitingForResponse(); wynik.glownaRamkaSieLaduje = wc.isLoadingMainFrame(); } catch (_) {}
  let ramki = [];
  try { ramki = wc.mainFrame.framesInSubtree || []; } catch (_) {}
  wynik.liczbaRamek = ramki.length;
  const zywe = new Set();
  for (const r of ramki) { try { zywe.add(r.frameTreeNodeId); } catch (_) {} }
  const teraz = Date.now();
  for (const [klucz, n] of tab._ramkiWToku || []) {
    // Ramka usunieta ze strony w trakcie ladowania nie konczy go zdarzeniem.
    if (!zywe.has(klucz)) continue;
    wynik.nawigacjeWToku.push({ url: skrocAdres(n.url), glowna: n.glowna, trwaMs: teraz - n.od });
  }
  wynik.ramki = await Promise.all(ramki.slice(0, RAMEK_W_ZRZUCIE).map(stanRamki));
  return wynik;
}

function zrzuc(powod, windows, dodatki) {
  try {
    const dir = folder();
    const nazwa = `zawieszenie-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    const dane = {
      powod,
      czas: new Date().toISOString(),
      wersjaNazuny: app.getVersion(),
      platforma: process.platform,
      pamiec: pamiec(),
      ...(dodatki || {}),
      okna: stanWszystkichOkien(windows),
      // Historia zdarzen prowadzacych DO tego momentu - to jest najcenniejsza
      // czesc zrzutu, bo pokazuje co dzialo sie chwile PRZED zawieszeniem,
      // a nie tylko sam moment jego wykrycia.
      historia: pierscien.slice()
    };
    fs.writeFileSync(path.join(dir, nazwa), JSON.stringify(dane, null, 2));
    posprzatajStareZrzuty();
  } catch (_) { /* dziennik diagnostyczny nigdy nie moze wywrocic aplikacji */ }
}

/* Podpina sledzenie zdarzen jednej karty - wywolywane raz z Tab.wire()
   (patrz window.js), zarowno przy pierwszym tworzeniu karty jak i przy
   kazdym jej ponownym zbudowaniu po wake(). */
function sledzKarte(tab) {
  const wc = tab.wc;
  if (!wc) return;
  const znacznik = (typ, dodatkowe = {}) => {
    const wpis = { tabId: tab.id, url: tab.url, ...dodatkowe };
    wpis.url = prywatna(tab) ? UKRYTE : skrocAdres(wpis.url);
    zdarzenie(typ, wpis);
  };

  /* Nawigacje ramek w toku: ktora ramka zaczela ladowac nowy dokument i jeszcze
     nie skonczyla. Trzymane tylko w pamieci karty i tylko do konca ladowania;
     do pierscienia nie trafiaja (ciezka strona ma ich setki). */
  tab._ramkiWToku = new Map();
  const koniecRamki = (pid, rid) => {
    try {
      const ramka = webFrameMain.fromId(pid, rid);
      if (ramka) tab._ramkiWToku.delete(ramka.frameTreeNodeId);
    } catch (_) {}
  };
  wc.on('did-start-navigation', (ev) => {
    try {
      if (ev.isSameDocument || !ev.frame) return;
      const mapa = tab._ramkiWToku;
      mapa.set(ev.frame.frameTreeNodeId, { url: ev.url, glowna: !!ev.isMainFrame, od: Date.now() });
      if (mapa.size > NAWIGACJI_W_TOKU) mapa.delete(mapa.keys().next().value);
    } catch (_) {}
  });
  wc.on('did-frame-finish-load', (_e, _glowna, pid, rid) => koniecRamki(pid, rid));
  wc.on('did-fail-provisional-load', (_e, _kod, _opis, _url, _glowna, pid, rid) => koniecRamki(pid, rid));

  wc.on('did-start-loading', () => { tab._ladowanieOd = Date.now(); znacznik('start-ladowania'); });
  wc.on('did-stop-loading', () => {
    if (tab._ladowanieOd) znacznik('koniec-ladowania', { trwaloMs: Date.now() - tab._ladowanieOd });
    tab._ladowanieOd = null;
    tab._ramkiWToku.clear();
    zrzuconeDlaLadowania.delete(tab.id);
  });
  wc.on('did-navigate', (_e, url) => znacznik('nawigacja', { url }));
  // Zdarzenie przychodzi tez z ramek w srodku strony - wtedy z dopiskiem.
  wc.on('did-navigate-in-page', (_e, url, glowna) => znacznik('nawigacja-w-stronie', glowna ? { url } : { url, ramka: true }));
  wc.on('did-fail-load', (_e, code, description, _url, glowna, pid, rid) => {
    znacznik('blad-ladowania', glowna ? { code, description } : { code, description, ramka: true });
    koniecRamki(pid, rid);
  });
  // unresponsive/responsive to najbardziej bezposredni sygnal, jaki Chromium
  // w ogole daje o zawieszonym procesie renderujacym (glowny watek strony
  // przestal odpowiadac na wewnetrzne pingi) - jesli zglaszany przez
  // uzytkownika bug jest naprawde zawieszeniem strony, a nie tylko wolnym
  // ladowaniem, to najpewniej wlasnie to zdarzenie zlapie go najdokladniej.
  wc.on('unresponsive', () => { znacznik('proces-nie-odpowiada'); zrzuc('unresponsive', [tab.owner]); });
  wc.on('responsive', () => znacznik('proces-znowu-odpowiada'));
  wc.on('render-process-gone', (_e, details) => {
    znacznik('proces-padl', { powod: details && details.reason });
    zrzuc('render-process-gone', [tab.owner]);
  });
}

function przelaczenieKarty(win, tabId) {
  zdarzenie('przelaczenie-karty', { windowId: win.id, tabId });
}

function usypianie(tabId) { zdarzenie('usypianie-karty', { tabId }); }
function budzenie(tabId) { zdarzenie('budzenie-karty', { tabId }); }

/* Watchdog - co SPRAWDZAJ_CO_MS przeglada wszystkie karty ze wszystkich
   okien i szuka takiej, ktora "laduje sie" dluzej niz PROG_ZAWIESZENIA_MS.
   Dostaje zywa liste okien z zewnatrz jako funkcje (a nie przez import), bo
   window.js i tak importuje ten modul - zwykly import w druga strone
   zrobilby z tego zaleznosc cykliczna. */
function start(pobierzOkna) {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(() => {
    let windows;
    try { windows = pobierzOkna(); } catch (_) { return; }
    for (const w of windows) {
      for (const t of w.tabs) {
        if (!t._ladowanieOd || t.sleeping) continue;
        const trwa = Date.now() - t._ladowanieOd;
        if (trwa > PROG_ZAWIESZENIA_MS && !zrzuconeDlaLadowania.has(t.id)) {
          zrzuconeDlaLadowania.add(t.id);
          zdarzenie('podejrzenie-zawieszenia', { tabId: t.id, url: w.isPrivate ? UKRYTE : skrocAdres(t.url), trwaMs: trwa });
          // Najpierw pytanie do ramek karty (z limitem czasu), potem zrzut.
          Promise.resolve().then(() => szczegolyLadowania(t)).then(
            (ladowanie) => zrzuc('stuck-loading', windows, ladowanie ? { ladowanie } : null),
            () => zrzuc('stuck-loading', windows)
          );
        }
      }
    }
  }, SPRAWDZAJ_CO_MS);
  // Watchdog nie moze sam trzymac aplikacji przy zyciu (np. przy probie
  // zamkniecia w tle) - to zwykly interwal porzadkowy, nie funkcja programu.
  if (watchdogTimer.unref) watchdogTimer.unref();
}

/* "Wyczysc historie" ma nie zostawiac adresow w zrzutach: kasujemy pliki
   .json z diagnostyka/ (zrzuty zawieszen i klikania) i pierscien w pamieci. */
function wyczysc() {
  try { pierscien.length = 0; } catch (_) {}
  try {
    const dir = folder();
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.json')) { try { fs.unlinkSync(path.join(dir, f)); } catch (_) {} }
    }
  } catch (_) {}
}

module.exports = { zdarzenie, sledzKarte, przelaczenieKarty, usypianie, budzenie, start, zrzuc, folder, wyczysc };
