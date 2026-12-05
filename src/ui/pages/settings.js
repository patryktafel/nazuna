const page = document.getElementById('page');
let cfg = null;

/* System, na ktorym dziala Nazuna - do tekstow typu "Jak w Windows". */
const PLATFORMA = window.nazuna && window.nazuna.platform;
const JAK_W_SYSTEMIE = PLATFORMA === 'darwin' ? 'Jak w macOS' : (PLATFORMA === 'win32' ? 'Jak w Windows' : 'Jak w systemie');

/* Zestawy plam koloru w tle Lawendowej mgly (theme.css, data-mgla). */
const KOLORY_MGLY = [['lawenda', 'Lawenda', '#7b63e0'], ['roz', 'Róż', '#d977b6'], ['morski', 'Morski', '#3f74e0']];

/* Naglowek sekcji. Ikona jest czysto dekoracyjna i widac ja tylko w Lawendowej
   mgle (style w settings.html) - w wygladzie Klasyczny jest ukryta. */
function naglowek(ikona, tytul) {
  return `<h2>${iconSvg(ikona, 'ust-ikona')}${esc(tytul)}</h2>`;
}

function toggleRow(key, title, sub) {
  return `<div class="row">
    <div class="body"><div class="title">${esc(title)}</div><div class="sub">${esc(sub)}</div></div>
    <div class="ctl"><label class="switch">
      <input type="checkbox" data-key="${key}" ${cfg.values[key] ? 'checked' : ''}>
      <span class="track"></span><span class="thumb"></span></label></div>
  </div>`;
}

/* Pole tekstowe zapisujemy w trakcie pisania (a nie dopiero przy utracie
   fokusu), bo Ctrl+W zamyka karte bez zadnego zdarzenia change. */
const POLE_TEKSTOWE = 'input[data-key][type="text"], input[data-key]:not([type])';
let doZapisu = null;

function zapiszPoleZaChwile(node) {
  if (doZapisu) clearTimeout(doZapisu.timer);
  doZapisu = { key: node.dataset.key, value: node.value, timer: setTimeout(zapiszPoleTeraz, 400) };
}

// Bez render(): przebudowa strony w trakcie pisania tylko by migala. Stad tez
// aktualizacja podpisu - rozgloszenie wlasnego zapisu nie ma nic przerysowywac.
function zapiszPoleTeraz() {
  if (!doZapisu) return;
  const { key, value, timer } = doZapisu;
  clearTimeout(timer);
  doZapisu = null;
  api.invoke('settings.set', { patch: { [key]: value } }).then((values) => {
    cfg.values = values;
    podpisRysunku = podpis();
  }).catch(() => {});
}

window.addEventListener('pagehide', zapiszPoleTeraz);
document.addEventListener('visibilitychange', () => { if (document.hidden) zapiszPoleTeraz(); });

/* Stan, od ktorego zalezy wyglad strony. Odswiezenie z rozgloszenia przerysowuje
   ja tylko wtedy, gdy ten stan naprawde sie zmienil. */
let podpisRysunku = '';
function podpis() {
  return JSON.stringify([cfg.values, cfg.downloadDir, document.documentElement.dataset.motyw]);
}

/* Przenoszenie zakladek z innych przegladarek (import.wykryj / import.zakladki).
   Lista wykrywana raz na otwarcie strony; wyniki trzymamy tu, bo strona
   przerysowuje sie przy kazdej zmianie ustawien. */
let importy = null;
let importySzukam = false;
const importWyniki = {};
function zakladkiSlownie(n) {
  if (n === 1) return '1 zakładka';
  const r10 = n % 10, r100 = n % 100;
  return `${n} ${r10 >= 2 && r10 <= 4 && (r100 < 12 || r100 > 14) ? 'zakładki' : 'zakładek'}`;
}
let plikZakladekOpis = '';
/* Wynik zapisu albo wczytania pliku z zakladkami jako jedno zdanie. */
function opisWynikuPliku(r, eksport) {
  if (!r || r.anulowano) return '';
  if (!r.ok) return r.powod || 'Nie udało się';
  if (eksport) return `Zapisano: ${zakladkiSlownie(r.liczba)} w pliku ${r.plik}`;
  return `Wczytano: ${zakladkiSlownie(r.dodane)}${r.pominiete ? ` (pominięto powtórki: ${r.pominiete})` : ''}`;
}
function kartaImportu() {
  if (cfg.prywatne) return '';
  let wiersze;
  if (importy === null) wiersze = '<div class="row"><div class="body"><div class="sub">Szukam zakładek w innych przeglądarkach...</div></div></div>';
  else if (!importy.length) wiersze = '<div class="row"><div class="body"><div class="title">Nie znaleziono innych przeglądarek z zakładkami</div><div class="sub">Sprawdzane: Chrome, Edge, Brave, Vivaldi, Opera i Firefox na tym komputerze</div></div></div>';
  else wiersze = importy.map((z) => {
    const w = importWyniki[z.id];
    const opis = w === 'trwa' ? 'Przenoszę...'
      : w && w.ok ? `Przeniesiono: ${zakladkiSlownie(w.dodane)}${w.pominiete ? ` (pominięto powtórki: ${w.pominiete})` : ''}`
      : w ? (w.powod || 'Nie udało się przenieść')
      : `${zakladkiSlownie(z.liczba)}${z.profil ? ` · profil ${z.profil}` : ''}`;
    return `<div class="row">
        <div class="body"><div class="title">${esc(z.przegladarka)}</div><div class="sub">${esc(opis)}</div></div>
        <div class="ctl"><button class="btn" data-import="${esc(z.id)}" ${w === 'trwa' ? 'disabled' : ''}>${w && w.ok ? 'Przenieś ponownie' : 'Przenieś zakładki'}</button></div>
      </div>`;
  }).join('');
  return `<div class="card">
      ${naglowek('bookmark', 'Przenoszenie zakładek')}
      ${wiersze}
      <div class="row">
        <div class="body"><div class="title">Plik z zakładkami</div><div class="sub">${esc(plikZakladekOpis || 'Zapisz zakładki Nazuny do pliku albo wczytaj plik z innej przeglądarki. To zwykły plik HTML, który rozumieją Chrome, Firefox i Edge')}</div></div>
        <div class="ctl"><button class="btn" id="zakladkiImport">Wczytaj z pliku</button><button class="btn" id="zakladkiEksport">Zapisz do pliku</button></div>
      </div>
      <div class="hint">Pasek zakładek trafi na pasek Nazuny, reszta do menu zakładek. Powtórki są pomijane, nic nie jest wysyłane do internetu.</div>
    </div>`;
}

/* Menedzer hasel (hasla.*). Lista bez hasel przychodzi przy otwarciu strony;
   haslo jednego wpisu jest pobierane dopiero po kliknieciu "Pokaz" i znika
   samo po pol minucie. */
