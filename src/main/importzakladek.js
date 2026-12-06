/* Przenoszenie zakladek z innych przegladarek (kreator powitalny i Ustawienia).

   Czytamy tylko pliki zakladek na tym komputerze, nic nie idzie do sieci:
   - Chrome, Edge, Brave, Vivaldi, Opera (silnik Chromium): plik JSON "Bookmarks"
     w folderze profilu - czytelny takze przy wlaczonej przegladarce.
   - Firefox: baza places.sqlite. Firefox trzyma ja otwarta, wiec kopiujemy ja
     (z plikiem -wal) do folderu tymczasowego i czytamy kopie (node:sqlite).
   Pasek zakladek trafia na pasek Nazuny (gdy pusty - wprost, inaczej do
   folderu "Z <przegladarki>"), reszta do menu zakladek, w folderze
   "Z <przegladarki>". Foldery zostaja, adresy juz obecne w tym miejscu sa
   pomijane, zakladki inne niz http(s) (np. javascript:) tez - z bezpieczenstwa.
   Renderer podaje tylko id z listy wykryj(); sciezek z zewnatrz nie
   przyjmujemy. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const data = require('./data');

const MAC = process.platform === 'darwin';
const LINUX = process.platform === 'linux';
const LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
/* macOS: wszystkie przegladarki trzymaja profile w ~/Library/Application Support,
   foldery profili (Default, Profile N) i pliki maja te same nazwy co w Windows. */
const MAC_AS = path.join(os.homedir(), 'Library', 'Application Support');

/* Linux: profile leza w ~/.config, a przy przegladarkach zainstalowanych jako
   snap albo flatpak - w ich wlasnych folderach w katalogu domowym. */
const DOM = os.homedir();
const KONFIG = process.env.XDG_CONFIG_HOME || path.join(DOM, '.config');
function pierwszyIstniejacy(sciezki) {
  for (const s of sciezki) { try { if (fs.existsSync(s)) return s; } catch (_) {} }
  return sciezki[0];
}

