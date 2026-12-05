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
    .map((w) => ({ id: w.id, adres: w.adres, host: hostZ(w.adres), login: w.login, zmieniono: w.zmieniono }))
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

/** Zapis oczekujacych zmian przed zamknieciem programu. */
function domknij() {
  try { return magazyn ? magazyn.flush() : Promise.resolve(); } catch (_) { return Promise.resolve(); }
}

module.exports = { stan, lista, dlaStrony, haslo, dodaj, zmien, usun, usunWszystkie, kopiuj, domknij, normalizujAdres };