let haslaStan = null;
let haslaLista = [];
let haslaSzukam = false;
let haslaFiltr = '';
const haslaPokazane = new Map();
const HASLO_WIDOCZNE_MS = 30 * 1000;
async function wczytajHasla() {
  haslaStan = await api.invoke('hasla.stan').catch(() => null) || { dostepny: false, powod: 'Nie udało się otworzyć sejfu.', liczba: 0 };
  haslaLista = haslaStan.dostepny ? (await api.invoke('hasla.lista').catch(() => [])) || [] : [];
}
function haslaSlownie(n) {
  if (n === 1) return '1 hasło';
  const r10 = n % 10, r100 = n % 100;
  return `${n} ${r10 >= 2 && r10 <= 4 && (r100 < 12 || r100 > 14) ? 'hasła' : 'haseł'}`;
}
function kartaHasel() {
  if (cfg.prywatne) return '';
  let srodek;
  if (haslaStan === null) srodek = '<div class="row"><div class="body"><div class="sub">Wczytuję...</div></div></div>';
  else if (!haslaStan.dostepny) srodek = `<div class="row"><div class="body"><div class="title">Zapisywanie haseł jest niedostępne</div><div class="sub">${esc(haslaStan.powod || '')}</div></div></div>`;
  else {
    const f = haslaFiltr.trim().toLowerCase();
    const widoczne = f ? haslaLista.filter((h) => h.host.toLowerCase().includes(f) || h.login.toLowerCase().includes(f)) : haslaLista;
    const wiersze = widoczne.map((h) => {
      const jawne = haslaPokazane.get(h.id);
      return `<div class="row">
        <div class="body"><div class="title">${esc(h.host)}</div>
          <div class="sub">${esc(h.login || 'bez loginu')} · <span class="ust-haslo${jawne !== undefined ? ' jawne' : ''}">${jawne !== undefined ? esc(jawne) : '••••••••'}</span></div></div>
        <div class="ctl">
          <button class="btn" data-haslo-pokaz="${esc(h.id)}">${jawne !== undefined ? 'Ukryj' : 'Pokaż'}</button>
          <button class="btn" data-haslo-kopiuj="${esc(h.id)}">Kopiuj</button>
          <button class="btn" data-haslo-zmien="${esc(h.id)}">Zmień</button>
          <button class="btn danger" data-haslo-usun="${esc(h.id)}">Usuń</button>
        </div>
      </div>`;
    }).join('');
    srodek = `<div class="row">
        <div class="body"><div class="title">Zapisane hasła</div><div class="sub">${haslaLista.length ? haslaSlownie(haslaLista.length) : 'Nie ma jeszcze żadnego zapisanego hasła'}</div></div>
        <div class="ctl">
          ${haslaLista.length > 6 ? `<input class="field" id="haslaFiltr" type="search" placeholder="Szukaj" value="${esc(haslaFiltr)}" style="width:150px" spellcheck="false">` : ''}
          <button class="btn" id="hasloDodaj">Dodaj hasło</button>
        </div>
      </div>
      ${wiersze ? `<div class="ust-zgody">${wiersze}</div>` : (haslaLista.length ? '<div class="row"><div class="body"><div class="sub">Nic nie pasuje do wyszukiwania</div></div></div>' : '')}
      <div class="row">
        <div class="body"><div class="title">Plik z hasłami</div><div class="sub">${esc(haslaPlikOpis || 'Przenieś hasła na inny komputer albo wczytaj je z Chrome, Edge lub Firefoksa (plik CSV)')}</div></div>
        <div class="ctl"><button class="btn" id="haslaImport">Wczytaj z pliku</button>${haslaLista.length ? '<button class="btn" id="haslaEksport">Zapisz do pliku</button>' : ''}</div>
      </div>
      ${haslaLista.length ? `<div class="row">
        <div class="body"><div class="title">Wszystkie hasła</div><div class="sub">Usuwa cały sejf z tego komputera</div></div>
        <div class="ctl"><button class="btn danger" id="haslaUsunWszystkie">Usuń wszystkie</button></div>
      </div>` : ''}`;
  }
  const przelaczniki = haslaStan && haslaStan.dostepny ? `
      ${toggleRow('hasloZapis', 'Proponuj zapisywanie haseł', 'Po zalogowaniu na stronie Nazuna zapyta w rogu okna, czy zapisać hasło. W oknie prywatnym nie pyta')}
      ${toggleRow('hasloPodpowiedzi', 'Podpowiadaj zapisane hasła', 'Po kliknięciu w pole logowania pod polem pojawia się lista zapisanych kont dla tej strony. Dane trafiają na stronę dopiero po wybraniu konta')}
      ${cfg.values.hasloPodpowiedzi !== false ? toggleRow('hasloWypelniajSam', 'Wypełniaj sam, bez pytania', 'Gdy dla strony jest zapisane jedno konto, login i hasło wpisują się od razu po otwarciu strony. Wygodniejsze, ale mniej bezpieczne: strona dostaje dane bez Twojego kliknięcia') : ''}` : '';
  return `<div class="card" id="kartaHasel">
      ${naglowek('lock', 'Hasła')}
      ${przelaczniki}
      ${srodek}
      <div class="hint">Hasła są zapisane tylko na tym komputerze, zaszyfrowane, z kluczem pilnowanym przez system dla Twojego konta. Nazuna nie ma konta ani synchronizacji i nigdzie ich nie wysyła. Kto usiądzie przy odblokowanym komputerze, może je tutaj zobaczyć.</div>
    </div>`;
}
let haslaPlikOpis = '';
function opisImportuHasel(r) {
  const czesci = [];
  if (r.dodane) czesci.push(`dodano ${r.dodane}`);
  if (r.zmienione) czesci.push(`zmieniono ${r.zmienione}`);
  if (r.pominiete) czesci.push(`bez zmian ${r.pominiete}`);
  if (r.odrzucone) czesci.push(`pominięto ${r.odrzucone} (bez adresu strony albo hasła)`);
  return `Wczytano: ${czesci.join(', ') || 'nic nowego'}`;
}
/* Wczytanie pliku z haslami. Plik zaszyfrowany wymaga hasla: pytamy o nie w
   okienku i ponawiamy, az sie zgodzi albo uzytkownik zrezygnuje. */