const CHROMIUMY = LINUX ? [
  { klucz: 'chrome', nazwa: 'Chrome', dir: pierwszyIstniejacy([path.join(KONFIG, 'google-chrome'), path.join(DOM, '.var', 'app', 'com.google.Chrome', 'config', 'google-chrome')]) },
  { klucz: 'chromium', nazwa: 'Chromium', dir: pierwszyIstniejacy([path.join(KONFIG, 'chromium'), path.join(DOM, 'snap', 'chromium', 'common', 'chromium'), path.join(DOM, '.var', 'app', 'org.chromium.Chromium', 'config', 'chromium')]) },
  { klucz: 'edge', nazwa: 'Edge', dir: path.join(KONFIG, 'microsoft-edge') },
  { klucz: 'brave', nazwa: 'Brave', dir: pierwszyIstniejacy([path.join(KONFIG, 'BraveSoftware', 'Brave-Browser'), path.join(DOM, 'snap', 'brave', 'current', '.config', 'BraveSoftware', 'Brave-Browser'), path.join(DOM, '.var', 'app', 'com.brave.Browser', 'config', 'BraveSoftware', 'Brave-Browser')]) },
  { klucz: 'vivaldi', nazwa: 'Vivaldi', dir: path.join(KONFIG, 'vivaldi') }
] : MAC ? [
  { klucz: 'chrome', nazwa: 'Chrome', dir: path.join(MAC_AS, 'Google', 'Chrome') },
  { klucz: 'edge', nazwa: 'Edge', dir: path.join(MAC_AS, 'Microsoft Edge') },
  { klucz: 'brave', nazwa: 'Brave', dir: path.join(MAC_AS, 'BraveSoftware', 'Brave-Browser') },
  { klucz: 'vivaldi', nazwa: 'Vivaldi', dir: path.join(MAC_AS, 'Vivaldi') }
] : [
  { klucz: 'chrome', nazwa: 'Chrome', dir: path.join(LOCAL, 'Google', 'Chrome', 'User Data') },
  { klucz: 'edge', nazwa: 'Edge', dir: path.join(LOCAL, 'Microsoft', 'Edge', 'User Data') },
  { klucz: 'brave', nazwa: 'Brave', dir: path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data') },
  { klucz: 'vivaldi', nazwa: 'Vivaldi', dir: path.join(LOCAL, 'Vivaldi', 'User Data') }
];
const OPERY = LINUX ? [
  { klucz: 'opera', nazwa: 'Opera', dir: pierwszyIstniejacy([path.join(KONFIG, 'opera'), path.join(DOM, 'snap', 'opera', 'current', '.config', 'opera')]) }
] : MAC ? [
  { klucz: 'opera', nazwa: 'Opera', dir: path.join(MAC_AS, 'com.operasoftware.Opera') },
  { klucz: 'operagx', nazwa: 'Opera GX', dir: path.join(MAC_AS, 'com.operasoftware.OperaGX') }
] : [
  { klucz: 'opera', nazwa: 'Opera', dir: path.join(ROAMING, 'Opera Software', 'Opera Stable') },
  { klucz: 'operagx', nazwa: 'Opera GX', dir: path.join(ROAMING, 'Opera Software', 'Opera GX Stable') }
];
const FIREFOX_PROFILE = LINUX
  ? pierwszyIstniejacy([path.join(DOM, '.mozilla', 'firefox'), path.join(DOM, 'snap', 'firefox', 'common', '.mozilla', 'firefox'), path.join(DOM, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox')])
  : MAC
  ? path.join(MAC_AS, 'Firefox', 'Profiles')
  : path.join(ROAMING, 'Mozilla', 'Firefox', 'Profiles');

function dozwolonyAdres(url) {
  try { const u = new URL(String(url || '')); return u.protocol === 'http:' || u.protocol === 'https:'; } catch (_) { return false; }
}
function policz(wezly) {
  let n = 0;
  for (const w of wezly || []) n += w.typ === 'link' ? 1 : policz(w.dzieci);
  return n;
}

/* ------------------------------------------------------------ Chromium */
function drzewoChromium(wezel) {
  const wynik = [];
  for (const w of (wezel && wezel.children) || []) {
    if (w.type === 'url' && dozwolonyAdres(w.url)) wynik.push({ typ: 'link', tytul: String(w.name || ''), url: String(w.url) });
    else if (w.type === 'folder') {
      const dzieci = drzewoChromium(w);
      if (dzieci.length) wynik.push({ typ: 'folder', tytul: String(w.name || 'Folder'), dzieci });
    }
  }
  return wynik;
}
function czytajChromium(plik) {
  const json = JSON.parse(fs.readFileSync(plik, 'utf8'));
  const r = json.roots || {};
  return {
    pasek: drzewoChromium(r.bookmark_bar),
    menu: [...drzewoChromium(r.other), ...drzewoChromium(r.synced)]
  };
}
function nazwyProfiliChromium(userData) {
  try {
    const ls = JSON.parse(fs.readFileSync(path.join(userData, 'Local State'), 'utf8'));
    return (ls.profile && ls.profile.info_cache) || {};
  } catch (_) { return {}; }
}
function wykryjChromium(lista) {
  for (const p of CHROMIUMY) {
    let foldery = [];
    try { foldery = fs.readdirSync(p.dir).filter((f) => f === 'Default' || /^Profile \d+$/.test(f)); } catch (_) { continue; }
    const nazwy = nazwyProfiliChromium(p.dir);
    for (const f of foldery) {
      const plik = path.join(p.dir, f, 'Bookmarks');
      if (!fs.existsSync(plik)) continue;
      lista.push({ id: `${p.klucz}:${f}`, przegladarka: p.nazwa, profil: (nazwy[f] && nazwy[f].name) || '', czytaj: () => czytajChromium(plik) });
    }
  }
  for (const p of OPERY) {
    const plik = path.join(p.dir, 'Bookmarks');
    if (fs.existsSync(plik)) lista.push({ id: p.klucz, przegladarka: p.nazwa, profil: '', czytaj: () => czytajChromium(plik) });
  }
}

/* ------------------------------------------------------------- Firefox */
function czytajFirefox(folderProfilu) {
  const { DatabaseSync } = require('node:sqlite');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nazuna-import-'));
  try {
    for (const f of ['places.sqlite', 'places.sqlite-wal']) {
      const z = path.join(folderProfilu, f);
      if (fs.existsSync(z)) fs.copyFileSync(z, path.join(tmp, f));
    }
    const db = new DatabaseSync(path.join(tmp, 'places.sqlite'));
    let wiersze;
    try {
      wiersze = db.prepare(`SELECT b.id, b.type, b.parent, b.position, b.title, b.guid, p.url
        FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk ORDER BY b.parent, b.position`).all();
    } finally { db.close(); }
    const dzieci = new Map();
    for (const w of wiersze) {
      if (!dzieci.has(w.parent)) dzieci.set(w.parent, []);
      dzieci.get(w.parent).push(w);
    }
    const zbuduj = (id) => {
      const wynik = [];
      for (const w of dzieci.get(id) || []) {
        if (w.type === 1 && dozwolonyAdres(w.url)) wynik.push({ typ: 'link', tytul: String(w.title || w.url), url: String(w.url) });
        else if (w.type === 2) {
          const d = zbuduj(w.id);
          if (d.length) wynik.push({ typ: 'folder', tytul: String(w.title || 'Folder'), dzieci: d });
        }
      }
      return wynik;
    };
    const korzen = (guid) => { const w = wiersze.find((x) => x.guid === guid); return w ? zbuduj(w.id) : []; };
    return {
      pasek: korzen('toolbar_____'),
      menu: [...korzen('menu________'), ...korzen('unfiled_____'), ...korzen('mobile______')]
    };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
}
function wykryjFirefox(lista) {
  let foldery = [];
  try { foldery = fs.readdirSync(FIREFOX_PROFILE); } catch (_) { return; }
  for (const f of foldery) {
    const folder = path.join(FIREFOX_PROFILE, f);
    if (!fs.existsSync(path.join(folder, 'places.sqlite'))) continue;
    // "abcd1234.default-release" -> "default-release"
    lista.push({ id: `firefox:${f}`, przegladarka: 'Firefox', profil: f.replace(/^[^.]*\./, ''), czytaj: () => czytajFirefox(folder) });
  }
}

/* --------------------------------------------------------------- publiczne */
function znajdz() {
  const lista = [];
  wykryjChromium(lista);
  wykryjFirefox(lista);
  return lista;
}

/* Lista do pokazania: tylko zrodla, w ktorych naprawde sa jakies zakladki. */
/* Samo policzenie zakladek wymaga wczytania plikow innych przegladarek (u
   Firefoksa takze skopiowania bazy), a strona Ustawien i kreator pytaja o to
   przy otwarciu. Wynik sluzy przez minute. */
let wykryte = null;   // { czas, wynik }
function wykryj() {
  if (wykryte && Date.now() - wykryte.czas < 60 * 1000) return wykryte.wynik;
  const wynik = [];
  for (const z of znajdz()) {
    try {
      const d = z.czytaj();
      const liczba = policz(d.pasek) + policz(d.menu);
      if (liczba) wynik.push({ id: z.id, przegladarka: z.przegladarka, profil: z.profil, liczba });
    } catch (err) {
      console.warn('[import] nie moge odczytac', z.id, err.message);
    }
  }
  wykryte = { czas: Date.now(), wynik };
  return wynik;
}

function wstaw(wezly, parent, zbior, licznik) {
  for (const w of wezly) {
    if (w.typ === 'link') {
      if (zbior.has(w.url)) { licznik.pominiete++; continue; }
      zbior.add(w.url);
      data.addBookmark({ title: w.tytul || w.url, url: w.url, parent });
      licznik.dodane++;
    } else {
      const f = data.addFolder(w.tytul, parent);
      const przed = licznik.dodane;
      wstaw(w.dzieci, f.id, zbior, licznik);
      // Same powtorki (np. drugi import) - nie zostawiamy pustego folderu.
      if (licznik.dodane === przed) data.removeBookmark(f.id);
    }
  }
}

function importuj(id) {
  const z = znajdz().find((x) => x.id === id);
  if (!z) return { ok: false, powod: 'Nie znaleziono tej przeglądarki' };
  let d;
  try { d = z.czytaj(); } catch (err) { return { ok: false, powod: 'Nie udało się odczytać zakładek' }; }
  const nazwaFolderu = `Z ${z.przegladarka}${z.profil && z.profil !== 'default-release' ? ` (${z.profil})` : ''}`;
  return wstawDrzewo(d, nazwaFolderu, false);
}

/* Wstawia odczytane zakladki ({ pasek, menu }) do Nazuny. Pasek trafia na
   pasek (wprost, gdy jest pusty, inaczej do folderu), reszta do menu
   zakladek. menuWprost: przy imporcie z pliku do pustego menu zakladki ida
   wprost, bez folderu, zeby plik wyeksportowany z Nazuny odtwarzal uklad. */
function wstawDrzewo(d, nazwaFolderu, menuWprost) {
  const licznik = { dodane: 0, pominiete: 0 };
  const juzWMiejscu = (gdzie) => new Set(data.bookmarkList()
    .filter((b) => b.type === 'link' && data.miejsceZakladki(b.parent) === gdzie).map((b) => b.url));
  if (d.pasek.length) {
    const naPasku = juzWMiejscu('bar');
    const pustyPasek = !data.bookmarkList().some((b) => b.parent === 'bar');
    const cel = pustyPasek ? 'bar' : data.addFolder(nazwaFolderu, 'bar').id;
    const przed = licznik.dodane;
    wstaw(d.pasek, cel, naPasku, licznik);
    if (cel !== 'bar' && licznik.dodane === przed) data.removeBookmark(cel);
  }
  if (d.menu.length) {
    const wMenu = juzWMiejscu('menu');
    const pusteMenu = !data.bookmarkList().some((b) => b.parent === 'menu' || b.parent === 'other');
    const cel = menuWprost && pusteMenu ? 'menu' : data.addFolder(nazwaFolderu, 'menu').id;
    const przed = licznik.dodane;
    wstaw(d.menu, cel, wMenu, licznik);
    if (cel !== 'menu' && licznik.dodane === przed) data.removeBookmark(cel);
  }
  return { ok: true, ...licznik };
}

/* ------------------------------------------------- plik z zakladkami (HTML)
   Format "Netscape Bookmark File", ten sam, ktory zapisuja i wczytuja Chrome,
   Firefox, Edge i inne przegladarki. Plik z Nazuny da sie wiec wczytac gdzie
   indziej, a plik z innej przegladarki w Nazunie. */
const LIMIT_PLIKU = 32 * 1024 * 1024;

function encje(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function bezEncji(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (cale, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&';
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    if (k === 'nbsp') return ' ';
    const kod = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    try { return Number.isFinite(kod) && kod > 0 ? String.fromCodePoint(kod) : cale; } catch (_) { return cale; }
  });
}

/** Zakladki Nazuny jako tekst pliku HTML. Zwraca tez liczbe zapisanych linkow. */
function eksportHtml() {
  const items = data.bookmarkList();
  let liczba = 0;
  const dzieci = (parent, wciecie) => {
    let wynik = '';
    for (const b of items) {
      const tutaj = b.parent === parent || (parent === 'menu' && b.parent === 'other');
      if (!tutaj) continue;
      const data1 = Math.floor((b.ts || Date.now()) / 1000);
      if (b.type === 'link') {
        if (!dozwolonyAdres(b.url)) continue;
        liczba++;
        wynik += `${wciecie}<DT><A HREF="${encje(b.url)}" ADD_DATE="${data1}">${encje(b.title || b.url)}</A>\n`;
      } else if (b.type === 'folder') {
        wynik += `${wciecie}<DT><H3 ADD_DATE="${data1}">${encje(b.title || 'Folder')}</H3>\n${wciecie}<DL><p>\n${dzieci(b.id, wciecie + '    ')}${wciecie}</DL><p>\n`;
      } else if (b.type === 'separator') {
        wynik += `${wciecie}<HR>\n`;
      }
    }
    return wynik;
  };
  const pasek = dzieci('bar', '        ');
  const menu = dzieci('menu', '    ');
  const tekst = '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n'
    + '<!-- This is an automatically generated file.\n     It will be read and overwritten.\n     DO NOT EDIT! -->\n'
    + '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n'
    + '<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n'
    + `    <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Pasek zakładek</H3>\n    <DL><p>\n${pasek}    </DL><p>\n`
    + menu
    + '</DL><p>\n';
  return { tekst, liczba };
}

/** Czyta plik HTML z zakladkami do postaci { pasek, menu }. */
function parsujHtml(tekst) {
  const korzen = { dzieci: [], pasek: false };
  const stos = [korzen];
  let oczekujacy = null;   // folder z ostatniego <H3>, czekajacy na swoje <DL>
  const re = /<DT>\s*<H3([^>]*)>([\s\S]*?)<\/H3>|<DT>\s*<A([^>]*)>([\s\S]*?)<\/A>|<DL[^>]*>|<\/DL>/gi;
  let m;
  while ((m = re.exec(tekst))) {
    const znacznik = m[0];
    const szczyt = stos[stos.length - 1];
    if (m[1] !== undefined) {
      oczekujacy = { typ: 'folder', tytul: bezEncji(m[2].replace(/<[^>]*>/g, '')).trim() || 'Folder', dzieci: [], pasek: /PERSONAL_TOOLBAR_FOLDER\s*=\s*"?true/i.test(m[1]) };
      szczyt.dzieci.push(oczekujacy);
    } else if (m[3] !== undefined) {
      const href = /HREF\s*=\s*"([^"]*)"/i.exec(m[3]) || /HREF\s*=\s*'([^']*)'/i.exec(m[3]);
      const url = href ? bezEncji(href[1]).trim() : '';
      if (dozwolonyAdres(url)) szczyt.dzieci.push({ typ: 'link', tytul: bezEncji(m[4].replace(/<[^>]*>/g, '')).trim(), url });
    } else if (/^<DL/i.test(znacznik)) {
      // <DL> zaraz po <H3> otwiera ten folder; pierwszy <DL> pliku to korzen.
      if (oczekujacy) { stos.push(oczekujacy); oczekujacy = null; } else if (stos.length > 1 || korzen.otwarty) stos.push({ dzieci: szczyt.dzieci });
      korzen.otwarty = true;
    } else if (stos.length > 1) {
      stos.pop();
      oczekujacy = null;
    }
  }
  const czysc = (wezly) => wezly
    .map((w) => (w.typ === 'folder' ? { typ: 'folder', tytul: w.tytul, dzieci: czysc(w.dzieci), pasek: w.pasek } : w))
    .filter((w) => w.typ === 'link' || w.dzieci.length);
  const wszystko = czysc(korzen.dzieci);
  const pasek = [];
  const menu = [];
  for (const w of wszystko) {
    if (w.typ === 'folder' && w.pasek) pasek.push(...w.dzieci);
    else menu.push(w);
  }
  const bezZnacznika = (wezly) => wezly.map((w) => (w.typ === 'folder' ? { typ: 'folder', tytul: w.tytul, dzieci: bezZnacznika(w.dzieci) } : w));
  return { pasek: bezZnacznika(pasek), menu: bezZnacznika(menu) };
}

/** Wczytuje zakladki z pliku HTML wskazanego przez uzytkownika. */
function importujZPliku(plik) {
  let tekst;
  try {
    if (fs.statSync(plik).size > LIMIT_PLIKU) return { ok: false, powod: 'Plik jest za duży' };
    tekst = fs.readFileSync(plik, 'utf8');
  } catch (_) { return { ok: false, powod: 'Nie udało się odczytać pliku' }; }
  if (!/<DT>\s*<A\s/i.test(tekst)) return { ok: false, powod: 'W tym pliku nie ma zakładek (oczekiwany plik HTML z zakładkami)' };
  const d = parsujHtml(tekst);
  if (!policz(d.pasek) && !policz(d.menu)) return { ok: false, powod: 'W tym pliku nie ma zakładek z adresami stron' };
  return wstawDrzewo(d, 'Z pliku', true);
}

module.exports = { wykryj, importuj, eksportHtml, parsujHtml, importujZPliku };
