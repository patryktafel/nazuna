'use strict';
/* Menedzer hasel: sejf z loginami i haslami do stron.

   Wszystko zostaje na tym komputerze. Nie ma konta, synchronizacji ani
   zadnego wysylania danych.

   Szyfrowanie:
   - kazdy wpis (adres strony, login, haslo, daty) jest szyfrowany w calosci
     algorytmem AES-256-GCM z wlasnym, losowym wektorem. W pliku hasla.json
     sa tylko nieczytelne bloki, wiec z samego pliku nie widac nawet, do
     jakich stron sa zapisane hasla. GCM wykrywa tez kazda zmiane w pliku;
   - klucz sejfu (32 losowe bajty) jest zapisany w tym samym pliku, ale
     zaszyfrowany przez system operacyjny (safeStorage Electrona: DPAPI w
     Windows, pek kluczy w Linux). Odczyta go tylko to konto uzytkownika na
     tym komputerze. Plik skopiowany gdzie indziej jest bezuzyteczny;
   - na Linux bez peku kluczy Electron umie tylko zaciemnic dane stalym
     haslem. To nie jest ochrona, wiec sejf jest wtedy niedostepny.

   Hasla nie trafiaja do dziennikow ani do stanu rozsylanego do okien.
   Odszyfrowane wpisy sa trzymane w pamieci procesu glownego. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, safeStorage, clipboard } = require('electron');
const { Store } = require('./store');

const WERSJA = 1;
const LIMIT_WPISOW = 5000;
const LIMIT_LOGINU = 512;
const LIMIT_HASLA = 4096;
const SCHOWEK_MS = 60 * 1000;

let magazyn = null;      // Store: { wersja, klucz, wpisy: [{ id, dane }] }
let klucz = null;        // Buffer 32 bajty, tylko w pamieci
let wpisy = null;        // odszyfrowane: [{ id, adres, login, haslo, utworzono, zmieniono }]
let powod = '';          // dlaczego sejf jest niedostepny (zdanie dla uzytkownika)
let zegarSchowka = null;

function sciezka() { return path.join(app.getPath('userData'), 'hasla.json'); }

/* Czy system potrafi naprawde zaszyfrowac klucz sejfu. */
function ochronaSystemu() {
  const BRAK_PEKU = 'W systemie nie działa pęk kluczy (np. GNOME Keyring albo KWallet), a bez niego haseł nie da się bezpiecznie zaszyfrować.';
  try {
    if (process.platform === 'linux') {
      if (!safeStorage.isEncryptionAvailable()) return BRAK_PEKU;
      const zaplecze = safeStorage.getSelectedStorageBackend();
      if (zaplecze === 'basic_text' || zaplecze === 'unknown') return BRAK_PEKU;
    } else if (!safeStorage.isEncryptionAvailable()) {
      return 'System nie udostępnia szyfrowania danych dla tego konta.';
    }
    return '';
  } catch (_) { return 'Nie udało się sprawdzić szyfrowania w systemie.'; }
}

function dodatek(id) { return Buffer.from(`nazuna-hasla-${WERSJA}|${id}`, 'utf8'); }

function zaszyfruj(id, obiekt) {
  const iv = crypto.randomBytes(12);
  const szyfr = crypto.createCipheriv('aes-256-gcm', klucz, iv);
  szyfr.setAAD(dodatek(id));
  const tresc = Buffer.concat([szyfr.update(JSON.stringify(obiekt), 'utf8'), szyfr.final()]);
  return Buffer.concat([iv, szyfr.getAuthTag(), tresc]).toString('base64');
}

function odszyfruj(id, dane) {
  const b = Buffer.from(String(dane), 'base64');
  if (b.length < 12 + 16 + 2) throw new Error('za krotkie');
  const szyfr = crypto.createDecipheriv('aes-256-gcm', klucz, b.subarray(0, 12));
  szyfr.setAAD(dodatek(id));
  szyfr.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([szyfr.update(b.subarray(28)), szyfr.final()]).toString('utf8'));
}

/* Otwiera sejf przy pierwszym uzyciu. Zwraca true, gdy jest gotowy. Niczego
   nie nadpisuje, gdy klucza nie da sie odczytac: plik zostaje na dysku. */