async function wczytajPlikHasel() {
  let r = await api.invoke('hasla.import', {}).catch(() => null);
  while (r && r.potrzebneHaslo) {
    const haslo = await oknoHaslaPliku(r.powod);
    if (haslo === null) return;
    r = await api.invoke('hasla.import', { klucz: r.klucz, haslo }).catch(() => null);
  }
  if (!r || r.anulowano) return;
  haslaPlikOpis = r.ok ? opisImportuHasel(r) : (r.powod || 'Nie udało się wczytać pliku');
  haslaPokazane.clear();
  await wczytajHasla();
  render();
  toast(haslaPlikOpis);
}
function oknoHaslaPliku(blad) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'ust-okno-tlo';
    wrap.innerHTML = `<form class="ust-okno ust-okno-haslo" autocomplete="off">
      <h3 class="ust-okno-tytul">Hasło do pliku</h3>
      <label class="ust-pole"><span>Ten plik jest zaszyfrowany. Podaj hasło, którym został zabezpieczony</span><input class="field" name="haslo" type="password" spellcheck="false" autocomplete="off"></label>
      <div class="ust-okno-blad" role="alert">${esc(blad || '')}</div>
      <div class="ust-okno-akcje"><button class="btn" type="button" data-cancel>Anuluj</button><button class="btn primary" type="submit">Wczytaj</button></div></form>`;
    document.body.appendChild(wrap);
    const form = wrap.querySelector('form');
    const koniec = (v) => { wrap.remove(); resolve(v); };
    form.elements.haslo.focus();
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) koniec(null); });
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') koniec(null); });
    form.querySelector('[data-cancel]').addEventListener('click', () => koniec(null));
    form.addEventListener('submit', (e) => { e.preventDefault(); if (form.elements.haslo.value) koniec(form.elements.haslo.value); });
  });
}
/* Zapis hasel do pliku: wybor miedzy plikiem zaszyfrowanym a zwyklym CSV. */
function oknoEksportuHasel() {
  const wrap = document.createElement('div');
  wrap.className = 'ust-okno-tlo';
  wrap.innerHTML = `<form class="ust-okno ust-okno-haslo" autocomplete="off">
    <h3 class="ust-okno-tytul">Zapisz hasła do pliku</h3>
    <label class="ust-okno-opcja ust-wybor"><input type="radio" name="format" value="nazuna" checked><span><b>Plik zaszyfrowany</b><small>Do przenoszenia haseł na inną Nazunę. Bez hasła do pliku nikt go nie odczyta</small></span></label>
    <label class="ust-okno-opcja ust-wybor"><input type="radio" name="format" value="csv"><span><b>Plik CSV bez szyfrowania</b><small>Dla innych przeglądarek i menedżerów haseł. Hasła są w nim zapisane zwykłym tekstem</small></span></label>
    <div data-czesc="nazuna">
      <label class="ust-pole"><span>Hasło do pliku (co najmniej 8 znaków)</span><input class="field" name="h1" type="password" spellcheck="false" autocomplete="new-password"></label>
      <label class="ust-pole"><span>Powtórz hasło</span><input class="field" name="h2" type="password" spellcheck="false" autocomplete="new-password"></label>
    </div>
    <div data-czesc="csv" hidden><p class="ust-ostrzezenie">Każdy, kto otworzy ten plik, zobaczy wszystkie hasła. Po wczytaniu go w innym programie usuń plik, także z Kosza.</p></div>
    <div class="ust-okno-blad" role="alert"></div>
    <div class="ust-okno-akcje"><button class="btn" type="button" data-cancel>Anuluj</button><button class="btn primary" type="submit">Zapisz</button></div></form>`;
  document.body.appendChild(wrap);
  const form = wrap.querySelector('form');
  const blad = form.querySelector('.ust-okno-blad');
  const przelacz = () => {
    const f = form.elements.format.value;
    form.querySelector('[data-czesc="nazuna"]').hidden = f !== 'nazuna';
    form.querySelector('[data-czesc="csv"]').hidden = f !== 'csv';
    blad.textContent = '';
  };
  form.querySelectorAll('input[name="format"]').forEach((r) => r.addEventListener('change', przelacz));
  form.elements.h1.focus();
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) wrap.remove(); });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') wrap.remove(); });
  form.querySelector('[data-cancel]').addEventListener('click', () => wrap.remove());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const format = form.elements.format.value;
    if (format === 'nazuna') {
      if (form.elements.h1.value.length < 8) { blad.textContent = 'Hasło do pliku musi mieć co najmniej 8 znaków.'; return; }
      if (form.elements.h1.value !== form.elements.h2.value) { blad.textContent = 'Hasła nie są takie same.'; return; }
    }
    const r = await api.invoke('hasla.eksport', { format, haslo: format === 'nazuna' ? form.elements.h1.value : undefined }).catch(() => null);
    if (r && r.anulowano) return;
    if (!r || !r.ok) { blad.textContent = (r && r.powod) || 'Nie udało się zapisać pliku.'; return; }
    wrap.remove();
    haslaPlikOpis = `Zapisano ${haslaSlownie(r.liczba)} w pliku ${r.plik}${format === 'csv' ? ' (bez szyfrowania)' : ''}`;
    render();
    toast(haslaPlikOpis);
  });
}

/* Okienko dodawania albo zmiany wpisu. */
function oknoHasla(wpis) {
  const wrap = document.createElement('div');
  wrap.className = 'ust-okno-tlo';
  wrap.innerHTML = `<form class="ust-okno ust-okno-haslo" autocomplete="off">
    <h3 class="ust-okno-tytul">${wpis ? 'Zmień zapisane hasło' : 'Dodaj hasło'}</h3>
    <label class="ust-pole"><span>Adres strony</span><input class="field" name="adres" spellcheck="false" autocomplete="off" placeholder="example.com" value="${wpis ? esc(wpis.host) : ''}" ${wpis ? 'disabled' : ''}></label>
    <label class="ust-pole"><span>Login</span><input class="field" name="login" spellcheck="false" autocomplete="off" value="${wpis ? esc(wpis.login) : ''}"></label>
    <label class="ust-pole"><span>${wpis ? 'Nowe hasło (puste zostawia obecne)' : 'Hasło'}</span><input class="field" name="haslo" type="password" spellcheck="false" autocomplete="new-password"></label>
    <div class="ust-okno-blad" role="alert"></div>
    <div class="ust-okno-akcje">
      <button class="btn" type="button" data-cancel>Anuluj</button>
      <button class="btn primary" type="submit">Zapisz</button>
    </div></form>`;
  document.body.appendChild(wrap);
  const form = wrap.querySelector('form');
  (wpis ? form.elements.login : form.elements.adres).focus();
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) wrap.remove(); });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') wrap.remove(); });
  form.querySelector('[data-cancel]').addEventListener('click', () => wrap.remove());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const dane = { adres: form.elements.adres.value, login: form.elements.login.value, haslo: form.elements.haslo.value };
    const r = wpis
      ? await api.invoke('hasla.zmien', { id: wpis.id, login: dane.login, haslo: dane.haslo }).catch(() => null)
      : await api.invoke('hasla.dodaj', dane).catch(() => null);
    if (!r || !r.ok) { form.querySelector('.ust-okno-blad').textContent = (r && r.powod) || 'Nie udało się zapisać.'; return; }
    wrap.remove();
    haslaPokazane.clear();
    await wczytajHasla();
    render();
    toast(wpis ? 'Zapisano zmiany' : (r.zmieniono ? 'Zmieniono hasło dla tego loginu' : 'Hasło zapisane'));
  });
}

/* Zapamietane zgody stron (zgody.lista / zgody.usun). Pobierane przy otwarciu
   strony i po kazdym usunieciu; trzymane tu z tego samego powodu co importy. */
