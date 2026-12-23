'use strict';
const podgladPdf = require('./podgladPdf');
const path = require('path');
const fs = require('fs');
const { ipcMain, app, shell, net, clipboard, dialog, session, nativeTheme } = require('electron');
const data = require('./data');
const localFiles = require('./localFiles');
const urls = require('./urls');
const adblock = require('./adblock');
const extensions = require('./extensions');
const downloads = require('./downloads');
const sessions = require('./session');
const catalog = require('./catalog.json');
const widevine = require('./widevine');
const defaultBrowser = require('./defaultBrowser');
const updater = require('./updater');
const security = require('./security');
const certyfikaty = require('./certyfikaty');
const hasla = require('./hasla');
const haslaStrony = require('./haslaStrony');
const diagnostics = require('./diagnostics');
const privacy = require('./privacy');
const importZakladek = require('./importzakladek');
const { SEARCH_ENGINES, APP_NAME, rozstrzygnijMotyw } = require('./constants');
const W = require('./window');

/* Polozenie kursora przy przeciaganiu karty. Bierzemy je z procesu glownego,
   w tym samym ukladzie co pozycje okien. Wspolrzedne ekranu z paska (strony)
   przy monitorach o roznej skali (np. laptop 150% i monitor 100%) potrafily
   wskazywac inne miejsce niz to, gdzie naprawde byl kursor - karta wpadala
   wtedy do zlego okna albo wyrwana ladowala obok. */
function gdzieKursor(p) {
  const k = W.kursor();
  if (k && Number.isFinite(k.x) && Number.isFinite(k.y)) return { x: k.x, y: k.y };
  return { x: Number(p.x), y: Number(p.y) };
}

/* Srodek okna, gdy karta trafia do osobnego okna z menu, a nie z przeciagania. */
function srodekOkna(win) {
  try {
    const b = win.win.getBounds();
    return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 3)];
  } catch (_) { return [120, 120]; }
}

function ownerOf(sender) {
  for (const win of W.windows) {
    if (win.shell === sender) return win;
    if (win.tabs.some((t) => t.wc === sender)) return win;
    // Karta na zapas (patrz _prepareSpare() w window.js) czeka na promocje
    // poza tabs - jej strona (np. nowa karta) juz dziala i sama odpytuje
    // API (skroty, historia) dlugo przed tym, jak ktokolwiek w nia kliknie,
    // wiec bez tego kazde jej zapytanie trafialoby w brak okna i wracalo
    // puste, jakby nic sie nie udalo.
    if (win._spareTab && win._spareTab.wc === sender) return win;
    if (win.extensionPopup && win.extensionPopup.view.webContents === sender) return win;
    if (win.toastView && win.toastView.webContents === sender) return win;
  }
  // Brak dopasowania to sygnal, ze nadawca akurat nie nalezy do zadnego
  // znanego okna (np. karta w trakcie przenoszenia miedzy oknami) - zamiast
  // zgadywac i dzialac na przypadkowym, skupionym oknie, wolimy nic nie
  // robic. register() nizej juz i tak liczy sie z brakiem okna.
  return null;
}