function otworz() {
  if (wpisy) return true;
  powod = ochronaSystemu();
  if (powod) return false;
  try {
    if (!magazyn) magazyn = new Store(sciezka(), { wersja: WERSJA, klucz: '', wpisy: [] }, { kopia: true });
    const d = magazyn.data;
    if (d.wersja !== WERSJA) { powod = 'Plik z hasłami pochodzi z innej wersji Nazuny.'; return false; }
    if (!d.klucz) {
      if (Array.isArray(d.wpisy) && d.wpisy.length) { powod = 'Plik z hasłami jest uszkodzony (brak klucza).'; return false; }
      klucz = crypto.randomBytes(32);
      d.klucz = safeStorage.encryptString(klucz.toString('base64')).toString('base64');
      d.wpisy = [];
      magazyn.save();
    } else {
      let jawny;
      try { jawny = safeStorage.decryptString(Buffer.from(d.klucz, 'base64')); } catch (_) {
        powod = 'Zapisanych haseł nie da się odczytać na tym koncie albo komputerze. Sejf jest przypisany do konta, na którym powstał.';
        return false;
      }
      const k = Buffer.from(jawny, 'base64');
      if (k.length !== 32) { powod = 'Plik z hasłami jest uszkodzony (zły klucz).'; return false; }
      klucz = k;
    }
    const lista = [];
    for (const w of Array.isArray(d.wpisy) ? d.wpisy : []) {
      try {
        const o = odszyfruj(w.id, w.dane);
        lista.push({ id: String(w.id), adres: String(o.a || ''), login: String(o.l || ''), haslo: String(o.h || ''), utworzono: Number(o.u) || 0, zmieniono: Number(o.z) || 0 });
      } catch (_) {
        // Wpis zmieniony poza Nazuna albo zaszyfrowany innym kluczem: pomijamy go, reszta dziala.
        console.warn('[hasla] nie da sie odczytac wpisu', String(w.id));
      }
    }
    wpisy = lista;
    return true;
  } catch (err) {
    klucz = null; wpisy = null;
    powod = 'Nie udało się otworzyć pliku z hasłami.';
    console.warn('[hasla] otworz:', err && err.message);
    return false;
  }
}

function zapisz() {
  magazyn.data.wpisy = wpisy.map((w) => ({ id: w.id, dane: zaszyfruj(w.id, { a: w.adres, l: w.login, h: w.haslo, u: w.utworzono, z: w.zmieniono }) }));
  magazyn.save();
}

/* Adres strony sprowadzony do poczatku: protokol, host i port. Haslo jest
   przypisane do calej witryny, nie do jednej podstrony. */
function normalizujAdres(wejscie) {
  let t = String(wejscie || '').trim();
  if (!t || t.length > 2048 || /\s/.test(t)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = `https://${t}`;
  try {
    const u = new URL(t);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname) return null;
    return { adres: u.origin, host: u.host };
  } catch (_) { return null; }
}

function hostZ(adres) { try { return new URL(adres).host; } catch (_) { return adres; } }

function stan() {
  const gotowy = otworz();
  return { dostepny: gotowy, powod: gotowy ? '' : powod, liczba: gotowy ? wpisy.length : 0 };
}

/** Lista bez hasel: do pokazania w Ustawieniach. */
function lista() {
  if (!otworz()) return [];
  return wpisy
    .map((w) => ({ id: w.id, adres: w.adres, host: hostZ(w.adres), login: w.login, utworzono: w.utworzono, zmieniono: w.zmieniono }))
    .sort((a, b) => a.host.localeCompare(b.host) || a.login.localeCompare(b.login));
}

/** Wpisy dla jednej strony (dokladnie ten sam protokol, host i port), z haslami.
    Tylko do uzytku w procesie glownym (haslaStrony.js). */
function dlaStrony(adres) {
  if (!otworz()) return [];
  return wpisy.filter((w) => w.adres === adres)
    .sort((a, b) => b.zmieniono - a.zmieniono)
    .map((w) => ({ id: w.id, login: w.login, haslo: w.haslo }));
}

function znajdz(id) { return otworz() ? wpisy.find((w) => w.id === String(id)) : null; }

/** Haslo jednego wpisu, na wyrazne zadanie uzytkownika. */
function haslo(id) {
  const w = znajdz(id);
  return w ? w.haslo : null;
}

function sprawdzPola(login, has) {
  if (typeof login !== 'string' || login.length > LIMIT_LOGINU) return 'Login jest za długi.';
  if (typeof has !== 'string' || !has.length) return 'Hasło nie może być puste.';
  if (has.length > LIMIT_HASLA) return 'Hasło jest za długie.';
  return '';
}