let zgody = null;
let zgodySzukam = false;
const NAZWY_ZGOD = {
  media: 'Kamera i mikrofon', geolocation: 'Lokalizacja', notifications: 'Powiadomienia',
  'clipboard-read': 'Odczyt schowka', 'local-network': 'Sieć lokalna i programy na tym komputerze',
  'display-capture': 'Udostępnianie ekranu', midi: 'Urządzenia MIDI', midiSysex: 'Urządzenia MIDI',
  hid: 'Urządzenia HID', serial: 'Port szeregowy', usb: 'Urządzenia USB',
  'idle-detection': 'Wykrywanie bezczynności', 'storage-access': 'Ciasteczka elementu osadzonego',
  'window-management': 'Układ monitorów', 'window-placement': 'Układ monitorów',
  fileSystem: 'Dostęp do pliku lub folderu', 'file-system': 'Dostęp do pliku lub folderu',
  certyfikat: 'Otwieranie mimo błędu certyfikatu',
  'zapis-hasla': 'Propozycja zapisania hasła'
};
function opisZgody(z) {
  let nazwa = NAZWY_ZGOD[z.rodzaj] || `Uprawnienie: ${z.rodzaj}`;
  if (z.rodzaj.startsWith('protokol:')) nazwa = `Otwieranie programu (adresy ${z.rodzaj.slice(9)}:)`;
  let strona = z.klucz, dodatek = '';
  const i = z.klucz.indexOf('>');
  if (i > 0) {
    strona = z.klucz.slice(0, i);
    const reszta = z.klucz.slice(i + 1);
    dodatek = z.rodzaj === 'storage-access' ? `element z ${reszta}` : reszta;
  }
  return { strona, tekst: `${nazwa}${dodatek ? ` · ${dodatek}` : ''}` };
}
/* Zgoda mogla dojsc w innej karcie, gdy Ustawienia byly otwarte w tle. */
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !cfg || cfg.prywatne || zgody === null) return;
  api.invoke('zgody.lista').then((l) => {
    if (JSON.stringify(l || []) === JSON.stringify(zgody)) return;
    zgody = l || []; render();
  }).catch(() => {});
});
function kartaZgod() {
  if (cfg.prywatne) return '';
  let wiersze;
  if (zgody === null) wiersze = '<div class="row"><div class="body"><div class="sub">Wczytuję...</div></div></div>';
  else if (!zgody.length) wiersze = '<div class="row"><div class="body"><div class="title">Brak zapamiętanych zgód</div><div class="sub">Pojawią się tutaj, gdy przy pytaniu strony zostanie zaznaczone zapamiętanie wyboru</div></div></div>';
  else wiersze = `<div class="ust-zgody">${zgody.map((z, nr) => {
    const o = opisZgody(z);
    return `<div class="row">
        <div class="body"><div class="title">${esc(o.strona)}</div><div class="sub">${esc(o.tekst)} · <b>${z.wartosc === 'allow' ? 'dozwolone' : 'zablokowane'}</b></div></div>
        <div class="ctl"><button class="btn" data-zgoda="${nr}">Usuń</button></div>
      </div>`;
  }).join('')}</div>
    <div class="row">
      <div class="body"><div class="title">Wszystkie zapamiętane zgody</div><div class="sub">Zapisanych wyborów: ${zgody.length}</div></div>
      <div class="ctl"><button class="btn danger" id="usunZgody">Usuń wszystkie</button></div>
    </div>`;
  return `<div class="card" id="kartaZgod">
      ${naglowek('lock', 'Zapamiętane zgody stron')}
      ${wiersze}
      <div class="hint">Wybory zapamiętane przy pytaniach stron: kamera, powiadomienia, lokalizacja, sieć lokalna, otwieranie programów, wejście mimo błędu certyfikatu. Po usunięciu strona zapyta ponownie.</div>
    </div>`;
}