async function suggest(query, win) {
  const q = String(query || '').trim();
  const results = [];
  if (!q) return results;

  const seen = new Set();
  const push = (item) => {
    const key = `${item.kind}:${item.value}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(item);
  };

  if (urls.looksLikeUrl(q) || /^[a-z]+:\/\//i.test(q)) {
    push({ kind: 'url', title: q, value: urls.resolve(q), subtitle: 'Otwórz adres' });
  }

  const lower = q.toLowerCase();
  const bookmarks = data.bookmarkList()
    .filter((b) => b.type === 'link' && ((b.title || '').toLowerCase().includes(lower) || b.url.toLowerCase().includes(lower)))
    .slice(0, 3);
  for (const b of bookmarks) push({ kind: 'bookmark', title: b.title, value: b.url, subtitle: urls.prettyHost(b.url) });

  for (const h of data.searchHistory(q, 5)) {
    push({ kind: 'history', title: h.title, value: h.url, subtitle: urls.prettyHost(h.url) });
  }

  if (data.settings.get('showSuggestions', true)) {
    const engine = urls.engine();
    if (engine.suggest) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1500);
        /* Okno prywatne pyta przez wlasna sesje (tylko w pamieci). Przez sesje
           domyslna tekst wpisywany w oknie prywatnym trafial do pamieci
           podrecznej zwyklego profilu na dysku. Ciasteczek nie wysylamy nigdy. */
        const pobierz = win && win.isPrivate && win.session ? win.session.fetch.bind(win.session) : net.fetch;
        const res = await pobierz(engine.suggest.replace('%s', encodeURIComponent(q)), { signal: controller.signal, credentials: 'omit' });
        clearTimeout(timer);
        const text = await res.text();
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed[1]) ? parsed[1] : [];
        for (const s of list.slice(0, 6)) {
          if (typeof s !== 'string') continue;
          push({ kind: 'search', title: s, value: urls.searchUrl(s), subtitle: engine.name });
        }
      } catch (_) { /* offline or blocked: history alone is fine */ }
    }
  }

  push({ kind: 'search', title: q, value: urls.searchUrl(q), subtitle: `Szukaj w ${urls.engine().name}` });
  return results.slice(0, 10);
}

async function clearBrowsingData(win, options) {
  const opts = options || {};
  const targets = new Set();
  for (const w of W.windows) targets.add(w.session);
  targets.add(session.defaultSession);
  for (const ses of targets) {
    if (opts.cache) await ses.clearCache().catch(() => {});
    if (opts.cookies) await ses.clearStorageData({ storages: ['cookies'] }).catch(() => {});
    if (opts.storage) await ses.clearStorageData({ storages: ['localstorage', 'indexdb', 'websql', 'cachestorage', 'serviceworkers', 'shadercache'] }).catch(() => {});
  }
  if (opts.history) { data.clearHistory(0); diagnostics.wyczysc(); W.broadcastAll('history:changed'); }
  if (opts.downloads) { downloads.clearFinished(); W.broadcastAll('downloads:changed'); }
  return true;
}

const handlers = {
  /* ------------------------------------------------------------- window */
  'window.minimize': (win) => win.win.minimize(),
  'window.maximize': (win) => (win.win.isMaximized() ? win.win.unmaximize() : win.win.maximize()),
  'window.close': (win) => win.win.close(),
  'window.new': () => W.createWindow({}),
  'window.newPrivate': () => W.createWindow({ isPrivate: true }),
  'window.fullscreen': (win) => win.toggleFullScreen(),

  /* ---------------------------------------------------------------- tabs */
  'tab.new': (win, p = {}) => { win.newTab({ url: p.url || W.NEW_TAB, background: !!p.background }); },
  'tab.close': (win, p) => win.closeTab(p.id),
  'tab.select': (win, p) => win.selectTab(p.id),
  'tab.move': (win, p) => win.moveTab(p.id, p.index),
  'tab.reload': (win, p = {}) => win.reload(!!p.hard, p.id || null),
  'tab.stop': (win) => win.stop(),
  'tab.duplicate': (win, p) => { const t = win.tabById(p.id); if (t) win.newTab({ url: t.url }); },
  'tab.pin': (win, p) => win.ustawPrzypiecie(Number(p && p.id), !!(p && p.przypnij)),
  // Srodkowy przycisk myszy na linku (patrz auxclick w preload/web.js) -
  // nowa karta w tle, bez przelaczania sie na nia, tak jak w kazdej innej
  // przegladarce.
  'link.middleClick': (win, p) => {
    const url = String((p && p.url) || '');
    if (/^https?:\/\//i.test(url)) win.newTab({ url, background: true });
  },
  // t.wc moze byc null, gdy karta spi w tle (patrz Tab.sleep w window.js) -
  // sam przelacznik i tak sie zapamietuje, a Tab.wake() dopilnuje wyciszenia
  // na nowo zbudowanym widoku, gdy karta sie obudzi.
  'tab.mute': (win, p) => { const t = win.tabById(p.id) || win.activeTab(); if (t) { t.muted = !t.muted; if (t.wc) t.wc.setAudioMuted(t.muted); win.scheduleSync(); } },
  // Reczne usypianie z menu karty (patrz tabMenu w shell.js) - dziala tylko
  // na karcie w tle, usypianie aktywnej, wyswietlanej wlasnie karty nie ma
  // sensu (i tak trzeba by ja czyms zaslonic).
  'tab.sleep': (win, p) => {
    const t = win.tabById(p.id);
    if (t && t.id !== win.activeTabId) { t.sleep(); win.scheduleSync(); }
  },
  // Wlacza/wylacza dla hosta biezacej karty wyjatek od automatycznego
  // usypiania (patrz data.isSleepExempt / usypianieCheck w window.js).
  'tab.toggleSleepExempt': (win, p) => {
    const t = win.tabById(p.id);
    if (!t) return;
    const host = urls.hostOf(t.url);
    if (!host) return;
    data.setSleepExempt(host, !data.isSleepExempt(host), win.isPrivate);
    win.scheduleSync();
  },
  'tab.reopen': (win) => win.reopenClosedTab(),
  'tab.closeOthers': (win, p) => {
    if (!win.tabById(p.id)) return;   // tak samo jak nizej: nie zamykamy wszystkiego przez pomylke
    // Przypiete zostaja, jak w Firefoksie i Chrome.
    for (const t of [...win.tabs]) if (t.id !== p.id && !t.pinned) win.closeTab(t.id);
  },
  'tab.closeRight': (win, p) => {
    const idx = win.tabs.findIndex((t) => t.id === p.id);
    // Karta mogla juz zniknac (np. zamknieta chwile wczesniej) - przy -1
    // slice(0) zamykal wszystkie karty w oknie.
    if (idx < 0) return;
    for (const t of win.tabs.slice(idx + 1)) if (!t.pinned) win.closeTab(t.id);
  },

  /* ---------------------------------------------------------- navigation */
  'nav.back': (win) => win.goBack(),
  'nav.forward': (win) => win.goForward(),
  'nav.home': (win) => win.goHome(),
  'nav.go': (win, p) => win.navigate(p.input, p.tabId || null),
  // Wyszukiwarka na srodku nowej karty - w odroznieniu od gornego paska
  // adresu, tutaj kazdy wpisany tekst ma trafic do wyszukiwarki, nawet
  // jesli wyglada jak adres strony (patrz forceSearch w navigate()).
  'nav.search': (win, p) => win.navigate(p.input, p.tabId || null, true),

  /* Przycisk "Otworz mimo to" na stronie bledu certyfikatu. Adres bierzemy z
     tego, co proces glowny zapamietal dla karty, nigdy z parametru strony, a
     o tym, czy wyjatek jest mozliwy, decyduje certyfikaty.js (tylko
     certyfikat, ktory wlasnie zostal odrzucony dla tego adresu). */
  'cert.zaufaj': (win, p, sender) => {
    const tab = sender && win.tabs.find((t) => t.wc === sender);
    if (!tab || !tab.wc || !tab.errorUrl) return;
    const cel = tab.errorUrl;
    // "Zapamietaj" zapisuje wyjatek na stale; okno prywatne niczego nie zapisuje.
    const naStale = !!(p && p.zapamietaj === true) && !win.isPrivate;
    if (!certyfikaty.zaufaj(cel, naStale)) return;
    tab.errorUrl = null;
    tab.wc.loadURL(cel).catch(() => {});
  },
  /* Przycisk "przejdz mimo to" na nazuna://warning. Uzytkownik swiadomie
     omija ostrzezenie, wiec ladujemy prawdziwy adres wprost, bez ponownego
     pytania security.sprawdz() (patrz komentarz w window.js/Tab.otworz). */
  'security.proceed': (win, p, sender) => {
    // Karta, na ktorej kliknieto przycisk - nie zawsze ta aktywna.
    const tab = (sender && win.tabs.find((t) => t.wc === sender)) || win.activeTab();
    if (!tab || !tab.wc) return;
    /* Cel bierzemy z tego, co zapamietal proces glowny przy pokazaniu
       ostrzezenia, a nie z ?url= strony - inaczej 'javascript:...' w tym
       parametrze wykonywal sie w nazuna://warning z pelnym mostem do
       przegladarki. Adres ze strony tylko awaryjnie (np. karta przywrocona
       z sesji) i tylko http/https. Typ tez liczymy sami. */
    const cel = tab.warnUrl || String(p.url || '');
    if (!/^https?:\/\//i.test(cel)) return;
    const zagrozenie = security.sprawdz(cel);
    if (zagrozenie) security.zapamietajWyjatek(zagrozenie.typ, cel, win.isPrivate); // http - zapamietuje, zlosliwe domeny - nic nie robi
    tab.errorUrl = null;
    tab.warnUrl = null;
    tab.wc.loadURL(cel).catch(() => {});
  },

  /* ---------------------------------------------------------------- find */
  'find.open': (win) => win.openFind(),
  'find.close': (win) => win.closeFind(),
  'find.query': (win, p) => win.find(p.text, { forward: true, newSession: true, matchCase: p.matchCase }),
  'find.next': (win, p) => win.find(p.text, { forward: true, newSession: false, matchCase: p.matchCase }),
  'find.prev': (win, p) => win.find(p.text, { forward: false, newSession: false, matchCase: p.matchCase }),

  /* ---------------------------------------------------------------- zoom */
  'zoom.set': (win, p) => win.setZoom(p.factor),
  'zoom.step': (win, p) => win.stepZoom(p.direction),
  'zoom.reset': (win) => win.setZoom(1),

  /* ------------------------------------------------------------- overlay */
  'menu.open': (win, p) => win.openPopover(p.name, p.payload || {}),
  'menu.close': (win) => { win.closePopover(); win.closeExtensionPopup(); },
  'ui.expand': (win) => win.setExpanded(true),
  'ui.collapse': (win) => { if (!win.popover) win.setExpanded(false); },
  'ui.popover': (win, p) => {
    if (p.name !== 'protokol') win.anulujProtokol();
    // Inny panel zastapil wybor konta klucza: logowanie nie moze czekac bez konca.
    if (p.name !== 'wybor-konta') win.anulujWyborKonta();
    win.popover = p.name || null;
    win.setExpanded(!!p.name);
  },
  // Esc w panelu otwartym z klawiatury: fokus wraca na przycisk paska, nie na strone.
  'ui.fokusPaska': (win) => { try { win.shell.focus(); } catch (_) {} },
  'menu.action': (win, p) => menuAction(win, p.id, p.value),
  'context.action': (win, p) => W.runContextAction(win, p.id),
  'permission.answer': (win, p) => win.resolvePermission(p.key, p.answer, p.remember),
  'klucz.wybor': (win, p) => win.odpowiedzWyborKonta(p.key, p.id),
  'protokol.odpowiedz': (win, p) => win.odpowiedzProtokol(String(p.key), p.otworz === true, p.zapamietaj === true),

  /* ----------------------------------------------------------- bookmarks */
  'bookmarks.toggle': (win) => win.toggleBookmark(),
  'bookmarks.list': () => data.bookmarkList(),
  'bookmarks.add': (win, p) => { const r = data.addBookmark(p); W.broadcastAll('bookmarks:changed'); return r; },
  'bookmarks.addFolder': (win, p) => { const r = data.addFolder(p.title, p.parent); W.broadcastAll('bookmarks:changed'); return r; },
  /* Przenoszenie zakladek z innych przegladarek (importzakladek.js) - kreator i Ustawienia. */
  'import.wykryj': () => importZakladek.wykryj(),
  'import.zakladki': (win, p) => { const r = importZakladek.importuj(String(p.id || '')); if (r.ok) W.broadcastAll('bookmarks:changed'); return r; },
  /* Zakladki do pliku i z pliku (HTML zgodny z innymi przegladarkami).
     Plik wybiera uzytkownik w oknie systemowym; strona nie podaje sciezki. */
  'zakladki.eksport': async (win) => {
    const { tekst, liczba } = importZakladek.eksportHtml();
    if (!liczba) return { ok: false, powod: 'Nie ma jeszcze żadnych zakładek do zapisania' };
    const d = new Date();
    const nazwa = `zakladki-nazuna-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.html`;
    const res = await dialog.showSaveDialog(win.win, { title: 'Zapisz zakładki do pliku', defaultPath: path.join(downloads.defaultDir(), nazwa), filters: [{ name: 'Plik z zakładkami', extensions: ['html'] }] });
    if (res.canceled || !res.filePath) return { ok: false, anulowano: true };
    try { require('fs').writeFileSync(res.filePath, tekst, 'utf8'); } catch (_) { return { ok: false, powod: 'Nie udało się zapisać pliku' }; }
    return { ok: true, liczba, plik: path.basename(res.filePath) };
  },
  'zakladki.import': async (win) => {
    if (win.isPrivate) return { ok: false, powod: 'Okno prywatne niczego nie zapisuje' };
    const res = await dialog.showOpenDialog(win.win, { title: 'Wybierz plik z zakładkami', properties: ['openFile'], filters: [{ name: 'Plik z zakładkami', extensions: ['html', 'htm'] }] });
    if (res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, anulowano: true };
    const r = importZakladek.importujZPliku(res.filePaths[0]);
    if (r.ok) W.broadcastAll('bookmarks:changed');
    return r;
  },
  'bookmarks.addSeparator': (win, p) => { const r = data.addSeparator(p.parent); W.broadcastAll('bookmarks:changed'); return r; },
  'bookmarks.update': (win, p) => { const r = data.updateBookmark(p.id, p.patch); W.broadcastAll('bookmarks:changed'); return r; },
  'bookmarks.remove': (win, p) => { data.removeBookmark(p.id); W.broadcastAll('bookmarks:changed'); },
  'bookmarks.move': (win, p) => { data.moveBookmark(p.id, p.parent, p.beforeId); W.broadcastAll('bookmarks:changed'); },
  'bookmarks.openAll': (win, p) => {
    for (const b of data.bookmarkList().filter((x) => x.type === 'link' && x.parent === p.parent)) win.newTab({ url: b.url, background: true });
  },

  /* ------------------------------------------------------------- history */
  'history.search': (win, p = {}) => data.searchHistory(p.query, p.limit || 300),
  'history.remove': (win, p) => { data.removeHistory(p.urls || []); return data.searchHistory('', 300); },
  'history.clear': (win, p = {}) => { data.clearHistory(p.since || 0); return []; },

  /* ---------------------------------------------------- kafelki nowej karty */
  'newtab.skroty': () => data.skrotyStan(),
  'newtab.blokadyDzis': () => ({ ile: data.blokadyDzis(), wlaczony: data.settings.get('adblockEnabled', true) !== false }),
  'newtab.skroty.dodaj': (win, p) => {
    const raw = String((p && p.url) || '').trim();
    if (!raw) return { error: 'Podaj adres strony.' };
    const wyglądaJakUrl = urls.looksLikeUrl(raw) || /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
    if (!wyglądaJakUrl) return { error: 'To nie wygląda na adres strony.' };
    let origin, host;
    try {
      const u = new URL(urls.resolve(raw));
      if (!/^https?:$/.test(u.protocol)) return { error: 'To nie wygląda na adres strony.' };
      origin = u.origin;
      host = u.hostname.replace(/^www\./, '');
    } catch (_) { return { error: 'To nie wygląda na adres strony.' }; }
    const stan = data.dodajSkrot({ origin, host, label: (p && p.label) || '' });
    W.broadcastAll('skroty:zmiana');
    return stan;
  },
  'newtab.skroty.usun': (win, p) => {
    const stan = data.usunSkrot({ origin: (p && p.origin) || '', host: (p && p.host) || '' });
    W.broadcastAll('skroty:zmiana');
    return stan;
  },

  /* ----------------------------------------------------------- downloads */
  'downloads.list': (win) => downloads.list(win.isPrivate),
  'downloads.control': (win, p) => downloads.control(p.id, p.action, win.isPrivate),
  'downloads.clear': (win) => downloads.clearFinished(win.isPrivate),
  'downloads.panel': (win) => win.toggleDownloadsPanel(),
  'downloads.chooseDir': async (win) => {
    const dir = await downloads.chooseDir(win.win);
    // Otwarte Ustawienia pokazuja ten folder, wiec musza sie odswiezyc.
    if (dir) W.broadcastAll('settings:changed');
    return dir;
  },
  'downloads.dir': () => downloads.defaultDir(),

  /* ---------------------------------------------------------- extensions */
  'extensions.list': () => extensions.list(),
  'extensions.catalog': () => catalog,
  'extensions.install': async (win, p) => {
    /* Przed instalacja pokazujemy, o co rozszerzenie prosi (dostep do stron,
       historii, pobran...) - wczesniej instalowalo sie bez slowa. */
    const record = await extensions.install(p.input, {
      potwierdz: async (info) => {
        const { response } = await dialog.showMessageBox(win.win, {
          type: 'question', buttons: ['Zainstaluj', 'Anuluj'], defaultId: 1, cancelId: 1, noLink: true,
          title: 'Instalacja rozszerzenia',
          message: `Zainstalować "${info.nazwa}"${info.wersja ? ' ' + info.wersja : ''}?`,
          detail: info.linie && info.linie.length ? 'To rozszerzenie:\n• ' + info.linie.join('\n• ') : 'To rozszerzenie nie prosi o dostęp do stron ani danych.'
        });
        return response === 0;
      }
    });
    await reloadExtensions();
    W.broadcastAll('extensions:changed');
    return extensions.describe(record);
  },
  'extensions.installFolder': async (win) => {
    const res = await dialog.showOpenDialog(win.win, { title: 'Wybierz folder rozszerzenia', properties: ['openDirectory'] });
    if (res.canceled || !res.filePaths.length) return null;
    const record = await extensions.installFromFolder(res.filePaths[0]);
    await reloadExtensions();
    W.broadcastAll('extensions:changed');
    return extensions.describe(record);
  },
  'extensions.remove': async (win, p) => {
    const rec = extensions.records().find((e) => e.id === p.id);
    if (!rec) return extensions.list();
    const nazwa = extensions.describe(rec).name || 'to rozszerzenie';
    const { response } = await dialog.showMessageBox(win.win, {
      type: 'question', buttons: ['Usuń', 'Anuluj'], defaultId: 1, cancelId: 1, noLink: true,
      title: 'Usuwanie rozszerzenia',
      message: `Usunąć "${nazwa}"?`,
      detail: rec.unpacked ? 'Rozszerzenie zostanie odłączone. Pliki w jego folderze zostaną na dysku.' : ''
    });
    if (response !== 0) return extensions.list();
    extensions.remove(p.id);
    await reloadExtensions();
    W.broadcastAll('extensions:changed');
    return extensions.list();
  },
  'extensions.toggle': async (win, p) => {
    extensions.setEnabled(p.id, p.enabled);
    await reloadExtensions();
    W.broadcastAll('extensions:changed');
    return extensions.list();
  },
  'extensions.popup': (win, p) => win.openExtensionPopup(p.id, p.rect),
  'extensions.options': (win, p) => {
    const info = extensions.list().find((e) => e.id === p.id);
    if (info && info.optionsPage) win.newTab({ url: `chrome-extension://${info.runtimeId || p.id}/${info.optionsPage.replace(/^\/+/, '')}` });
  },
  'extensions.store': (win, p) => win.newTab({ url: p && p.id ? `https://chromewebstore.google.com/detail/${p.id}` : 'https://chromewebstore.google.com/' }),

  /* ------------------------------------------------------------ settings */
  /* Karty */
  'tab.doNowegoOkna': (win, p) => { W.wyrwijKarte(win, Number(p.id), ...srodekOkna(win)); },
  'tab.dragStart': (win, p) => {
    W.zacznijPrzeciaganie(p.id);
    /* Warstwa interfejsu rozciaga sie na cale okno, zeby trzymana karta mogla
       za kursorem wyjsc poza pasek. Warstwa jest przezroczysta i nie lapie
       klikniec, wiec strona pod spodem zachowuje sie normalnie.

       Znacznik przeciagania jest konieczny: interfejs ma wlasne zabezpieczenie,
       ktore zwija rozwinieta warstwe, gdy nie ma w niej zadnego okienka.
       Bez tego znacznika zwijal ja natychmiast i trzymana karta znikala. */
    for (const w of W.windows) { w.przeciaganieKarty = true; w.setExpanded(true); w.scheduleSync(); }
  },

  /* Przeciaganie karty prowadzimy sami, po wspolrzednych ekranu. Systemowe
     przenoszenie nie donosilo zdarzen miedzy dwoma oknami tej samej
     przegladarki: karta zamiast wladowac sie do drugiego okna wyrywala sie
     w trzecie. Tutaj proces glowny wie, gdzie stoja wszystkie okna, wiec sam
     rozstrzyga, nad ktorym jestes. */
  'tab.dragRuch': (win, p) => {
    const { x, y } = gdzieKursor(p);
    const cel = (Number.isFinite(x) && Number.isFinite(y)) ? W.oknoPodPunktem(x, y) : null;
    const nadPaskiem = cel && W.wPasku(cel, y);
    const karta = win ? win.tabById(Number(p.id)) : null;
    const tytul = karta ? (karta.title || 'Nowa karta') : 'Karta';
    for (const w of W.windows) {
      const moje = nadPaskiem && w === cel;
      // Wspolrzedne juz wewnatrz danego okna (W.punktWOknie), nie ekranowe.
      const wOknie = W.punktWOknie(w, x, y);
      w.send('pasek:podswietl', { on: !!moje, x: wOknie.x });
      // Trzymana karta rysuje sie w tym oknie, nad ktorym akurat jestes.
      w.send('pasek:duch', w === cel ? { on: true, x: wOknie.x, y: wOknie.y, tytul } : { on: false });
    }
  },

  'tab.dragKoniecP': (win, p) => {
    const { x, y } = gdzieKursor(p);
    for (const w of W.windows) {
      w.send('pasek:podswietl', { on: false });
      w.send('pasek:duch', { on: false });
      w.przeciaganieKarty = false;
      w.setExpanded(false);
      w.scheduleSync();
    }
    if (!W.odbierzPrzeciaganie(p.id)) return;
    /* Karta puszczona na pasku zakladek wlasnego okna (pasek sam to
       rozpoznaje, bo zna swoje polozenie) - zostaje na miejscu, a jej strona
       trafia na pasek zakladek, tak jak w Firefoksie. Tylko na pasek, nie do
       menu pod przyciskiem zakladek. */
    if (p.naZakladki && win) {
      const tab = win.tabById(Number(p.id));
      const url = tab ? tab.displayUrl : '';
      if (url && !/^nazuna:/i.test(url)) {
        const z = data.addBookmark({ title: tab.title || url, url, parent: 'bar' });
        if (z) data.moveBookmark(z.id, 'bar', p.naZakladki.beforeId || null);
        W.broadcastAll('bookmarks:changed');
      }
      return;
    }
    const cel = (Number.isFinite(x) && Number.isFinite(y)) ? W.oknoPodPunktem(x, y) : null;
    if (cel && W.wPasku(cel, y)) {
      // Pasek docelowego okna sam policzy miejsce wstawienia, bo tylko on wie,
      // gdzie dokladnie leza jego karty.
      cel.send('pasek:upusc', { id: Number(p.id), x: W.punktWOknie(cel, x, y).x });
      return;
    }
    // Poza jakimkolwiek paskiem: osobne okno w tym miejscu.
    if (win) W.wyrwijKarte(win, Number(p.id), x, y);
  },
  /* Karta puszczona na pasku innego okna. Znacznik potwierdza, ze przeciaganie
     wyszlo z wnetrza przegladarki, a nie ze strony internetowej podszywajacej
     sie pod karte. */
  'tab.przenies': (win, p) => {
    if (p.zeton !== W.ZETON) return;
    /* Wpis o przeciaganiu zabiera juz tab.dragKoniecP, ktory jako jedyny
       rozstrzyga, czy karta ma sie przeniesc czy wyrwac. Tutaj wystarczy
       znacznik potwierdzajacy, ze prosba wyszla z wnetrza przegladarki. */
    W.przeniesKarte(Number(p.id), win, Number.isFinite(Number(p.index)) ? Number(p.index) : null);
  },

  'settings.get': (win) => ({ prywatne: !!(win && win.isPrivate), values: data.settings.data, motyw: (win && win.isPrivate) ? 'mgla' : rozstrzygnijMotyw(data.settings.get('theme', 'dark'), data.settings.get('wyglad', 'mgla')), washiNoc: W.washiNoc(), engawaNoc: W.engawaNoc(), satoyamaNoc: W.satoyamaNoc(), ginsekaiNoc: W.ginsekaiNoc(), engines: SEARCH_ENGINES, downloadDir: downloads.defaultDir() }),
  'settings.set': (win, p) => {
    const patch = (p.patch && typeof p.patch === 'object') ? p.patch : {};
    data.settings.assign(patch);
    data.settings.flush();
    zastosujZmianyUstawien(Object.keys(patch));
    return data.settings.data;
  },
  /* Przywrocenie domyslnych dotad tylko podmienialo plik - bloker, motyw,
     DNS, WebRTC i reszta dalej dzialaly po staremu az do restartu, a
     otwarte karty ustawien nie wiedzialy o zmianie. Teraz idzie ta sama
     droga co zwykla zmiana ustawienia. Okno, jego rozmiar i zapamietana
     sesja to nie preferencje, wiec zostaja. Tak samo znaczniki stanu: kreator
     juz pokazany (inaczej wyskakiwal znow), dzisiejszy licznik blokad i
     wykonana migracja kluczy dostepu (inaczej wlaczala je ponownie). */
  'settings.reset': () => {
    // Licznik z ostatniej minuty jest jeszcze tylko w pamieci - najpierw do ustawien.
    try { data.zapiszLicznikBlokad(); } catch (_) {}
    const zostaw = {};
    for (const klucz of ['windowBounds', 'windowMaximized', 'oknaWgEkranow', 'restoreSession', 'restoreSessionOkna', 'restoreSessionAktywne', 'restoreSessionPrzypiete',
      'kreatorWersja', 'licznikBlokad', 'migracjaPasskeys']) {
      if (data.settings.data[klucz] !== undefined) zostaw[klucz] = data.settings.data[klucz];
    }
    data.settings.data = Object.assign(JSON.parse(JSON.stringify(data.DEFAULT_SETTINGS)), zostaw);
    data.settings.flush();
    zastosujZmianyUstawien(Object.keys(data.DEFAULT_SETTINGS));
    return data.settings.data;
  },
  'settings.clearData': (win, p) => clearBrowsingData(win, p),
  /* Zapamietane zgody stron (kamera, powiadomienia, otwieranie programow...).
     Okno prywatne nie widzi listy i niczego w niej nie zmienia. */
  'zgody.lista': (win) => (win && win.isPrivate ? [] : data.listaUprawnien()),
  'zgody.usun': (win, p) => {
    if (!win || win.isPrivate || !p) return data.listaUprawnien();
    const klucz = String(p.klucz || ''), rodzaj = String(p.rodzaj || '');
    const usunieto = data.usunUprawnienie(klucz, rodzaj);
    if (usunieto && rodzaj === 'storage-access') {
      for (const w of W.windows) if (!w.isPrivate) sessions.usunWyjatek(w.session, klucz);
    }
    if (usunieto && rodzaj === 'certyfikat') certyfikaty.zapomnij(klucz);
    return data.listaUprawnien();
  },
  'zgody.usunWszystkie': (win) => {
    if (!win || win.isPrivate) return [];
    data.usunWszystkieUprawnienia();
    certyfikaty.zapomnij();
    for (const w of W.windows) if (!w.isPrivate) sessions.usunWyjatek(w.session);
    return [];
  },

  /* Menedzer hasel (hasla.js). Lista i hasla sa dostepne wylacznie dla strony
     nazuna://hasla w zwyklym oknie; pasek, inne strony wewnetrzne i okno
     prywatne nie maja do nich dostepu. Ustawienia dostaja tylko stan sejfu. */
  'hasla.stan': (win, _p, sender) => (zStronyHasel(win, sender, true) ? hasla.stan() : { dostepny: false, powod: '', liczba: 0 }),
  'hasla.lista': (win, _p, sender) => (zStronyHasel(win, sender) ? hasla.lista() : []),
  'hasla.pokaz': (win, p, sender) => (zStronyHasel(win, sender) ? { haslo: hasla.haslo(String(p.id || '')) } : { haslo: null }),
  'hasla.kopiuj': (win, p, sender) => (zStronyHasel(win, sender) ? hasla.kopiuj(String(p.id || '')) : false),
  'hasla.dodaj': (win, p, sender) => (zStronyHasel(win, sender) ? hasla.dodaj({ adres: p.adres, login: p.login, haslo: p.haslo }) : { ok: false }),
  'hasla.zmien': (win, p, sender) => (zStronyHasel(win, sender) ? hasla.zmien(String(p.id || ''), { login: p.login, haslo: p.haslo }) : { ok: false }),
  'hasla.usun': (win, p, sender) => (zStronyHasel(win, sender) ? hasla.usun(String(p.id || '')) : false),
  'hasla.usunWszystkie': (win, _p, sender) => (zStronyHasel(win, sender) ? hasla.usunWszystkie() : false),
  /* Hasla do pliku i z pliku. Plik wskazuje uzytkownik w oknie systemowym.
     format 'nazuna' = plik zaszyfrowany haslem z p.haslo, 'csv' = bez szyfrowania. */
  'hasla.eksport': async (win, p, sender) => {
    if (!zStronyHasel(win, sender)) return { ok: false };
    const csv = p.format === 'csv';
    const wynik = csv ? hasla.eksportCsv() : hasla.eksportZaszyfrowany(p.haslo);
    if (!wynik.ok) return { ok: false, powod: wynik.powod };
    const d = new Date();
    const dzien = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const res = await dialog.showSaveDialog(win.win, csv
      ? { title: 'Zapisz hasła do pliku CSV', defaultPath: path.join(downloads.defaultDir(), `hasla-nazuna-${dzien}.csv`), filters: [{ name: 'CSV', extensions: ['csv'] }] }
      : { title: 'Zapisz hasła do zaszyfrowanego pliku', defaultPath: path.join(downloads.defaultDir(), `hasla-nazuna-${dzien}.nazuna-hasla`), filters: [{ name: 'Zaszyfrowane hasła Nazuny', extensions: ['nazuna-hasla'] }] });
    if (res.canceled || !res.filePath) return { ok: false, anulowano: true };
    try { require('fs').writeFileSync(res.filePath, wynik.tekst, { encoding: 'utf8', mode: 0o600 }); } catch (_) { return { ok: false, powod: 'Nie udało się zapisać pliku.' }; }
    return { ok: true, liczba: wynik.liczba, plik: path.basename(res.filePath) };
  },
  /* Wczytanie w dwoch krokach: wybor pliku, a dla pliku zaszyfrowanego osobno
     haslo. Tresc pliku czeka w pamieci procesu glownego pod jednorazowym
     kluczem; strona ustawien nie podaje sciezki ani tresci. */
  'hasla.import': async (win, p, sender) => {
    if (!zStronyHasel(win, sender)) return { ok: false };
    let tekst;
    const klucz = p && typeof p.klucz === 'string' ? p.klucz : '';
    if (klucz) {
      const czeka = importHaselCzeka.get(klucz);
      if (!czeka || czeka.win !== win) return { ok: false, powod: 'Wybierz plik jeszcze raz.' };
      tekst = czeka.tekst;
    } else {
      const res = await dialog.showOpenDialog(win.win, { title: 'Wybierz plik z hasłami', properties: ['openFile'], filters: [{ name: 'Pliki z hasłami', extensions: ['nazuna-hasla', 'csv'] }] });
      if (res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, anulowano: true };
      try {
        const fs = require('fs');
        if (fs.statSync(res.filePaths[0]).size > 16 * 1024 * 1024) return { ok: false, powod: 'Plik jest za duży.' };
        tekst = fs.readFileSync(res.filePaths[0], 'utf8');
      } catch (_) { return { ok: false, powod: 'Nie udało się odczytać pliku.' }; }
    }
    const wynik = hasla.importuj(tekst, p && p.haslo);
    if (wynik.potrzebneHaslo) {
      const nowy = klucz || `imp|${Date.now()}|${Math.random().toString(36).slice(2)}`;
      importHaselCzeka.clear();
      importHaselCzeka.set(nowy, { win, tekst });
      return { ok: false, potrzebneHaslo: true, klucz: nowy, powod: wynik.powod || '' };
    }
    importHaselCzeka.clear();
    return wynik;
  },

  /* Menedzer hasel na stronach (haslaStrony.js). Te cztery wiadomosci wysyla
     skrypt wstepny z dowolnej strony i ramki, dlatego adres strony bierzemy z
     ramki-nadawcy, a nie z tresci. Odpowiedzi przychodza z paska i z warstwy
     powiadomien. */
  'hasla.zgloszenie': (win, p, sender, ramka) => { haslaStrony.zgloszenie(win, p, sender, ramka); },
  'hasla.pole': (win, p, sender, ramka) => { haslaStrony.pole(win, p, sender, ramka); },
  'hasla.poleZamknij': (win) => { haslaStrony.poleZamknij(win); },
  'hasla.sam': (win, p, sender, ramka) => haslaStrony.sam(win, p, sender, ramka),
  'hasla.wybor': (win, p, sender) => { if (sender === win.shell) haslaStrony.wybor(win, p); },
  'hasla.odpowiedz': (win, p, sender) => ((win.toastView && win.toastView.webContents === sender) ? haslaStrony.odpowiedz(win, p) : { ok: false }),

  /* ----------------------------------------------------------------- app */
  'app.state': (win) => win.state(),
  'app.suggest': (win, p) => suggest(p.query, win),
  'app.openExternal': (win, p) => { if (urls.bezpieczneZewnetrzne(p.url)) shell.openExternal(p.url); },
  'app.copy': (win, p) => clipboard.writeText(p.text || ''),
  'app.devtools': (win) => { const t = win.activeTab(); if (t) t.wc.toggleDevTools(); },
  'app.print': (win) => { const t = win.activeTab(); if (t) t.wc.print({}, () => {}); },
  'app.info': () => ({
    name: APP_NAME,
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8,
    userData: app.getPath('userData'),
    adblockReady: adblock.ready,
    adblock: adblock.status(),
    widevine: widevine.info(),
    portable: !!process.env.PORTABLE_EXECUTABLE_DIR,
    startMs: W.startMs()
  }),
  'app.openUserData': () => shell.openPath(app.getPath('userData')),
  'app.adblockStatus': () => adblock.status(),
  'app.adblockUpdate': async () => {
    const result = await adblock.refresh(true);
    return { ...result, status: adblock.status() };
  },
  'app.securityStatus': () => security.status(),
  'app.securityUpdate': async () => {
    const result = await security.refresh(true);
    return { ...result, status: security.status() };
  },
  /* Tryb czytania. Przelacza tylko pasek i sama strona trybu czytania (przycisk
     "Zwykla strona"); artykul dostaje wylacznie glowna ramka nazuna://reader
     tej karty, z ktorej zostal wyluskany. */
  'czytnik.przelacz': (win, _p, sender) => {
    if (sender === win.shell || (win.activeTab() && win.activeTab().wc === sender)) win.przelaczCzytnik();
  },
  'czytnik.artykul': (win, _p, sender, ramka) => {
    const tab = sender && win.tabs.find((t) => t.wc === sender);
    if (!tab || !tab.czytnik || !ramka || ramka.parent) return null;
    return /^nazuna:\/\/reader(\/|\?|#|$)/i.test(String(ramka.url || '')) ? tab.czytnik : null;
  },
  /* Obraz w obrazie. 'pip.wideo' przychodzi z dowolnej strony i ramki
     (preload/web.js): jest na niej film do wyjecia albo juz go nie ma. Zapala
     albo gasi przycisk w pasku; okienko otwiera juz tylko pasek i menu filmu. */
  'pip.wideo': (win, p, sender, ramka) => {
    const tab = sender && win.tabs.find((t) => t.wc === sender);
    if (tab) tab.zglosWideo(!!(p && p.jest), ramka);
  },
  'pip.przelacz': (win, _p, sender) => { if (sender === win.shell) win.przelaczPip(); },
  /* Blokada autoodtwarzania. 'autoplay.blok' przychodzi z dowolnej strony
     (preload/web.js), nie niesie zadnych danych i tylko zapala znacznik na
     karcie nadawcy, po ktorym pasek pokazuje przycisk. Wyjatek ustawia juz
     wylacznie pasek. */
  'autoplay.blok': (win, _p, sender) => {
    const tab = sender && win.tabs.find((t) => t.wc === sender);
    if (!tab || tab.autoplayBlok) return;
    tab.autoplayBlok = true;
    win.scheduleSync();
  },
  'autoplay.wyjatek': (win, p, sender) => { if (sender === win.shell) win.ustawAutoplay(!!(p && p.pozwol)); },
  'app.adblockSite': (win, p) => {
    win.closePopover();               // najpierw zwin okienko, dopiero potem przeladuj
    adblock.setSiteEnabled(p.host, p.enabled, win.isPrivate);
    win.reload();
    win.scheduleSync();
  },
  'app.tabSleepStatus': () => W.tabSleepStatus(),
  'app.defaultBrowserStatus': () => defaultBrowser.status(),
  'app.setDefaultBrowser': () => defaultBrowser.otworzUstawienia(),

  /* Uzywane przez nazuna://pdf i nazuna://textview (patrz podmienNaPodglad()
     w session.js) - te strony nie moga pobrac oryginalnego pliku same przez
     fetch(), bo jako wlasny protokol nazuna:// zawsze trafialyby na CORS.
     Pobieramy wiec za nie tutaj, w procesie glownym (ktorego CORS nie
     dotyczy), przez WLASCIWA sesje danego okna - zeby dzialalo tez dla
     plikow za logowaniem, ktorych ciasteczka trzyma ta sama sesja.

     Adres "nazuna-local:<token>" to osobna sciezka dla lokalnego pliku PDF
     otwartego z Eksploratora (patrz argToStartUrl w index.js i
     localFiles.js) - token wskazuje na sciezke zarejestrowana wylacznie
     przez main process, wiec zadna strona nie moze tedy wymusic odczytu
     dowolnego pliku z dysku, podajac wprost "src=file:///...". */
  'viewer.fetch': async (win, p) => {
    const url = String((p && p.url) || '');
    if (url.startsWith('nazuna-local:')) {
      const sciezka = localFiles.pobierzSciezke(url.slice('nazuna-local:'.length));
      if (!sciezka) return { ok: false, error: 'Nieprawidłowy albo nieaktualny odnośnik do pliku' };
      try {
        const buf = await fs.promises.readFile(sciezka);
        return { ok: true, status: 200, contentType: 'application/pdf', bytes: new Uint8Array(buf) };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Zły adres' };
    // PDF juz pobrany przy otwieraniu (podgladPdf.js) - bez drugiego pobierania.
    const zPliku = podgladPdf.plikDla(url, win.session);
    if (zPliku) {
      try {
        const buf = await fs.promises.readFile(zPliku.sciezka);
        return { ok: true, status: 200, contentType: 'application/pdf', bytes: new Uint8Array(buf) };
      } catch (_) {}
    }
    try {
      const resp = await win.session.fetch(url);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      return {
        ok: resp.ok,
        status: resp.status,
        contentType: resp.headers.get('content-type') || '',
        bytes
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  },
  /* "Pobierz" w nazuna://pdf i nazuna://textview - zwykle wc.downloadURL(),
     dokladnie to samo, co "Zapisz link jako" z menu prawego przycisku (patrz
     'save-link' w window.js), tylko wywolane z poziomu samego podgladu.
     Lokalny plik (patrz wyzej) juz lezy na dysku - zamiast go "pobierac"
     jeszcze raz, po prostu pokazujemy go w Eksploratorze. */
  'viewer.download': (win, p, sender) => {
    const url = String((p && p.url) || '');
    if (url.startsWith('nazuna-local:')) {
      const sciezka = localFiles.pobierzSciezke(url.slice('nazuna-local:'.length));
      if (sciezka) shell.showItemInFolder(sciezka);
      return;
    }
    // PDF juz na dysku (podgladPdf.js): kopiujemy go przez okno "Zapisz jako" -
    // link jednorazowy nie dalby sie pobrac drugi raz.
    const zPliku = /^https?:\/\//i.test(url) ? podgladPdf.plikDla(url, win.session) : null;
    if (zPliku) {
      const nazwa = String(zPliku.nazwa || 'dokument.pdf').replace(/[\\/:*?"<>|]/g, '_');
      dialog.showSaveDialog(win.win, { title: 'Zapisz jako', defaultPath: path.join(downloads.defaultDir(), nazwa), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
        .then((w) => { if (!w.canceled && w.filePath) return fs.promises.copyFile(zPliku.sciezka, w.filePath); })
        .catch(() => {});
      return;
    }
    // Tak jak viewer.fetch: tylko adresy z sieci (bez file:// i innych schematow).
    if (/^https?:\/\//i.test(url) && sender && !sender.isDestroyed()) sender.downloadURL(url);
  },
  /* Warstwa powiadomien w rogu okna (src/ui/toast.js, pokazToast w window.js). */
  'toast.gotowy': (win) => win.toastGotowy(),
  'toast.rozmiar': (win, p) => win.ustawRozmiarToastu(p.w, p.h),
  'toast.otworz': (win, p) => { const url = String((p && p.url) || ''); if (/^https?:\/\//i.test(url)) win.newTab({ url }); },
  'toast.rozszerzenie': (win, p) => win.send('toast:rozszerzenie', { ok: !!p.ok, nazwa: String(p.nazwa || ''), blad: String(p.blad || '') }),
  'app.updateAvailable': () => updater.dostepny(),
  'app.updateStatus': () => updater.stan(),
  'app.updateCheck': async () => updater.sprawdz('reczne'),
  'app.updateDownload': () => updater.pobierz(),
  'app.updateInstall': () => updater.zainstaluj(),
  'app.quit': () => app.quit()
};

function ciemneStrony() {
  try { return !!nativeTheme.shouldUseDarkColors; } catch (_) { return null; }
}

/* Wszystko, co trzeba zrobic od razu po zmianie ustawien (bez restartu). */
function zastosujZmianyUstawien(klucze) {
  const zmienione = new Set(klucze);
  // Widoczny tryb stron przed zmiana - przeladowujemy karty tylko, gdy naprawde
  // sie zmienil (nie przy "Przywroc domyslne" ani np. "Jak w Windows" -> "Ciemne"
  // przy ciemnym Windows, bo wtedy film w innym oknie zaczynal sie od nowa).
  const ciemneStronyPrzed = ciemneStrony();
  const sessionList = [...new Set([...W.windows].map((w) => w.session))];
  if (zmienione.has('adblockEnabled')) adblock.setGlobal(data.settings.get('adblockEnabled', true), sessionList);
  if (zmienione.has('adblockMode')) adblock.setMode(data.settings.get('adblockMode', 'safe'), sessionList);
  if (zmienione.has('extensionsEnabled')) reloadExtensions();
  if (zmienione.has('theme') || zmienione.has('wyglad') || zmienione.has('motywStron') || zmienione.has('washiTryb') || zmienione.has('engawaTryb') || zmienione.has('satoyamaTryb') || zmienione.has('ginsekaiTryb')) W.repaintTheme();
  if (zmienione.has('motywStron')) {
    const ciemneStronyPo = ciemneStrony();
    // null = nie udalo sie odczytac - wtedy jak dawniej przeladowujemy.
    if (ciemneStronyPrzed === null || ciemneStronyPo === null || ciemneStronyPrzed !== ciemneStronyPo) W.przeladujPoZmianieMotywuStron();
  }
  if (zmienione.has('doNotTrack') || zmienione.has('slojkiCiasteczek') || zmienione.has('webrtcLeakProtection')) sessions.refreshFlags();
  if (zmienione.has('webrtcLeakProtection')) sessions.applyWebRtcToAll();
  if (zmienione.has('secureDns')) privacy.applySecureDns();
  // Ustawienia czytane przy tworzeniu karty: karta "na zapas" musi powstac od nowa.
  if (['blokadaAutoodtwarzania', 'fingerprintProtection', 'passkeys', 'slojkiCiasteczek', 'spellcheckEnabled'].some((k) => zmienione.has(k))) W.odnowZapasoweKarty();
  for (const w of W.windows) { w.layout(); w.scheduleSync(); }
  W.broadcastAll('settings:changed');
}

function menuAction(win, id, value) {
  switch (id) {
    case 'new-tab': win.newTab({ url: W.NEW_TAB }); break;
    case 'new-window': W.createWindow({}); break;
    case 'new-private': W.createWindow({ isPrivate: true }); break;
    case 'history': win.newTab({ url: 'nazuna://history' }); break;
    case 'hasla': win.newTab({ url: 'nazuna://hasla' }); break;
    case 'bookmarks': win.newTab({ url: 'nazuna://bookmarks' }); break;
    case 'downloads': win.newTab({ url: 'nazuna://downloads' }); break;
    case 'extensions': win.newTab({ url: 'nazuna://extensions' }); break;
    case 'settings': win.newTab({ url: 'nazuna://settings' }); break;
    case 'about': win.newTab({ url: 'nazuna://about' }); break;
    case 'welcome': win.newTab({ url: 'nazuna://welcome' }); break;
    case 'find': win.openFind(); break;
    case 'print': { const t = win.activeTab(); if (t) t.wc.print({}, () => {}); break; }
    case 'zrzut-strony': win.zrzutStrony(); break;
    case 'czytnik': win.przelaczCzytnik(); break;
    case 'devtools': { const t = win.activeTab(); if (t) t.wc.toggleDevTools(); break; }
    case 'fullscreen': win.toggleFullScreen(); break;
    case 'zoom-in': win.stepZoom(1); break;
    case 'zoom-out': win.stepZoom(-1); break;
    case 'zoom-reset': win.setZoom(1); break;
    case 'bookmark-page': win.toggleBookmark(); break;
    case 'toggle-bookmarks-bar':
      data.settings.set('showBookmarksBar', !data.settings.get('showBookmarksBar', true));
      // Przez to samo co zmiana w Ustawieniach, zeby otwarta karta ustawien
      // tez pokazala nowy stan przelacznika.
      zastosujZmianyUstawien(['showBookmarksBar']);
      break;
    case 'quit': app.quit(); break;
    default: break;
  }
  if (id !== 'zoom-in' && id !== 'zoom-out' && id !== 'zoom-reset' && id !== 'toggle-bookmarks-bar') win.closePopover();
  else win.scheduleSync();
}

let reloading = null;
async function reloadExtensions() {
  if (reloading) return reloading;
  reloading = (async () => {
    for (const ses of sessions.prepared) {
      const host = ses.extensions || ses;
      try {
        for (const ext of host.getAllExtensions()) host.removeExtension(ext.id);
      } catch (_) {}
    }
    // Wszystko odpiete - teraz bezpiecznie podmienic pobrane aktualizacje rozszerzen.
    try { extensions.zastosujAktualizacje(); } catch (err) { console.warn('[ext] aktualizacje:', err.message); }
    const done = new Set();
    for (const w of W.windows) {
      if (w.isPrivate || done.has(w.session)) continue;   // rozszerzenia nie wchodzą do okien prywatnych
      done.add(w.session);
      await sessions.loadExtensions(w.session).catch(() => {});
    }
  })();
  try { await reloading; } finally { reloading = null; }
}

/* Druga linia obrony, po preload/web.js. Preload daje mostek tylko stronom
   nazuna:// bedacym ramka najwyzsza, ale proces glowny dotad wierzyl kazdej
   wiadomosci od dowolnej karty. Wystarczylby jeden blad w preloadzie (albo
   w Electronie), zeby zwykla strona internetowa mogla zmieniac ustawienia,
   czytac historie czy instalowac rozszerzenia. Teraz sprawdzamy to tutaj,
   po prawdziwej ramce nadawcy, ktorej strona nie podrobi. Pasek przegladarki
   (shell) przechodzi zawsze, a z dowolnej strony tylko srodkowy klik w link
   (patrz auxclick w preload/web.js). */
const Z_KAZDEJ_STRONY = new Set(['link.middleClick', 'hasla.zgloszenie', 'hasla.pole', 'hasla.poleZamknij', 'hasla.sam', 'autoplay.blok', 'pip.wideo']);
// Tresc wybranego pliku z haslami czekajaca na haslo do pliku (patrz 'hasla.import').
const importHaselCzeka = new Map();

/* Dostep do hasel: tylko glowna ramka strony nazuna://hasla w zwyklym oknie.
   Ogolna kontrola nadawcy (nizej) przepuszcza tez pasek i pozostale strony
   nazuna://, a tu to za szeroko. */
function zStronyHasel(win, sender, takzeUstawienia) {
  try {
    if (!win || win.isPrivate || !sender || sender === win.shell) return false;
    const ramka = sender.mainFrame;
    const adres = String((ramka && ramka.url) || '');
    if (/^nazuna:\/\/hasla(\/|\?|#|$)/i.test(adres)) return true;
    // Ustawienia pokazuja tylko, czy sejf dziala i ile jest w nim hasel.
    return !!takzeUstawienia && /^nazuna:\/\/settings(\/|\?|#|$)/i.test(adres);
  } catch (_) { return false; }
}

function nadawcaDozwolony(event, win, method) {
  if (win.shell === event.sender) return true;
  if (Z_KAZDEJ_STRONY.has(method)) return true;
  try {
    const ramka = event.senderFrame;
    return !!ramka && !ramka.parent && /^nazuna:/i.test(String(ramka.url || ''));
  } catch (_) { return false; }
}

function register() {
  ipcMain.handle('nazuna:invoke', async (event, method, payload) => {
    const win = ownerOf(event.sender);
    const handler = handlers[method];
    if (!handler) throw new Error(`Nieznana metoda: ${method}`);
    // Bez okna wiekszosc handlerow siega po jego pola i by sie wysypala - a
    // brak jakiegokolwiek okna znaczy, ze i tak nie ma gdzie pokazac wyniku.
    if (!win) return null;
    if (!nadawcaDozwolony(event, win, method)) return null;
    return handler(win, payload || {}, event.sender, event.senderFrame);
  });

  ipcMain.on('nazuna:send', (event, method, payload) => {
    const win = ownerOf(event.sender);
    const handler = handlers[method];
    if (!handler || !win || !nadawcaDozwolony(event, win, method)) return;
    try {
      // Handler moze byc async - jego odrzucona obietnica nie ma prawa
      // wywrocic procesu glownego jako nieobsluzony wyjatek.
      const wynik = handler(win, payload || {}, event.sender, event.senderFrame);
      if (wynik && typeof wynik.catch === 'function') wynik.catch((err) => console.error(method, err && err.message));
    } catch (err) { console.error(method, err.message); }
  });
}

module.exports = { register, reloadExtensions, suggest };