/** Dodaje wpis albo, gdy dla tej strony jest juz ten sam login, zmienia jego haslo. */
function dodaj({ adres, login, haslo: has }) {
  if (!otworz()) return { ok: false, powod };
  const a = normalizujAdres(adres);
  if (!a) return { ok: false, powod: 'Podaj adres strony, np. example.com.' };
  const l = typeof login === 'string' ? login.trim() : '';
  const blad = sprawdzPola(l, has);
  if (blad) return { ok: false, powod: blad };
  const teraz = Date.now();
  const istniejacy = wpisy.find((w) => w.adres === a.adres && w.login === l);
  if (istniejacy) {
    istniejacy.haslo = has; istniejacy.zmieniono = teraz;
    zapisz();
    return { ok: true, id: istniejacy.id, zmieniono: true };
  }
  if (wpisy.length >= LIMIT_WPISOW) return { ok: false, powod: 'Sejf jest pełny.' };
  const id = crypto.randomBytes(9).toString('base64url');
  wpisy.push({ id, adres: a.adres, login: l, haslo: has, utworzono: teraz, zmieniono: teraz });
  zapisz();
  return { ok: true, id, zmieniono: false };
}

function zmien(id, { login, haslo: has }) {
  const w = znajdz(id);
  if (!w) return { ok: false, powod: powod || 'Nie ma takiego wpisu.' };
  const l = typeof login === 'string' ? login.trim() : w.login;
  const h = typeof has === 'string' && has.length ? has : w.haslo;
  const blad = sprawdzPola(l, h);
  if (blad) return { ok: false, powod: blad };
  if (wpisy.some((x) => x !== w && x.adres === w.adres && x.login === l)) return { ok: false, powod: 'Dla tej strony jest już zapisany taki login.' };
  w.login = l; w.haslo = h; w.zmieniono = Date.now();
  zapisz();
  return { ok: true };
}

function usun(id) {
  if (!otworz()) return false;
  const przed = wpisy.length;
  wpisy = wpisy.filter((w) => w.id !== String(id));
  if (wpisy.length === przed) return false;
  zapisz();
  return true;
}

/* Usuniecie wszystkiego wymienia tez klucz i kasuje kopie zapasowa pliku,
   zeby po starych wpisach nie zostal na dysku zaden odczytywalny slad. */
async function usunWszystkie() {
  if (!otworz()) return false;
  wpisy = [];
  klucz = crypto.randomBytes(32);
  magazyn.data.klucz = safeStorage.encryptString(klucz.toString('base64')).toString('base64');
  zapisz();
  // Zapis odklada poprzedni plik jako .bak, wiec kopie kasujemy dopiero po nim.
  try { await magazyn.flush(); } catch (_) {}
  try { fs.rmSync(`${sciezka()}.bak`, { force: true }); } catch (_) {}
  return true;
}

/* Kopiowanie hasla odbywa sie w procesie glownym, wiec haslo nie musi w tym
   celu trafiac do strony Ustawien. Po minucie schowek jest czyszczony, o ile
   nadal jest w nim to haslo. */
function kopiuj(id) {
  const h = haslo(id);
  if (h === null) return false;
  clipboard.writeText(h);
  clearTimeout(zegarSchowka);
  zegarSchowka = setTimeout(() => {
    try { if (clipboard.readText() === h) clipboard.clear(); } catch (_) {}
  }, SCHOWEK_MS);
  if (zegarSchowka.unref) zegarSchowka.unref();
  return true;
}

/* ------------------------------------------------- przenoszenie hasel
   Sejf jest przypisany do konta na tym komputerze, wiec na inny komputer
   hasla przenosi sie plikiem. Dwa formaty:
   - plik Nazuny zaszyfrowany haslem podanym przez uzytkownika (AES-256-GCM,
     klucz z hasla przez scrypt). Do przenosin miedzy wlasnymi komputerami;
   - CSV bez szyfrowania, w ukladzie kolumn Chrome (name, url, username,
     password), ktory wczytuja tez inne przegladarki i menedzery hasel.
   Wczytywanie rozumie oba formaty oraz CSV z Chrome, Edge i Firefoksa. */