function render() {
  const v = cfg.values;
  // Przerysowanie (np. zmiana motywu systemu) nie moze skasowac tekstu, ktory ktos wlasnie pisze.
  const akt = document.activeElement;
  const pisane = akt && akt.matches(POLE_TEKSTOWE)
    ? { key: akt.dataset.key, value: akt.value, start: akt.selectionStart, end: akt.selectionEnd }
    : null;
  page.innerHTML = head('Ustawienia', 'settings') + `
    <div class="card" id="defaultBrowserCard">
      ${naglowek('globe', 'Domyślna przeglądarka')}
      <div class="row">
        <div class="body"><div class="title">Otwieranie linków z innych programów</div><div class="sub" id="defaultBrowserInfo">sprawdzam...</div></div>
        <div class="ctl"><button class="btn" id="setDefaultBrowser">Ustaw jako domyślną</button></div>
      </div>
    </div>
    ${kartaImportu()}
    <div class="card">
      ${naglowek('search', 'Wyszukiwanie i start')}
      <div class="row">
        <div class="body"><div class="title">Wyszukiwarka</div><div class="sub">Używana w pasku adresu i na nowej karcie</div></div>
        <div class="ctl"><select class="field" data-key="searchEngine" style="width:180px">
          ${Object.entries(cfg.engines).map(([k, e]) => `<option value="${k}" ${v.searchEngine === k ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}
        </select></div>
      </div>
      <div class="row">
        <div class="body"><div class="title">Po uruchomieniu</div><div class="sub">Co ma się otworzyć przy starcie przeglądarki</div></div>
        <div class="ctl"><select class="field" data-key="startup" style="width:200px">
          <option value="newtab" ${v.startup === 'newtab' ? 'selected' : ''}>Nowa karta</option>
          <option value="homepage" ${v.startup === 'homepage' ? 'selected' : ''}>Strona startowa</option>
          <option value="restore" ${v.startup === 'restore' ? 'selected' : ''}>Karty z poprzedniej sesji</option>
        </select></div>
      </div>
      <div class="row">
        <div class="body"><div class="title">Strona startowa</div><div class="sub">Otwierana przyciskiem domku</div></div>
        <div class="ctl"><input class="field" data-key="homepage" value="${esc(v.homepage)}" style="width:280px" spellcheck="false"></div>
      </div>
      ${toggleRow('showSuggestions', 'Podpowiedzi wyszukiwania', 'Pobiera propozycje z wyszukiwarki podczas pisania w pasku adresu')}
    </div>

    <div class="card">
      ${naglowek('flower', 'Wygląd')}
      <div class="row">
        <div class="body"><div class="title">Wygląd przeglądarki</div>
          <div class="sub">Lawendowa mgła to nowy wygląd Nazuny, Washi to japoński ogród sakury za dnia i nocą, Engawa to ogród widziany z werandy, też za dnia i nocą. Satoyama to wioska pod górą Fuji: dzień i wieczorny festyn. Klasyczny to wygląd sprzed zmiany</div></div>
        <div class="ctl"><select class="field" data-key="wyglad" style="width:170px">
          <option value="mgla" ${v.wyglad !== 'klasyczny' && v.wyglad !== 'washi' && v.wyglad !== 'engawa' && v.wyglad !== 'satoyama' ? 'selected' : ''}>Lawendowa mgła</option>
          <option value="washi" ${v.wyglad === 'washi' ? 'selected' : ''}>Washi</option>
          <option value="engawa" ${v.wyglad === 'engawa' ? 'selected' : ''}>Engawa</option>
          <option value="satoyama" ${v.wyglad === 'satoyama' ? 'selected' : ''}>Satoyama</option>
          <option value="klasyczny" ${v.wyglad === 'klasyczny' ? 'selected' : ''}>Klasyczny</option>
        </select></div>
      </div>
      ${v.wyglad === 'washi' ? `<div class="row">
        <div class="body"><div class="title">Pora Washi</div><div class="sub">Dzień to jasny papier, noc to czerń ze świecącą sakurą. Automatycznie przełącza się razem ze słońcem i księżycem na pasku</div></div>
        <div class="ctl"><select class="field" data-key="washiTryb" style="width:170px">
          <option value="auto" ${v.washiTryb !== 'dzien' && v.washiTryb !== 'noc' ? 'selected' : ''}>Automatycznie</option>
          <option value="dzien" ${v.washiTryb === 'dzien' ? 'selected' : ''}>Dzień</option>
          <option value="noc" ${v.washiTryb === 'noc' ? 'selected' : ''}>Noc</option>
        </select></div>
      </div>` : ''}
      ${v.wyglad === 'satoyama' ? `<div class="row">
        <div class="body"><div class="title">Pora Satoyamy</div><div class="sub">Dzień to wioska w słońcu, noc to wieczorny festyn z lampionami. Automatycznie przełącza się razem ze słońcem i księżycem na pasku</div></div>
        <div class="ctl"><select class="field" data-key="satoyamaTryb" style="width:170px">
          <option value="auto" ${v.satoyamaTryb !== 'dzien' && v.satoyamaTryb !== 'noc' ? 'selected' : ''}>Automatycznie</option>
          <option value="dzien" ${v.satoyamaTryb === 'dzien' ? 'selected' : ''}>Dzień</option>
          <option value="noc" ${v.satoyamaTryb === 'noc' ? 'selected' : ''}>Noc</option>
        </select></div>
      </div>` : ''}
      ${v.wyglad === 'engawa' ? `<div class="row">
        <div class="body"><div class="title">Pora Engawy</div><div class="sub">Dzień to ogród w słońcu, noc to ogród przy księżycu. Automatycznie przełącza się razem ze słońcem i księżycem na pasku</div></div>
        <div class="ctl"><select class="field" data-key="engawaTryb" style="width:170px">
          <option value="auto" ${v.engawaTryb !== 'dzien' && v.engawaTryb !== 'noc' ? 'selected' : ''}>Automatycznie</option>
          <option value="dzien" ${v.engawaTryb === 'dzien' ? 'selected' : ''}>Dzień</option>
          <option value="noc" ${v.engawaTryb === 'noc' ? 'selected' : ''}>Noc</option>
        </select></div>
      </div>` : ''}
      ${v.wyglad !== 'klasyczny' && v.wyglad !== 'washi' && v.wyglad !== 'engawa' && v.wyglad !== 'satoyama' ? `<div class="row">
        <div class="body"><div class="title">Kolory tła</div><div class="sub">Miękkie plamy koloru za paskiem i na nowej karcie</div></div>
        <div class="ctl">${KOLORY_MGLY.map(([id, nazwa, kolor]) => `
          <button class="accent-dot ust-mgla-kolor${(v.mglaKolory || 'lawenda') === id ? ' wybrana' : ''}" data-mgla-kolory="${id}" title="${nazwa}" aria-label="${nazwa}" aria-pressed="${(v.mglaKolory || 'lawenda') === id}" style="--kolor:${kolor}"></button>`).join('')}
        </div>
      </div>` : ''}
      <div class="row" ${v.wyglad !== 'klasyczny' ? 'hidden' : ''}>
        <div class="body"><div class="title">Motyw</div>
          <div class="sub">Jasny ma osobno dobrane kolory, nie jest odwróconym ciemnym</div></div>
        <div class="ctl"><select class="field" data-key="theme" style="width:170px">
          <option value="dark" ${v.theme !== 'light' && v.theme !== 'system' ? 'selected' : ''}>Ciemny</option>
          <option value="light" ${v.theme === 'light' ? 'selected' : ''}>Jasny</option>
          <option value="system" ${v.theme === 'system' ? 'selected' : ''}>Jak w systemie</option>
        </select></div>
      </div>
      <!-- Wybor "Kolor akcentu" usuniety (decyzja uzytkownika 2026-11-09): kazdy wyglad
           ma swoj staly charakter; akcent to zawsze domyslny akcent danego wygladu. -->
      <div class="row">
        <div class="body"><div class="title">Wygląd stron</div>
          <div class="sub">Strony, które mają ciemny tryb, przełączą się same. Szybko zmienisz to też przyciskiem słońca i księżyca na pasku</div></div>
        <div class="ctl"><select class="field" data-key="motywStron" style="width:170px">
          <option value="system" ${v.motywStron !== 'light' && v.motywStron !== 'dark' ? 'selected' : ''}>${JAK_W_SYSTEMIE}</option>
          <option value="light" ${v.motywStron === 'light' ? 'selected' : ''}>Jasne</option>
          <option value="dark" ${v.motywStron === 'dark' ? 'selected' : ''}>Ciemne</option>
        </select></div>
      </div>
      ${toggleRow('showBookmarksBar', 'Pasek zakładek', 'Widoczny pod paskiem adresu')}
      ${toggleRow('pokazujPowitanie', 'Ekran powitalny przy każdym starcie', 'Kreator z wyborem wyglądu i kolorów pokazuje się przy każdym uruchomieniu Nazuny')}
      <div class="row">
        <div class="body"><div class="title">Ekran powitalny</div><div class="sub">Otwórz kreator teraz, w nowej karcie</div></div>
        <div class="ctl"><button class="btn" id="pokazPowitanie">Pokaż powitanie</button></div>
      </div>
    </div>

    <div class="card">
      ${naglowek('alert', 'Bezpieczeństwo')}
      ${toggleRow('ochronaSieciLokalnej', 'Ochrona sieci lokalnej', 'Strona z internetu musi zapytać o zgodę, zanim połączy się z urządzeniami w Twojej sieci domowej (router, drukarka) albo z programami na tym komputerze')}
      ${toggleRow('securityWarningsEnabled', 'Ostrzeżenia o niebezpiecznych stronach', 'Blokuje znane strony z wirusami i oszustwa wyłudzające hasła oraz ostrzega przed połączeniem bez szyfrowania (http). Wyłączenie usuwa też etykietę "Niezabezpieczona" w pasku adresu')}
      <div class="row">
        <div class="body"><div class="title">Lista złośliwych domen</div><div class="sub" id="securityInfo">sprawdzam...</div></div>
        <div class="ctl"><button class="btn" id="updateSecurity">Zaktualizuj teraz</button></div>
      </div>
      ${toggleRow('passkeys', 'Klucze dostępu (passkeys)', 'Logowanie odciskiem palca, PIN-em albo kodem z telefonu, zamiast hasła. Przy kilku kontach na jednym kluczu Nazuna pokaże listę do wyboru. Gdy wyłączone, strony od razu pokazują pole na hasło. Zmiana działa od nowej karty')}
    </div>

    ${kartaHasel()}
    ${kartaZgod()}
    <div class="card">
      ${naglowek('shield', 'Blokowanie treści')}
      ${toggleRow('adblockEnabled', 'Bloker reklam i skryptów śledzących', 'Wbudowany, działa bez rozszerzeń. Pojedyncze strony można wyłączyć tarczą w pasku adresu')}
      <div class="row">
        <div class="body"><div class="title">Siła blokowania</div>
          <div class="sub">Bezpieczne blokuje reklamy i śledzenie na poziomie sieci, nie ruszając kodu stron. Agresywne dokłada skrypty wycinające reklamy z wnętrza odtwarzaczy, ale potrafi popsuć YouTube i inne serwisy wideo</div></div>
        <div class="ctl"><select class="field" data-key="adblockMode" style="width:170px">
          <option value="safe" ${v.adblockMode !== 'aggressive' ? 'selected' : ''}>Bezpieczne</option>
          <option value="aggressive" ${v.adblockMode === 'aggressive' ? 'selected' : ''}>Agresywne</option>
        </select></div>
      </div>
      <div class="row">
        <div class="body"><div class="title">Listy filtrów</div><div class="sub" id="filterInfo">sprawdzam...</div></div>
        <div class="ctl"><button class="btn" id="updateFilters">Zaktualizuj teraz</button></div>
      </div>
      ${toggleRow('slojkiCiasteczek', 'Osobne ciasteczka dla każdej strony', 'Jak w Firefoksie: osadzone elementy (przyciski Facebooka, reklamy, odtwarzacze) dostają osobne ciasteczka na każdej stronie, więc nie śledzą Cię między stronami. Zmiana działa po ponownym uruchomieniu Nazuny')}
      ${toggleRow('doNotTrack', 'Wysyłaj nagłówek Do Not Track', 'Prośba, żeby strony nie śledziły. Nie każda ja uszanuje')}
      ${toggleRow('extensionsEnabled', 'Rozszerzenia', 'Wyłączenie odłącza wszystkie naraz, bez usuwania')}
    </div>

    <div class="card">
      ${naglowek('lock', 'Domykanie przecieków')}
      ${toggleRow('webrtcLeakProtection', 'Ukryj lokalny adres IP w WebRTC', 'Strony potrafią wyciągnąć adres IP z Twojej sieci domowej czy firmowej samą próbą połączenia peer-to-peer, nawet bez pytania o kamerę czy mikrofon. Prawdziwe połączenia (np. rozmowa wideo) dalej działają')}
      <div class="row">
        <div class="body"><div class="title">DNS przez HTTPS</div><div class="sub">Szyfruje zapytania "jaki adres ma ta domena", żeby dostawca internetu nie widział listy stron, które odwiedzasz. "Wyłączony" zostawia to systemowi tak jak dziś</div></div>
        <div class="ctl"><select class="field" data-key="secureDns" style="width:170px">
          <option value="off" ${v.secureDns === 'off' ? 'selected' : ''}>Wyłączony</option>
          <option value="cloudflare" ${v.secureDns !== 'off' && v.secureDns !== 'google' && v.secureDns !== 'quad9' ? 'selected' : ''}>Cloudflare</option>
          <option value="google" ${v.secureDns === 'google' ? 'selected' : ''}>Google</option>
          <option value="quad9" ${v.secureDns === 'quad9' ? 'selected' : ''}>Quad9</option>
        </select></div>
      </div>
      ${toggleRow('fingerprintProtection', 'Utrudnianie rozpoznawania po odcisku przeglądarki', 'Lekko zaburza odczyt z canvasu, karty graficznej (WebGL) i Web Audio - trzy klasyczne sposoby na rozpoznanie jednego urządzenia bez ciasteczek. Ten sam, spójny wynik wraca za każdym razem na tej samej stronie, więc zwykłe strony działają normalnie; między różnymi stronami wynik już się różni, co utrudnia łączenie wizyt w jedną osobę. Zmiana działa od nowej karty')}
    </div>

    <div class="card">
      ${naglowek('download', 'Pobieranie')}
      <div class="row">
        <div class="body"><div class="title">Folder pobierania</div><div class="sub">${esc(cfg.downloadDir)}</div></div>
        <div class="ctl"><button class="btn" id="chooseDir">Zmień</button></div>
      </div>
      ${toggleRow('askWhereToSave', 'Pytaj gdzie zapisać każdy plik', 'Zamiast zapisywać od razu do folderu powyżej')}
    </div>

    <div class="card">
      ${naglowek('code', 'Zaawansowane')}
      ${toggleRow('hardwareAcceleration', 'Przyspieszenie sprzętowe', 'Renderowanie grafiki przez kartę graficzną. Zmiana zadziała po ponownym uruchomieniu')}
      ${toggleRow('tabSleepEnabled', 'Usypianie nieużywanych kart', 'Karta w tle, z której jakiś czas nie korzystasz, zwalnia zajmowaną przez siebie pamięć - wraca do życia (z krótkim przeładowaniem) w chwili, gdy znów w nią klikniesz. Czas bezczynności potrzebny do uśpienia sam się skraca, gdy w systemie robi się mało wolnej pamięci, i wydłuża, gdy jest jej pod dostatkiem - tak samo jak Oszczędzanie pamięci w Chrome. Pojedynczą kartę można też uśpić ręcznie albo trwale z tego wyłączyć prawym przyciskiem na karcie')}
      <div class="row">
        <div class="body"><div class="title">Stan usypiania</div><div class="sub" id="tabSleepInfo">sprawdzam...</div></div>
      </div>
      ${toggleRow('tabPrewarmEnabled', 'Szybsze otwieranie nowej karty', 'Trzyma w tle jedną gotową kartę, żeby kliknięcie "+" nie czekało na uruchomienie nowego procesu. Zajmuje trochę więcej pamięci - jedną dodatkową kartę na każde otwarte okno')}
      ${toggleRow('spellcheckEnabled', 'Sprawdzanie pisowni', 'Podkreśla literówki w polach tekstowych. Domyślnie wyłączone - każda otwarta karta trzyma wtedy własny słownik w pamięci. Zmiana działa od nowej karty')}
      ${toggleRow('siteAccentEnabled', 'Kolor dopasowany do strony', 'Pasek Nazuny lekko przebarwia się na kolor wyliczony z ikonki aktywnej strony, zamiast trzymać cały czas jeden stały akcent')}
      <div class="row">
        <div class="body"><div class="title">Folder z danymi przeglądarki</div><div class="sub">Profil, zakładki, historia i rozszerzenia</div></div>
        <div class="ctl"><button class="btn" id="openData">Otwórz folder</button></div>
      </div>
      <div class="row">
        <div class="body"><div class="title">Wyczyść dane przeglądania</div><div class="sub">Historia, ciasteczka, pamięć podręczna i dane stron</div></div>
        <div class="ctl"><button class="btn danger" id="clearData">Wyczyść...</button></div>
      </div>
      <div class="row">
        <div class="body"><div class="title">Przywróć ustawienia domyślne</div><div class="sub">Nie usuwa zakładek ani historii</div></div>
        <div class="ctl"><button class="btn danger" id="reset">Przywróć</button></div>
      </div>
    </div>`;

  podpisRysunku = podpis();
  const pole = pisane && page.querySelector(`input[data-key="${pisane.key}"]`);
  if (pole) {
    pole.value = pisane.value;
    pole.focus();
    pole.setSelectionRange(pisane.start, pisane.end);
  }

  const pp = page.querySelector('#pokazPowitanie');
  if (pp) pp.addEventListener('click', () => api.send('tab.new', { url: 'nazuna://welcome' }));
  page.querySelectorAll('[data-mgla-kolory]').forEach((b) => b.addEventListener('click', () => save({ mglaKolory: b.dataset.mglaKolory })));
  page.querySelectorAll('[data-import]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.import;
    importWyniki[id] = 'trwa'; render();
    importWyniki[id] = await api.invoke('import.zakladki', { id }).catch(() => null) || { ok: false };
    render();
  }));
  const zi = document.getElementById('zakladkiImport');
  if (zi) zi.addEventListener('click', async () => {
    const r = await api.invoke('zakladki.import').catch(() => null);
    const opis = opisWynikuPliku(r, false);
    if (opis) { plikZakladekOpis = opis; render(); toast(opis); }
  });
  const ze = document.getElementById('zakladkiEksport');
  if (ze) ze.addEventListener('click', async () => {
    const r = await api.invoke('zakladki.eksport').catch(() => null);
    const opis = opisWynikuPliku(r, true);
    if (opis) { plikZakladekOpis = opis; render(); toast(opis); }
  });
  if (importy === null && !importySzukam && !cfg.prywatne) {
    importySzukam = true;
    api.invoke('import.wykryj').catch(() => []).then((l) => { importy = l || []; render(); });
  }
  if (haslaStan === null && !haslaSzukam && !cfg.prywatne) {
    haslaSzukam = true;
    wczytajHasla().then(render);
  }
  const hi = document.getElementById('haslaImport');
  if (hi) hi.addEventListener('click', wczytajPlikHasel);
  const he = document.getElementById('haslaEksport');
  if (he) he.addEventListener('click', oknoEksportuHasel);
  const hd = document.getElementById('hasloDodaj');
  if (hd) hd.addEventListener('click', () => oknoHasla(null));
  const hf = document.getElementById('haslaFiltr');
  if (hf) hf.addEventListener('input', () => {
    haslaFiltr = hf.value;
    const poz = hf.selectionStart;
    render();
    const nowe = document.getElementById('haslaFiltr');
    if (nowe) { nowe.focus(); nowe.setSelectionRange(poz, poz); }
  });
  page.querySelectorAll('[data-haslo-pokaz]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.hasloPokaz;
    if (haslaPokazane.has(id)) { haslaPokazane.delete(id); render(); return; }
    const r = await api.invoke('hasla.pokaz', { id }).catch(() => null);
    if (!r || typeof r.haslo !== 'string') { toast('Nie udało się odczytać hasła'); return; }
    haslaPokazane.set(id, r.haslo);
    render();
    setTimeout(() => { if (haslaPokazane.delete(id)) render(); }, HASLO_WIDOCZNE_MS);
  }));
  page.querySelectorAll('[data-haslo-kopiuj]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await api.invoke('hasla.kopiuj', { id: b.dataset.hasloKopiuj }).catch(() => false);
    toast(ok ? 'Hasło skopiowane. Schowek wyczyści się za minutę' : 'Nie udało się skopiować hasła');
  }));
  page.querySelectorAll('[data-haslo-zmien]').forEach((b) => b.addEventListener('click', () => {
    const w = haslaLista.find((h) => h.id === b.dataset.hasloZmien);
    if (w) oknoHasla(w);
  }));
  page.querySelectorAll('[data-haslo-usun]').forEach((b) => b.addEventListener('click', async () => {
    const w = haslaLista.find((h) => h.id === b.dataset.hasloUsun);
    if (!w || !confirm(`Usunąć zapisane hasło do ${w.host}${w.login ? ` (${w.login})` : ''}?`)) return;
    await api.invoke('hasla.usun', { id: w.id }).catch(() => false);
    haslaPokazane.delete(w.id);
    await wczytajHasla();
    render();
    toast('Hasło usunięte');
  }));
  const huw = document.getElementById('haslaUsunWszystkie');
  if (huw) huw.addEventListener('click', async () => {
    if (!confirm('Usunąć wszystkie zapisane hasła z tego komputera? Tego nie da się cofnąć.')) return;
    await api.invoke('hasla.usunWszystkie').catch(() => false);
    haslaPokazane.clear();
    await wczytajHasla();
    render();
    toast('Usunięto wszystkie hasła');
  });
  if (zgody === null && !zgodySzukam && !cfg.prywatne) {
    zgodySzukam = true;
    api.invoke('zgody.lista').catch(() => []).then((l) => { zgody = l || []; render(); });
  }
  page.querySelectorAll('[data-zgoda]').forEach((b) => b.addEventListener('click', async () => {
    const z = zgody && zgody[Number(b.dataset.zgoda)];
    if (!z) return;
    zgody = await api.invoke('zgody.usun', { klucz: z.klucz, rodzaj: z.rodzaj }).catch(() => zgody) || [];
    render();
    toast('Zgoda usunięta');
  }));
  const uz = document.getElementById('usunZgody');
  if (uz) uz.addEventListener('click', async () => {
    if (!confirm('Usunąć wszystkie zapamiętane zgody? Strony zapytają o nie ponownie.')) return;
    zgody = await api.invoke('zgody.usunWszystkie').catch(() => zgody) || [];
    render();
    toast('Usunięto wszystkie zgody');
  });
  document.getElementById('chooseDir').addEventListener('click', async () => {
    const dir = await api.invoke('downloads.chooseDir');
    if (dir) load();
  });
  document.getElementById('openData').addEventListener('click', () => api.send('app.openUserData'));
  document.getElementById('reset').addEventListener('click', async () => {
    if (!confirm('Przywrócić wszystkie ustawienia do domyślnych?')) return;
    cfg.values = await api.invoke('settings.reset');
    render();
    toast('Przywrócono ustawienia domyślne');
  });
  document.getElementById('clearData').addEventListener('click', clearDialog);
  refreshFilterInfo();
  document.getElementById('updateFilters').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    document.getElementById('filterInfo').textContent = 'pobieram najnowsze listy...';
    const result = await api.invoke('app.adblockUpdate');
    btn.disabled = false;
    if (result && result.ok) toast('Listy filtrów zaktualizowane');
    else toast(result && result.reason ? `Bez zmian: ${result.reason}` : 'Nie udało się pobrać list');
    refreshFilterInfo();
  });
  refreshSecurityInfo();
  refreshTabSleepInfo();
  refreshDefaultBrowserInfo();
  document.getElementById('setDefaultBrowser').addEventListener('click', () => api.send('app.setDefaultBrowser'));
  document.getElementById('updateSecurity').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    document.getElementById('securityInfo').textContent = 'pobieram najnowszą listę...';
    const result = await api.invoke('app.securityUpdate');
    btn.disabled = false;
    if (result && result.ok) toast('Lista złośliwych domen zaktualizowana');
    else toast(result && result.reason ? `Bez zmian: ${result.reason}` : 'Nie udało się pobrać listy');
    refreshSecurityInfo();
  });
}

async function refreshFilterInfo() {
  const node = document.getElementById('filterInfo');
  if (!node) return;
  const st = await api.invoke('app.adblockStatus').catch(() => null);
  if (!st) { node.textContent = 'brak informacji'; return; }
  if (!st.ready) { node.textContent = 'listy filtrów nie są wczytane'; return; }
  node.textContent = st.updatedAt
    ? `Ostatnia aktualizacja: ${new Date(st.updatedAt).toLocaleString('pl-PL')}. Listy odświeżają się same co kilka dni, nie trzeba do tego aktualizować przeglądarki.`
    : 'Używane są listy dołączone do programu. Odświeżą się same przy pierwszym połączeniu z internetem.';
}

async function refreshSecurityInfo() {
  const node = document.getElementById('securityInfo');
  if (!node) return;
  const st = await api.invoke('app.securityStatus').catch(() => null);
  if (!st) { node.textContent = 'brak informacji'; return; }
  if (!st.ready) { node.textContent = 'lista nie jest jeszcze wczytana - potrzebne połączenie z internetem'; return; }
  node.textContent = `${st.count.toLocaleString('pl-PL')} znanych niebezpiecznych domen (wirusy i wyłudzanie haseł). Ostatnia aktualizacja: ${new Date(st.updatedAt).toLocaleString('pl-PL')}. Lista odświeża się sama co kilka godzin.`;
}

async function refreshTabSleepInfo() {
  const node = document.getElementById('tabSleepInfo');
  if (!node) return;
  const st = await api.invoke('app.tabSleepStatus').catch(() => null);
  if (!st) { node.textContent = 'brak informacji'; return; }
  const progMin = Math.round(st.progMs / 60000);
  const wolnegoProc = Math.round(st.wolnaPamiecUlamek * 100);
  node.textContent = `${st.sleeping} z ${st.total} otwartych kart śpi teraz w tle. Obecny próg bezczynności: ${progMin} min (wolnej pamięci w systemie: ${wolnegoProc}%).`;
}

const SYSTEM = PLATFORMA === 'darwin' ? 'macOS' : (PLATFORMA === 'win32' ? 'Windows' : 'systemie');
async function refreshDefaultBrowserInfo() {
  const node = document.getElementById('defaultBrowserInfo');
  const card = document.getElementById('defaultBrowserCard');
  if (!node || !card) return;
  const st = await api.invoke('app.defaultBrowserStatus').catch(() => null);
  if (!st || !st.obslugiwane) { card.style.display = 'none'; return; }
  node.textContent = st.domyslna
    ? `Nazuna jest już domyślną przeglądarką w ${SYSTEM}.`
    : `Ten przycisk ustawia Nazunę jako domyślną przeglądarkę w ${SYSTEM}.`;
}

async function save(patch) {
  cfg.values = await api.invoke('settings.set', { patch });
  document.documentElement.dataset.accent = cfg.values.accent || 'violet';
  // Motyw odswieza pagekit po rozgloszeniu zmiany, zeby nie uzyc starej wartosci.
  render();
}

/* Probki kolorow zaleza od motywu, wiec przerysowujemy je dopiero gdy pagekit
   ustawi motyw. Nasluchiwanie samego rozgloszenia bylo za wczesne. */
/* Przy okazji pobieramy swieze wartosci: zmiana mogla przyjsc spoza tej
   karty (np. pasek zakladek ukryty z menu albo druga karta ustawien), a
   render() ze starym cfg cofalby przelaczniki do poprzedniego stanu. */
document.addEventListener('motyw:gotowy', async () => {
  if (!cfg || !cfg.values) return;
  cfg = await api.invoke('settings.get');
  document.documentElement.dataset.accent = cfg.values.accent || 'violet';
  if (podpis() !== podpisRysunku) render();
});

page.addEventListener('change', (e) => {
  const node = e.target.closest('[data-key]');
  if (!node) return;
  if (node.matches(POLE_TEKSTOWE)) { zapiszPoleZaChwile(node); zapiszPoleTeraz(); return; }
  const key = node.dataset.key;
  const value = node.type === 'checkbox' ? node.checked : node.value;
  save({ [key]: value });
});
page.addEventListener('keydown', (e) => {
  const node = e.target.closest(POLE_TEKSTOWE);
  if (node && e.key === 'Enter') { zapiszPoleZaChwile(node); zapiszPoleTeraz(); toast('Zapisano'); }
  // Ctrl+W i Alt+F4 obsluguje proces glowny i niszczy karte od razu, bez pagehide; sam
  // Ctrl lub Alt jeszcze tu dociera, wiec to ostatnia okazja na zapis tego, co czeka.
  if (node && (e.key === 'Control' || e.key === 'Alt')) zapiszPoleTeraz();
});
page.addEventListener('input', (e) => {
  const node = e.target.closest(POLE_TEKSTOWE);
  if (node) zapiszPoleZaChwile(node);
});

function clearDialog() {
  const wrap = document.createElement('div');
  wrap.className = 'ust-okno-tlo';
  wrap.innerHTML = `<div class="ust-okno">
    <h3 class="ust-okno-tytul">Wyczyść dane przeglądania</h3>
    ${[['history', 'Historia przeglądania'], ['cookies', 'Ciasteczka i dane logowania'], ['cache', 'Pamięć podręczna'], ['storage', 'Dane stron i magazyn lokalny'], ['downloads', 'Lista pobranych plików']]
      .map(([k, label]) => `<label class="ust-okno-opcja">
        <span class="switch"><input type="checkbox" data-clear="${k}" ${k === 'cache' || k === 'history' ? 'checked' : ''}><span class="track"></span><span class="thumb"></span></span>${label}</label>`).join('')}
    <div class="ust-okno-akcje">
      <button class="btn" data-cancel>Anuluj</button>
      <button class="btn danger" data-confirm>Wyczyść</button>
    </div></div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', async (e) => {
    if (e.target === wrap || e.target.closest('[data-cancel]')) return wrap.remove();
    if (e.target.closest('[data-confirm]')) {
      const opts = {};
      wrap.querySelectorAll('[data-clear]').forEach((c) => { opts[c.dataset.clear] = c.checked; });
      wrap.remove();
      await api.invoke('settings.clearData', opts);
      toast('Dane wyczyszczone');
    }
  });
}

async function load() {
  cfg = await api.invoke('settings.get');
  document.documentElement.dataset.accent = cfg.values.accent || 'violet';
  render();
}
load();
