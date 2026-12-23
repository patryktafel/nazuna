'use strict';
/* Zrzut calej strony do pliku PNG - takze tej czesci, ktora jest ponizej ekranu
   (jak "Zrob zrzut ekranu" w Firefoksie z opcja calej strony).

   Obraz robi sam silnik przez protokol debugera karty (Page.captureScreenshot
   z captureBeyondViewport): jedno narysowanie calego ukladu strony, bez
   przewijania i sklejania kawalkow. Debuger jest dolaczany tylko na czas
   zrzutu. Gdy sie nie da (np. otwarte narzedzia dewelopera tej karty),
   powstaje zrzut samej widocznej czesci.

   Bardzo dlugie strony sa przycinane: powierzchni wiekszej niz MAKS_BOK
   pikseli na bok karta graficzna nie narysuje w jednym kawalku. Tekst zostaje
   w pelnej ostrosci, ucinany jest dol strony. */
const fs = require('fs');
const path = require('path');
const { dialog } = require('electron');
const data = require('./data');
const downloads = require('./downloads');
const urls = require('./urls');

const MAKS_BOK = 16000;
const CZEKAJ_MS = 25000;

function zLimitem(obietnica, ms) {
  return Promise.race([
    obietnica,
    new Promise((_, odrzuc) => { const z = setTimeout(() => odrzuc(new Error('za dlugo')), ms); if (z.unref) z.unref(); })
  ]);
}

async function calaStrona(wc) {
  const dbg = wc.debugger;
  let sam = false;
  if (!dbg.isAttached()) { dbg.attach('1.3'); sam = true; }
  try {
    const uklad = await zLimitem(dbg.sendCommand('Page.getLayoutMetrics'), 5000);
    const rozmiar = uklad.cssContentSize || uklad.contentSize || {};
    const skala = await zLimitem(dbg.sendCommand('Runtime.evaluate', { expression: 'window.devicePixelRatio', returnByValue: true }), 5000);
    // Wartosc pochodzi ze strony, wiec tylko z rozsadnego zakresu.
    const dpr = Math.min(5, Math.max(0.25, Number(skala && skala.result && skala.result.value) || 1));
    const maks = Math.max(200, Math.floor(MAKS_BOK / dpr));
    const szer = Math.max(1, Math.ceil(rozmiar.width || 0));
    const wys = Math.max(1, Math.ceil(rozmiar.height || 0));
    const przyciety = szer > maks || wys > maks;
    const wynik = await zLimitem(dbg.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: Math.min(szer, maks), height: Math.min(wys, maks), scale: 1 }
    }), CZEKAJ_MS);
    return { obraz: Buffer.from(wynik.data, 'base64'), przyciety, calosc: true };
  } finally {
    if (sam) { try { dbg.detach(); } catch (_) {} }
  }
}

function nazwaPliku(adres) {
  const d = new Date();
  const dwa = (n) => String(n).padStart(2, '0');
  const kiedy = `${d.getFullYear()}-${dwa(d.getMonth() + 1)}-${dwa(d.getDate())} ${dwa(d.getHours())}.${dwa(d.getMinutes())}.${dwa(d.getSeconds())}`;
  let host = '';
  try { host = /^https?:/i.test(adres) ? urls.hostOf(adres) : ''; } catch (_) {}
  host = String(host || '').replace(/[^a-z0-9.-]/gi, '_').slice(0, 60);
  return `Zrzut ${host ? `${host} ` : ''}${kiedy}.png`;
}

function wolnaSciezka(folder, nazwa) {
  const ext = path.extname(nazwa);
  const baza = path.basename(nazwa, ext);
  let cel = path.join(folder, nazwa);
  for (let n = 1; fs.existsSync(cel); n++) cel = path.join(folder, `${baza} (${n})${ext}`);
  return cel;
}

const wToku = new WeakSet();

/* Zrzut aktywnej karty okna. Zwraca opis wyniku dla powiadomienia w rogu:
   { ok, plik, id, przyciety, calosc } albo { ok: false, powod } / { anulowano }. */
async function zrob(win) {
  const tab = win && win.activeTab && win.activeTab();
  const wc = tab && tab.wc;
  if (!wc || wc.isDestroyed()) return { ok: false, powod: 'Nie ma strony do zapisania' };
  if (wToku.has(wc)) return { ok: false, powod: 'Zrzut tej strony już powstaje' };
  wToku.add(wc);
  try {
    let wynik;
    try { wynik = await calaStrona(wc); }
    catch (_) {
      // Bez debugera (np. otwarte narzedzia dewelopera): sama widoczna czesc.
      const obraz = await zLimitem(wc.capturePage(), CZEKAJ_MS);
      wynik = { obraz: obraz.toPNG(), przyciety: false, calosc: false };
    }
    if (!wynik.obraz || !wynik.obraz.length) return { ok: false, powod: 'Strona nie dała się narysować' };
    const nazwa = nazwaPliku(tab.displayUrl || tab.url || '');
    let cel;
    if (data.settings.get('askWhereToSave', false)) {
      const wybor = await dialog.showSaveDialog(win.win, {
        title: 'Zapisz zrzut strony',
        defaultPath: path.join(downloads.defaultDir(), nazwa),
        filters: [{ name: 'Obraz PNG', extensions: ['png'] }]
      });
      if (wybor.canceled || !wybor.filePath) return { anulowano: true };
      cel = wybor.filePath;
    } else {
      cel = wolnaSciezka(downloads.defaultDir(), nazwa);
    }
    await fs.promises.writeFile(cel, wynik.obraz);
    const wpis = downloads.dodajGotowy({
      filename: path.basename(cel), savePath: cel, url: tab.displayUrl || '', mime: 'image/png',
      total: wynik.obraz.length, prywatne: !!win.isPrivate
    });
    return { ok: true, plik: path.basename(cel), id: wpis.id, przyciety: wynik.przyciety, calosc: wynik.calosc };
  } catch (err) {
    return { ok: false, powod: 'Nie udało się zapisać zrzutu strony' };
  } finally {
    wToku.delete(wc);
  }
}

module.exports = { zrob };