const FORMAT_PLIKU = 'nazuna-hasla';
const SCRYPT = { N: 65536, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const MIN_HASLO_PLIKU = 8;
const LIMIT_PLIKU = 16 * 1024 * 1024;

function kluczZHasla(hasloPliku, sol, parametry) {
  return crypto.scryptSync(Buffer.from(String(hasloPliku).normalize('NFKC'), 'utf8'), sol, 32, parametry);
}

/** Wszystkie wpisy jako tekst zaszyfrowanego pliku Nazuny. */
function eksportZaszyfrowany(hasloPliku) {
  if (!otworz()) return { ok: false, powod };
  if (typeof hasloPliku !== 'string' || hasloPliku.length < MIN_HASLO_PLIKU) return { ok: false, powod: `Hasło do pliku musi mieć co najmniej ${MIN_HASLO_PLIKU} znaków.` };
  if (!wpisy.length) return { ok: false, powod: 'Nie ma jeszcze żadnych haseł do zapisania.' };
  const sol = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const k = kluczZHasla(hasloPliku, sol, SCRYPT);
  const szyfr = crypto.createCipheriv('aes-256-gcm', k, iv);
  szyfr.setAAD(Buffer.from(`${FORMAT_PLIKU}|1`, 'utf8'));
  const jawne = JSON.stringify(wpisy.map((w) => ({ a: w.adres, l: w.login, h: w.haslo, u: w.utworzono, z: w.zmieniono })));
  const tresc = Buffer.concat([szyfr.update(jawne, 'utf8'), szyfr.final()]);
  const plik = {
    format: FORMAT_PLIKU, wersja: 1,
    kdf: { alg: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, sol: sol.toString('base64') },
    iv: iv.toString('base64'), znacznik: szyfr.getAuthTag().toString('base64'), dane: tresc.toString('base64')
  };
  return { ok: true, tekst: JSON.stringify(plik), liczba: wpisy.length };
}

function poleCsv(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Wszystkie wpisy jako CSV bez szyfrowania (uklad kolumn Chrome). */
function eksportCsv() {
  if (!otworz()) return { ok: false, powod };
  if (!wpisy.length) return { ok: false, powod: 'Nie ma jeszcze żadnych haseł do zapisania.' };
  const linie = ['name,url,username,password'];
  for (const w of wpisy) linie.push([hostZ(w.adres), `${w.adres}/`, w.login, w.haslo].map(poleCsv).join(','));
  return { ok: true, tekst: `${linie.join('\r\n')}\r\n`, liczba: wpisy.length };
}

/* Czyta CSV z cudzyslowami i znakami nowej linii wewnatrz pol. */
function czytajCsv(tekst) {
  const wiersze = [];
  let wiersz = [], pole = '', wCudzyslowie = false;
  const t = String(tekst).replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const z = t[i];
    if (wCudzyslowie) {
      if (z === '"') { if (t[i + 1] === '"') { pole += '"'; i++; } else wCudzyslowie = false; } else pole += z;
    } else if (z === '"' && pole === '') wCudzyslowie = true;   // cudzyslow otwiera pole tylko na jego poczatku
    else if (z === ',') { wiersz.push(pole); pole = ''; }
    else if (z === '\n' || z === '\r') {
      if (z === '\r' && t[i + 1] === '\n') i++;
      wiersz.push(pole); pole = '';
      if (wiersz.some((x) => x !== '')) wiersze.push(wiersz);
      wiersz = [];
    } else pole += z;
  }
  wiersz.push(pole);
  if (wiersz.some((x) => x !== '')) wiersze.push(wiersz);
  return wiersze;
}

/* Wpisy z CSV: kolumny rozpoznajemy po nazwach z naglowka (Chrome i Edge:
   url, username, password; Firefox: url, username, password; inne menedzery
   uzywaja podobnych nazw). */
function wpisyZCsv(tekst) {
  const wiersze = czytajCsv(tekst);
  if (wiersze.length < 2) return null;
  const naglowek = wiersze[0].map((n) => n.trim().toLowerCase());
  const kolumna = (...nazwy) => naglowek.findIndex((n) => nazwy.includes(n));
  const iUrl = kolumna('url', 'login_uri', 'website', 'uri', 'origin');
  const iLogin = kolumna('username', 'login_username', 'login', 'user');
  const iHaslo = kolumna('password', 'login_password');
  if (iUrl < 0 || iHaslo < 0) return null;
  return wiersze.slice(1).map((w) => ({ adres: w[iUrl] || '', login: iLogin >= 0 ? (w[iLogin] || '') : '', haslo: w[iHaslo] || '' }));
}

/** Rozpoznaje plik. Zwraca { rodzaj: 'nazuna' | 'csv' | null }. */
function rodzajPliku(tekst) {
  const t = String(tekst).replace(/^\uFEFF/, '').trimStart();
  if (t.startsWith('{')) {
    try { const j = JSON.parse(t); if (j && j.format === FORMAT_PLIKU) return 'nazuna'; } catch (_) {}
    return null;
  }
  return wpisyZCsv(t) ? 'csv' : null;
}

function odszyfrujPlik(tekst, hasloPliku) {
  const j = JSON.parse(String(tekst).replace(/^\uFEFF/, ''));
  if (j.format !== FORMAT_PLIKU || j.wersja !== 1 || !j.kdf || j.kdf.alg !== 'scrypt') throw new Error('format');
  // Parametry z pliku ograniczamy, zeby podstawiony plik nie zajal calej pamieci.
  const N = Number(j.kdf.N), r = Number(j.kdf.r), p = Number(j.kdf.p);
  if (![16384, 32768, 65536, 131072].includes(N) || r !== 8 || p !== 1) throw new Error('format');
  const k = kluczZHasla(hasloPliku, Buffer.from(String(j.kdf.sol), 'base64'), { N, r, p, maxmem: 320 * 1024 * 1024 });
  // Stale dlugosci: skrocony znacznik z podstawionego pliku bylby latwiejszy do podrobienia.
  const iv = Buffer.from(String(j.iv), 'base64');
  const znacznik = Buffer.from(String(j.znacznik), 'base64');
  if (iv.length !== 12 || znacznik.length !== 16) throw new Error('format');
  const szyfr = crypto.createDecipheriv('aes-256-gcm', k, iv, { authTagLength: 16 });
  szyfr.setAAD(Buffer.from(`${FORMAT_PLIKU}|1`, 'utf8'));
  szyfr.setAuthTag(znacznik);
  const jawne = Buffer.concat([szyfr.update(Buffer.from(String(j.dane), 'base64')), szyfr.final()]).toString('utf8');
  return JSON.parse(jawne).map((o) => ({ adres: String(o.a || ''), login: String(o.l || ''), haslo: String(o.h || '') }));
}

/* Dolacza wpisy do sejfu: nowy adres i login to nowy wpis, ten sam adres i
   login z innym haslem to zmiana hasla, identyczne sa pomijane. */
function dolacz(lista) {
  const licznik = { dodane: 0, zmienione: 0, pominiete: 0, odrzucone: 0 };
  const teraz = Date.now();
  for (const n of lista) {
    const a = normalizujAdres(n.adres);
    const l = typeof n.login === 'string' ? n.login.trim() : '';
    if (!a || sprawdzPola(l, n.haslo)) { licznik.odrzucone++; continue; }
    const jest = wpisy.find((w) => w.adres === a.adres && w.login === l);
    if (jest) {
      if (jest.haslo === n.haslo) { licznik.pominiete++; continue; }
      jest.haslo = n.haslo; jest.zmieniono = teraz; licznik.zmienione++;
    } else {
      if (wpisy.length >= LIMIT_WPISOW) { licznik.odrzucone++; continue; }
      wpisy.push({ id: crypto.randomBytes(9).toString('base64url'), adres: a.adres, login: l, haslo: n.haslo, utworzono: teraz, zmieniono: teraz });
      licznik.dodane++;
    }
  }
  if (licznik.dodane || licznik.zmienione) zapisz();
  return licznik;
}

/** Wczytuje hasla z tekstu pliku. Dla pliku Nazuny potrzebne jest haslo pliku. */
function importuj(tekst, hasloPliku) {
  if (!otworz()) return { ok: false, powod };
  if (typeof tekst !== 'string' || tekst.length > LIMIT_PLIKU) return { ok: false, powod: 'Plik jest za duży.' };
  const rodzaj = rodzajPliku(tekst);
  if (!rodzaj) return { ok: false, powod: 'To nie jest plik z hasłami, który Nazuna umie wczytać (plik Nazuny albo CSV z przeglądarki).' };
  let lista;
  if (rodzaj === 'nazuna') {
    if (typeof hasloPliku !== 'string' || !hasloPliku) return { ok: false, potrzebneHaslo: true };
    try { lista = odszyfrujPlik(tekst, hasloPliku); } catch (_) { return { ok: false, potrzebneHaslo: true, powod: 'Złe hasło do pliku albo plik jest uszkodzony.' }; }
  } else {
    lista = wpisyZCsv(tekst.replace(/^\uFEFF/, '').trimStart()) || [];
  }
  return { ok: true, rodzaj, ...dolacz(lista) };
}

/** Zapis oczekujacych zmian przed zamknieciem programu. */
function domknij() {
  try { return magazyn ? magazyn.flush() : Promise.resolve(); } catch (_) { return Promise.resolve(); }
}

module.exports = { eksportZaszyfrowany, eksportCsv, importuj, rodzajPliku, stan, lista, dlaStrony, haslo, dodaj, zmien, usun, usunWszystkie, kopiuj, domknij, normalizujAdres };
