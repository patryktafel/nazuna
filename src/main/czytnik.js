'use strict';
/* Tryb czytania: sam tekst artykulu, bez menu, reklam i ramek (jak widok
   czytelnika w Firefoksie). Tresc wyluskuje biblioteka Readability od Mozilli
   (src/ui/vendor/readability, licencja Apache 2.0 obok) - ta sama, ktorej
   uzywa Firefox.

   Biblioteka dziala na zywym dokumencie strony, ale w osobnym, odizolowanym
   swiecie skryptow: strona nie widzi jej zmiennych i nie moze jej podmienic.
   Artykul wraca do procesu glownego jako zwykly tekst HTML, a wyswietla go
   strona nazuna://reader, ktora przed pokazaniem przepisuje go element po
   elemencie wedlug listy dozwolonych znacznikow (pages/reader.js). */
const fs = require('fs');
const path = require('path');
const { UI_DIR } = require('./constants');

// Numer swiata skryptow tylko dla trybu czytania (0 to strona, 999 to skrypt wstepny).
const SWIAT = 1207;
const CZEKAJ_MS = 8000;
const MAKS_TRESC = 3000000;

const zrodla = {};
function zrodlo(nazwa) {
  if (zrodla[nazwa] === undefined) {
    try { zrodla[nazwa] = fs.readFileSync(path.join(UI_DIR, 'vendor', 'readability', nazwa), 'utf8'); }
    catch (_) { zrodla[nazwa] = ''; }
  }
  return zrodla[nazwa];
}

function zLimitem(obietnica) {
  return Promise.race([
    obietnica,
    new Promise((gotowe) => { const z = setTimeout(() => gotowe(null), CZEKAJ_MS); if (z.unref) z.unref(); })
  ]);
}

/* Biblioteka w zamknietej funkcji: jej nazwy nie zostaja w swiecie skryptow,
   wiec kolejne wywolanie na tej samej stronie niczego nie deklaruje drugi raz. */
function kod(biblioteka, wyrazenie) {
  return `(() => { try {\n${biblioteka}\n;return (${wyrazenie});\n} catch (_) { return null; } })()`;
}

function mozna(wc) {
  try { return !!wc && !wc.isDestroyed() && /^https?:/i.test(wc.getURL()); } catch (_) { return false; }
}

/* Czy strona wyglada na artykul (szybka ocena, bez wyluskiwania tresci). */
async function czyCzytelna(wc) {
  const biblioteka = zrodlo('Readability-readerable.js');
  if (!biblioteka || !mozna(wc)) return false;
  try {
    const wynik = await zLimitem(wc.executeJavaScriptInIsolatedWorld(SWIAT, [{ code: kod(biblioteka, 'isProbablyReaderable(document) === true') }]));
    return wynik === true;
  } catch (_) { return false; }
}

/* Artykul z biezacej strony albo null, gdy nie ma czego wyluskac. */
async function artykul(wc) {
  const biblioteka = zrodlo('Readability.js');
  if (!biblioteka || !mozna(wc)) return null;
  const wyrazenie = `(() => {
    const a = new Readability(document.cloneNode(true)).parse();
    if (!a || !a.content) return null;
    const tnij = (s, n) => String(s == null ? '' : s).slice(0, n);
    return {
      tytul: tnij(a.title, 500), autor: tnij(a.byline, 300), strona: tnij(a.siteName, 200),
      tresc: tnij(a.content, ${MAKS_TRESC}), jezyk: tnij(a.lang || document.documentElement.lang, 20),
      kierunek: a.dir === 'rtl' ? 'rtl' : 'ltr', znakow: Number(a.length) || 0
    };
  })()`;
  try {
    const adres = wc.getURL();
    const a = await zLimitem(wc.executeJavaScriptInIsolatedWorld(SWIAT, [{ code: kod(biblioteka, wyrazenie) }]));
    if (!a || typeof a.tresc !== 'string' || a.znakow < 200) return null;
    // Odpowiedz przychodzi ze swiata strony: tylko oczekiwane pola, jako napisy i liczba.
    return {
      url: adres,
      tytul: String(a.tytul || ''), autor: String(a.autor || ''), strona: String(a.strona || ''),
      tresc: a.tresc.slice(0, MAKS_TRESC), jezyk: String(a.jezyk || ''),
      kierunek: a.kierunek === 'rtl' ? 'rtl' : 'ltr', znakow: Number(a.znakow) || 0
    };
  } catch (_) { return null; }
}

const ADRES_CZYTNIKA = /^nazuna:\/\/reader(\/|\?|#|$)/i;
function toCzytnik(url) { return ADRES_CZYTNIKA.test(String(url || '')); }

module.exports = { czyCzytelna, artykul, toCzytnik };
