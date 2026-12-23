const page = document.getElementById('page');
page.classList.add('ust-strona');
let cfg = null;

/* Dzialy ustawien: lista po lewej, tresc wybranego dzialu na srodku, tak jak w
   Firefoksie i Chrome. Wszystkie dzialy sa w dokumencie naraz, a widac jeden
   (reszta ma atrybut hidden) - przelaczenie nie przebudowuje strony.
   Wybrany dzial jest w adresie (nazuna://settings#wyglad), wiec odswiezenie
   strony i link do konkretnego dzialu trafiaja w to samo miejsce.
   Czwarte pole: dzialu nie ma w oknie prywatnym. */
const DZIALY = [
  ['ogolne', 'Ogólne', 'home'],
  ['wyglad', 'Wygląd', 'flower'],
  ['wyszukiwanie', 'Wyszukiwanie', 'search'],
  ['prywatnosc', 'Prywatność', 'shield'],
  ['bezpieczenstwo', 'Bezpieczeństwo', 'alert'],
  ['hasla', 'Hasła', 'lock', true],
  ['zgody', 'Zgody stron', 'check', true],
  ['zakladki', 'Zakładki', 'bookmark', true],
  ['skroty', 'Skróty klawiszowe', 'keyboard'],
  ['zaawansowane', 'Zaawansowane', 'code']
];

/* Skroty klawiszowe - lista do dzialu "Skroty klawiszowe". Kazdy wpis odpowiada
   obsludze w handleShortcut (main/window.js) albo w pasku (ui/shell.js); przy
   dodawaniu albo zmianie skrotu trzeba poprawic oba miejsca. " | " oddziela
   skroty zamienne, "+" klawisze wciskane razem. */
const SKROTY = [
  ['Karty i okna', 'window', [
    ['Nowa karta', 'Ctrl+T'],
    ['Zamknij kartę', 'Ctrl+W'],
    ['Otwórz ponownie zamkniętą kartę', 'Ctrl+Shift+T'],
    ['Następna karta', 'Ctrl+Tab'],
    ['Poprzednia karta', 'Ctrl+Shift+Tab'],
    ['Karta o danym numerze (od 1 do 8)', 'Ctrl+1 ... 8'],
    ['Ostatnia karta', 'Ctrl+9'],
    ['Wycisz albo włącz dźwięk karty', 'Ctrl+Shift+M'],
    ['Nowe okno', 'Ctrl+N'],
    ['Nowe okno prywatne', 'Ctrl+Shift+N']
  ]],
  ['Poruszanie się', 'forward', [
    ['Wstecz', 'Alt+Strzałka w lewo'],
    ['Dalej', 'Alt+Strzałka w prawo'],
    ['Odśwież stronę', 'F5 | Ctrl+R'],
    ['Odśwież z pominięciem pamięci podręcznej', 'Shift+F5 | Ctrl+Shift+R'],
    ['Strona startowa', 'Alt+Home'],
    ['Przejdź do paska adresu', 'Ctrl+L'],
    ['Zamknij okienko, pasek szukania albo pełny ekran strony', 'Esc']
  ]],
  ['Strona', 'file', [
    ['Znajdź na stronie', 'Ctrl+F | F3'],
    ['Następne i poprzednie wystąpienie (w pasku szukania)', 'Enter | Shift+Enter'],
    ['Powiększ', 'Ctrl+Plus'],
    ['Pomniejsz', 'Ctrl+Minus'],
    ['Rozmiar domyślny', 'Ctrl+0'],
    ['Pełny ekran', 'F11'],
    ['Drukuj', 'Ctrl+P'],
    ['Zrzut całej strony do pliku', 'Ctrl+Shift+S'],
    ['Obraz w obrazie (film w osobnym okienku)', 'Ctrl+Shift+]'],
    ['Tryb czytania', 'F9'],
    ['Narzędzia dewelopera', 'F12 | Ctrl+Shift+I']
  ]],
  ['Zakładki, historia i ustawienia', 'bookmark', [
    ['Dodaj stronę do zakładek albo ją z nich usuń', 'Ctrl+D'],
    ['Menedżer zakładek', 'Ctrl+Shift+O'],
    ['Historia', 'Ctrl+H'],
    ['Pobrane', 'Ctrl+J'],
    ['Ustawienia', 'Ctrl+, | Ctrl+Shift+Delete']
  ]],
  ['Mysz', 'pin', [
    ['Otwórz link w nowej karcie w tle', 'Środkowy przycisk na linku'],
    ['Zamknij kartę', 'Środkowy przycisk na karcie'],
    ['Wstecz i dalej', 'Boczne przyciski myszy']
  ]]
];
const NAZWY_KLAWISZY = { Plus: '+', Minus: '-' };
function klawisze(opis) {
  return opis.split(' | ').map((skrot) => (/ /.test(skrot) && !/\+/.test(skrot)
    ? `<kbd class="ust-opis-klawisza">${esc(skrot)}</kbd>`
    : skrot.split('+').map((k) => `<kbd>${esc(NAZWY_KLAWISZY[k] || k)}</kbd>`).join('<span class="ust-plus">+</span>')
  )).join('<span class="ust-lub">lub</span>');
}
function kartySkrotow() {
  return SKROTY.map(([tytul, ikona, lista]) => `<div class="card">
      ${naglowek(ikona, tytul)}
      ${lista.map(([co, jak]) => `<div class="row ust-skrot"><div class="body"><div class="title">${esc(co)}</div></div><div class="ctl ust-klawisze">${klawisze(jak)}</div></div>`).join('')}
    </div>`).join('');
}

/* Szukanie w Ustawieniach: przy wpisanym tekscie widac wszystkie dzialy naraz,
   a w nich tylko pasujace wiersze (tytul, opis albo naglowek karty). Litery z
   ogonkami sa porownywane jak bez nich, a dluzsze slowa bez koncowki, zeby
   odmiana nie przeszkadzala: "haslo" znajduje tez "hasła" i "hasłem". Kazde
   wpisane slowo musi wystapic. */
let ustFiltr = '';
const bezOgonkow = (s) => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function zastosujSzukanie() {
  const uklad = page.querySelector('.ust-uklad');
  if (!uklad) return;
  const szukane = bezOgonkow(ustFiltr.trim());
  uklad.classList.toggle('ust-szuka', !!szukane);
  page.querySelectorAll('.ust-ukryty').forEach((n) => n.classList.remove('ust-ukryty'));
  const brak = document.getElementById('ustBrakWynikow');
  if (!szukane) { if (brak) brak.hidden = true; pokazDzial(dzial, false); return; }
  const rdzenie = szukane.split(/\s+/).filter(Boolean)
    .map((w) => (!/^[a-z]+$/.test(w) ? w : (w.length >= 7 ? w.slice(0, -2) : (w.length >= 5 ? w.slice(0, -1) : w))));
  const trafia = (tekst) => { const t = bezOgonkow(tekst); return rdzenie.every((r) => t.includes(r)); };
  let trafien = 0;
  page.querySelectorAll('.ust-dzial').forEach((sekcja) => {
    let wSekcji = 0;
    sekcja.querySelectorAll('.card').forEach((karta) => {
      const tytul = karta.querySelector('h2');
      const calaKarta = !!tytul && trafia(tytul.textContent);
      let wKarcie = 0;
      karta.querySelectorAll('.row').forEach((wiersz) => {
        if (wiersz.hidden) return;   // schowany z innego powodu (np. motyw tylko w Klasycznym)
        const pasuje = calaKarta || trafia(wiersz.textContent);
        wiersz.classList.toggle('ust-ukryty', !pasuje);
        if (pasuje) wKarcie++;
      });
      karta.classList.toggle('ust-ukryty', !wKarcie);
      wSekcji += wKarcie;
    });
    sekcja.hidden = !wSekcji;
    trafien += wSekcji;
  });
  if (brak) brak.hidden = trafien > 0;
}
function dzialy() { return DZIALY.filter((d) => !(d[3] && cfg && cfg.prywatne)); }
function dzialZAdresu() {
  let h = '';
  try { h = decodeURIComponent(location.hash.slice(1)); } catch (_) {}
  return dzialy().some((d) => d[0] === h) ? h : 'ogolne';
}
let dzial = 'ogolne';

function pokazDzial(id, doAdresu) {
  dzial = dzialy().some((d) => d[0] === id) ? id : 'ogolne';
  page.querySelectorAll('.ust-dzial').forEach((s) => { s.hidden = s.dataset.dzial !== dzial; });
  page.querySelectorAll('.ust-poz[data-dzial]').forEach((b) => {
    const wybrana = b.dataset.dzial === dzial;
    b.classList.toggle('wybrana', wybrana);
    if (wybrana) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  // replaceState, nie zwykla zmiana hasha: przycisk Wstecz ma wyjsc z Ustawien,
  // a nie cofac po kolei wszystkie klikniete dzialy.
  if (doAdresu && location.hash.slice(1) !== dzial) history.replaceState(null, '', `#${dzial}`);
}
window.addEventListener('hashchange', () => pokazDzial(dzialZAdresu(), false));

function nawigacja() {
  return `<nav class="ust-nav" aria-label="Działy ustawień">
    <input class="field ust-szukaj" id="ustSzukaj" placeholder="Szukaj w ustawieniach" aria-label="Szukaj w ustawieniach" value="${esc(ustFiltr)}" spellcheck="false">
    ${dzialy().map(([id, nazwa, ikona]) => `<button class="ust-poz${id === dzial ? ' wybrana' : ''}" data-dzial="${id}"${id === dzial ? ' aria-current="page"' : ''}>${iconSvg(ikona)}<span>${esc(nazwa)}</span></button>`).join('')}
    <div class="ust-nav-kreska"></div>
    <button class="ust-poz ust-poz-link" data-idz="nazuna://extensions">${iconSvg('puzzle')}<span>Rozszerzenia</span></button>
    <button class="ust-poz ust-poz-link" data-idz="nazuna://about">${iconSvg('info')}<span>O Nazunie</span></button>
  </nav>`;
}
function sekcja(id, tresc) {
  if (!dzialy().some((d) => d[0] === id)) return '';
  // Nazwa dzialu jest widoczna tylko w wynikach szukania (styl w settings.html).
  const nazwa = (DZIALY.find((d) => d[0] === id) || [])[1] || '';
  return `<section class="ust-dzial" data-dzial="${id}"${id === dzial ? '' : ' hidden'}><h3 class="ust-dzial-nazwa">${esc(nazwa)}</h3>${tresc}</section>`;
}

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

/* Menedzer hasel: w Ustawieniach sa tylko przelaczniki i liczba zapisanych
   hasel. Lista, dodawanie, pliki i usuwanie sa na osobnej stronie
   nazuna://hasla, tak jak w innych przegladarkach. */
let haslaStan = null;
let haslaSzukam = false;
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
  else srodek = `
      ${toggleRow('hasloZapis', 'Proponuj zapisywanie haseł', 'Po zalogowaniu na stronie Nazuna zapyta w rogu okna, czy zapisać hasło. W oknie prywatnym nie pyta')}
      ${toggleRow('hasloPodpowiedzi', 'Podpowiadaj zapisane hasła', 'Po kliknięciu w pole logowania pod polem pojawia się lista zapisanych kont dla tej strony. Dane trafiają na stronę dopiero po wybraniu konta')}
      ${cfg.values.hasloPodpowiedzi !== false ? toggleRow('hasloWypelniajSam', 'Wypełniaj sam, bez pytania', 'Gdy dla strony jest zapisane jedno konto, login i hasło wpisują się od razu po otwarciu strony. Wygodniejsze, ale mniej bezpieczne: strona dostaje dane bez Twojego kliknięcia') : ''}
      <div class="row">
        <div class="body"><div class="title">Zapisane hasła</div><div class="sub">${haslaStan.liczba ? haslaSlownie(haslaStan.liczba) : 'Nie ma jeszcze żadnego zapisanego hasła'}. Lista, dodawanie, przenoszenie do pliku i usuwanie są na osobnej stronie</div></div>
        <div class="ctl"><button class="btn" id="haslaOtworz">Zarządzaj hasłami</button></div>
      </div>`;
  return `<div class="card" id="kartaHasel">
      ${naglowek('lock', 'Hasła')}
      ${srodek}
      <div class="hint">Hasła są zapisane tylko na tym komputerze, zaszyfrowane, z kluczem pilnowanym przez system dla Twojego konta. Nazuna nie ma konta ani synchronizacji i nigdzie ich nie wysyła.</div>
    </div>`;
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
  'zapis-hasla': 'Propozycja zapisania hasła',
  autoplay: 'Autoodtwarzanie z dźwiękiem'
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
  if (!document.hidden && cfg && !cfg.prywatne && haslaStan) api.invoke('hasla.stan').then((st) => { if (st && st.liczba !== haslaStan.liczba) { haslaStan = st; render(); } }).catch(() => {});
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !cfg || cfg.prywatne || zgody === null) return;
  api.invoke('zgody.lista').then((l) => {
    if (JSON.stringify(l || []) === JSON.stringify(zgody)) return;
    zgody = l || []; render();
  }).catch(() => {});
});
/* Lista zgod moze urosnac, dlatego ma wlasny dzial, wyszukiwanie i podsumowanie
   z przyciskiem "Usun wszystkie" na gorze, a nie pod ostatnim wierszem. */
let zgodyFiltr = '';
function wierszeZgod() {
  if (zgody === null) return '<div class="row"><div class="body"><div class="sub">Wczytuję...</div></div></div>';
  if (!zgody.length) return '<div class="row"><div class="body"><div class="title">Brak zapamiętanych zgód</div><div class="sub">Pojawią się tutaj, gdy przy pytaniu strony zostanie zaznaczone zapamiętanie wyboru</div></div></div>';
  const szukane = zgodyFiltr.trim().toLowerCase();
  const pasujace = zgody.map((z, nr) => ({ z, nr, o: opisZgody(z) }))
    .filter(({ o }) => !szukane || o.strona.toLowerCase().includes(szukane) || o.tekst.toLowerCase().includes(szukane));
  if (!pasujace.length) return '<div class="row"><div class="body"><div class="sub">Żadna zapamiętana zgoda nie pasuje do wpisanego tekstu</div></div></div>';
  return pasujace.map(({ z, nr, o }) => `<div class="row">
      <div class="body"><div class="title">${esc(o.strona)}</div><div class="sub">${esc(o.tekst)} · <b>${z.wartosc === 'allow' ? 'dozwolone' : 'zablokowane'}</b></div></div>
      <div class="ctl"><button class="btn" data-zgoda="${nr}">Usuń</button></div>
    </div>`).join('');
}
function kartaZgod() {
  if (cfg.prywatne) return '';
  const ile = zgody ? zgody.length : 0;
  return `<div class="card" id="kartaZgod">
      ${naglowek('check', 'Zapamiętane zgody stron')}
      <div class="row">
        <div class="body"><div class="title">Zapisanych wyborów: ${ile}</div><div class="sub">Wybory zapamiętane przy pytaniach stron: kamera, powiadomienia, lokalizacja, sieć lokalna, otwieranie programów, wejście mimo błędu certyfikatu. Po usunięciu strona zapyta ponownie</div></div>
        <div class="ctl"><button class="btn danger" id="usunZgody" ${ile ? '' : 'disabled'}>Usuń wszystkie</button></div>
      </div>
      ${ile ? `<div class="row ust-zgody-szukaj"><div class="ctl"><input class="field" id="zgodySzukaj" placeholder="Szukaj strony albo rodzaju zgody" aria-label="Szukaj w zapamiętanych zgodach" value="${esc(zgodyFiltr)}" spellcheck="false"></div></div>` : ''}
      <div id="zgodyLista">${wierszeZgod()}</div>
    </div>`;
}

function render() {
  const v = cfg.values;
  // Przerysowanie (np. zmiana motywu systemu) nie moze skasowac tekstu, ktory ktos wlasnie pisze.
  const akt = document.activeElement;
  const pisane = akt && akt.matches(POLE_TEKSTOWE)
    ? { key: akt.dataset.key, value: akt.value, start: akt.selectionStart, end: akt.selectionEnd }
    : null;
  // To samo dla pola wyszukiwania zgod.
  const szukalem = akt && (akt.id === 'zgodySzukaj' || akt.id === 'ustSzukaj') ? { id: akt.id, start: akt.selectionStart, end: akt.selectionEnd } : null;
  const lista = (opcje, wybrana) => opcje.map(([wartosc, nazwa]) => `<option value="${wartosc}" ${wybrana === wartosc ? 'selected' : ''}>${esc(nazwa)}</option>`).join('');
  const pora = (klucz) => (v[klucz] === 'dzien' || v[klucz] === 'noc' ? v[klucz] : 'auto');
  const PORY = [['auto', 'Automatycznie'], ['dzien', 'Dzień'], ['noc', 'Noc']];
  const wygladMgla = v.wyglad !== 'klasyczny' && v.wyglad !== 'washi' && v.wyglad !== 'engawa' && v.wyglad !== 'satoyama' && v.wyglad !== 'ginsekai';

  const ogolne = `
    <div class="card" id="defaultBrowserCard">
      ${naglowek('globe', 'Domyślna przeglądarka')}
      <div class="row">
        <div class="body"><div class="title">Otwieranie linków z innych programów</div><div class="sub" id="defaultBrowserInfo">sprawdzam...</div></div>
        <div class="ctl"><button class="btn" id="setDefaultBrowser">Ustaw jako domyślną</button></div>
      </div>
    </div>
    <div class="card">
      ${naglowek('home', 'Uruchamianie')}
      <div class="row">
        <div class="body"><div class="title">Po uruchomieniu</div><div class="sub">Co ma się otworzyć przy starcie przeglądarki</div></div>
        <div class="ctl"><select class="field" data-key="startup" style="width:200px">
          ${lista([['newtab', 'Nowa karta'], ['homepage', 'Strona startowa'], ['restore', 'Karty z poprzedniej sesji']], v.startup)}
        </select></div>
      </div>
      <div class="row">
        <div class="body"><div class="title">Strona startowa</div><div class="sub">Otwierana przyciskiem domku</div></div>
        <div class="ctl"><input class="field" data-key="homepage" value="${esc(v.homepage)}" style="width:280px" spellcheck="false"></div>
      </div>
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
      ${naglowek('file', 'Pisanie')}
      ${toggleRow('spellcheckEnabled', 'Sprawdzanie pisowni', 'Podkreśla literówki w polach tekstowych. Domyślnie wyłączone - każda otwarta karta trzyma wtedy własny słownik w pamięci. Zmiana działa od nowej karty')}
    </div>`;

  const wyglad = `
    <div class="card">
      ${naglowek('flower', 'Wygląd')}
      <div class="row">
        <div class="body"><div class="title">Wygląd przeglądarki</div>
          <div class="sub">Lawendowa mgła to nowy wygląd Nazuny, Washi to japoński ogród sakury za dnia i nocą, Engawa to ogród widziany z werandy, też za dnia i nocą. Satoyama to wioska pod górą Fuji: dzień i wieczorny festyn. Ginsekai to zimowa stacja i pociąg w zaśnieżonej dolinie, za dnia i nocą. Klasyczny to wygląd sprzed zmiany</div></div>
        <div class="ctl"><select class="field" data-key="wyglad" style="width:170px">
          ${lista([['mgla', 'Lawendowa mgła'], ['washi', 'Washi'], ['engawa', 'Engawa'], ['satoyama', 'Satoyama'], ['ginsekai', 'Ginsekai'], ['klasyczny', 'Klasyczny']], wygladMgla ? 'mgla' : v.wyglad)}
        </select></div>
      </div>
      ${v.wyglad === 'washi' ? `<div class="row">
        <div class="body"><div class="title">Pora Washi</div><div class="sub">Dzień to jasny papier, noc to czerń ze świecącą sakurą. Automatycznie przełącza się razem ze słońcem i księżycem na pasku</div></div>
        <div class="ctl"><select class="field" data-key="washiTryb" style="width:170px">${lista(PORY, pora('washiTryb'))}</select></div>
      </div>` : ''}
      ${v.wyglad === 'satoyama' ? `<div class="row">
        <div class="body"><div class="title">Pora Satoyamy</div><div class="sub">Dzień to wioska w słońcu, noc to wieczorny festyn z lampionami. Automatycznie przełącza się razem ze słońcem i księżycem na pasku</div></div>
        <div class="ctl"><select class="field" data-key="satoyamaTryb" style="width:170px">${lista(PORY, pora('satoyamaTryb'))}</select></div>
      </div>` : ''}
      ${v.wyglad === 'ginsekai' ? `<div class="row">
        <div class="body"><div class="title">Pora Ginsekai</div><div class="sub">Dzień to zaśnieżona dolina w słońcu, noc to stacja w świetle lampy i pociąg z oświetlonymi oknami. Automatycznie przełącza się razem ze słońcem i księżycem na pasku</div></div>
        <div class="ctl"><select class="field" data-key="ginsekaiTryb" style="width:170px">${lista(PORY, pora('ginsekaiTryb'))}</select></div>
      </div>` : ''}
      ${v.wyglad === 'engawa' ? `<div class="row">
        <div class="body"><div class="title">Pora Engawy</div><div class="sub">Dzień to ogród w słońcu, noc to ogród przy księżycu. Automatycznie przełącza się razem ze słońcem i księżycem na pasku</div></div>
        <div class="ctl"><select class="field" data-key="engawaTryb" style="width:170px">${lista(PORY, pora('engawaTryb'))}</select></div>
      </div>` : ''}
      ${wygladMgla ? `<div class="row">
        <div class="body"><div class="title">Kolory tła</div><div class="sub">Miękkie plamy koloru za paskiem i na nowej karcie</div></div>
        <div class="ctl">${KOLORY_MGLY.map(([id, nazwa, kolor]) => `
          <button class="accent-dot ust-mgla-kolor${(v.mglaKolory || 'lawenda') === id ? ' wybrana' : ''}" data-mgla-kolory="${id}" title="${nazwa}" aria-label="${nazwa}" aria-pressed="${(v.mglaKolory || 'lawenda') === id}" style="--kolor:${kolor}"></button>`).join('')}
        </div>
      </div>` : ''}
      <div class="row" ${v.wyglad !== 'klasyczny' ? 'hidden' : ''}>
        <div class="body"><div class="title">Motyw</div>
          <div class="sub">Jasny ma osobno dobrane kolory, nie jest odwróconym ciemnym</div></div>
        <div class="ctl"><select class="field" data-key="theme" style="width:170px">
          ${lista([['dark', 'Ciemny'], ['light', 'Jasny'], ['system', 'Jak w systemie']], v.theme === 'light' || v.theme === 'system' ? v.theme : 'dark')}
        </select></div>
      </div>
      <!-- Wybor "Kolor akcentu" usuniety (decyzja uzytkownika 2026-11-09): kazdy wyglad
           ma swoj staly charakter; akcent to zawsze domyslny akcent danego wygladu. -->
      ${toggleRow('siteAccentEnabled', 'Kolor dopasowany do strony', 'Pasek Nazuny lekko przebarwia się na kolor wyliczony z ikonki aktywnej strony, zamiast trzymać cały czas jeden stały akcent')}
      ${toggleRow('showBookmarksBar', 'Pasek zakładek', 'Widoczny pod paskiem adresu')}
    </div>
    <div class="card">
      ${naglowek('globe', 'Strony')}
      <div class="row">
        <div class="body"><div class="title">Wygląd stron</div>
          <div class="sub">Strony, które mają ciemny tryb, przełączą się same. Szybko zmienisz to też przyciskiem słońca i księżyca na pasku</div></div>
        <div class="ctl"><select class="field" data-key="motywStron" style="width:170px">
          ${lista([['system', JAK_W_SYSTEMIE], ['light', 'Jasne'], ['dark', 'Ciemne']], v.motywStron === 'light' || v.motywStron === 'dark' ? v.motywStron : 'system')}
        </select></div>
      </div>
    </div>
    <div class="card">
      ${naglowek('star', 'Ekran powitalny')}
      ${toggleRow('pokazujPowitanie', 'Ekran powitalny przy każdym starcie', 'Kreator z wyborem wyglądu i kolorów pokazuje się przy każdym uruchomieniu Nazuny')}
      <div class="row">
        <div class="body"><div class="title">Ekran powitalny</div><div class="sub">Otwórz kreator teraz, w nowej karcie</div></div>
        <div class="ctl"><button class="btn" id="pokazPowitanie">Pokaż powitanie</button></div>
      </div>
    </div>`;

  const wyszukiwanie = `
    <div class="card">
      ${naglowek('search', 'Wyszukiwanie')}
      <div class="row">
        <div class="body"><div class="title">Wyszukiwarka</div><div class="sub">Używana w pasku adresu i na nowej karcie</div></div>
        <div class="ctl"><select class="field" data-key="searchEngine" style="width:180px">
          ${lista(Object.entries(cfg.engines).map(([k, e]) => [k, e.name]), v.searchEngine)}
        </select></div>
      </div>
      ${toggleRow('showSuggestions', 'Podpowiedzi wyszukiwania', 'Pobiera propozycje z wyszukiwarki podczas pisania w pasku adresu')}
    </div>`;

  const prywatnosc = `
    <div class="card">
      ${naglowek('shield', 'Blokowanie treści')}
      ${toggleRow('adblockEnabled', 'Bloker reklam i skryptów śledzących', 'Wbudowany, działa bez rozszerzeń. Pojedyncze strony można wyłączyć tarczą w pasku adresu')}
      <div class="row">
        <div class="body"><div class="title">Siła blokowania</div>
          <div class="sub">Bezpieczne blokuje reklamy i śledzenie na poziomie sieci, nie ruszając kodu stron. Agresywne dokłada skrypty wycinające reklamy z wnętrza odtwarzaczy, ale potrafi popsuć YouTube i inne serwisy wideo</div></div>
        <div class="ctl"><select class="field" data-key="adblockMode" style="width:170px">
          ${lista([['safe', 'Bezpieczne'], ['aggressive', 'Agresywne']], v.adblockMode === 'aggressive' ? 'aggressive' : 'safe')}
        </select></div>
      </div>
      <div class="row">
        <div class="body"><div class="title">Listy filtrów</div><div class="sub" id="filterInfo">sprawdzam...</div></div>
        <div class="ctl"><button class="btn" id="updateFilters">Zaktualizuj teraz</button></div>
      </div>
      ${toggleRow('slojkiCiasteczek', 'Osobne ciasteczka dla każdej strony', 'Jak w Firefoksie: osadzone elementy (przyciski Facebooka, reklamy, odtwarzacze) dostają osobne ciasteczka na każdej stronie, więc nie śledzą Cię między stronami. Zmiana działa po ponownym uruchomieniu Nazuny')}
      ${toggleRow('doNotTrack', 'Wysyłaj nagłówek Do Not Track', 'Prośba, żeby strony nie śledziły. Nie każda ja uszanuje')}
    </div>
    <div class="card">
      ${naglowek('play', 'Autoodtwarzanie')}
      ${toggleRow('blokadaAutoodtwarzania', 'Blokuj autoodtwarzanie z dźwiękiem', 'Filmy i nagrania z dźwiękiem nie ruszają same, dopóki czegoś nie klikniesz na stronie. Te bez dźwięku działają jak dotąd. Gdy coś zostanie zatrzymane, w pasku adresu pojawia się przycisk, którym można pozwolić tej jednej stronie; wyjątki są potem w dziale Zgody stron. Zmiana działa od nowej karty')}
    </div>
    <div class="card">
      ${naglowek('lock', 'Domykanie przecieków')}
      ${toggleRow('webrtcLeakProtection', 'Ukryj lokalny adres IP w WebRTC', 'Strony potrafią wyciągnąć adres IP z Twojej sieci domowej czy firmowej samą próbą połączenia peer-to-peer, nawet bez pytania o kamerę czy mikrofon. Prawdziwe połączenia (np. rozmowa wideo) dalej działają')}
      <div class="row">
        <div class="body"><div class="title">DNS przez HTTPS</div><div class="sub">Szyfruje zapytania "jaki adres ma ta domena", żeby dostawca internetu nie widział listy stron, które odwiedzasz. "Wyłączony" zostawia to systemowi tak jak dziś</div></div>
        <div class="ctl"><select class="field" data-key="secureDns" style="width:170px">
          ${lista([['off', 'Wyłączony'], ['cloudflare', 'Cloudflare'], ['google', 'Google'], ['quad9', 'Quad9']], ['off', 'google', 'quad9'].includes(v.secureDns) ? v.secureDns : 'cloudflare')}
        </select></div>
      </div>
      ${toggleRow('fingerprintProtection', 'Utrudnianie rozpoznawania po odcisku przeglądarki', 'Lekko zaburza odczyt z canvasu, karty graficznej (WebGL) i Web Audio - trzy klasyczne sposoby na rozpoznanie jednego urządzenia bez ciasteczek. Ten sam, spójny wynik wraca za każdym razem na tej samej stronie, więc zwykłe strony działają normalnie; między różnymi stronami wynik już się różni, co utrudnia łączenie wizyt w jedną osobę. Zmiana działa od nowej karty')}
    </div>
    <div class="card">
      ${naglowek('trash', 'Dane przeglądania')}
      <div class="row">
        <div class="body"><div class="title">Wyczyść dane przeglądania</div><div class="sub">Historia, ciasteczka, pamięć podręczna i dane stron</div></div>
        <div class="ctl"><button class="btn danger" id="clearData">Wyczyść...</button></div>
      </div>
    </div>`;

  const bezpieczenstwo = `
    <div class="card">
      ${naglowek('alert', 'Bezpieczeństwo')}
      ${toggleRow('ochronaSieciLokalnej', 'Ochrona sieci lokalnej', 'Strona z internetu musi zapytać o zgodę, zanim połączy się z urządzeniami w Twojej sieci domowej (router, drukarka) albo z programami na tym komputerze')}
      ${toggleRow('securityWarningsEnabled', 'Ostrzeżenia o niebezpiecznych stronach', 'Blokuje znane strony z wirusami i oszustwa wyłudzające hasła oraz ostrzega przed połączeniem bez szyfrowania (http). Wyłączenie usuwa też etykietę "Niezabezpieczona" w pasku adresu')}
      <div class="row">
        <div class="body"><div class="title">Lista złośliwych domen</div><div class="sub" id="securityInfo">sprawdzam...</div></div>
        <div class="ctl"><button class="btn" id="updateSecurity">Zaktualizuj teraz</button></div>
      </div>
      ${toggleRow('passkeys', 'Klucze dostępu (passkeys)', 'Logowanie odciskiem palca, PIN-em albo kodem z telefonu, zamiast hasła. Przy kilku kontach na jednym kluczu Nazuna pokaże listę do wyboru. Gdy wyłączone, strony od razu pokazują pole na hasło. Zmiana działa od nowej karty')}
    </div>`;

  const zaawansowane = `
    <div class="card">
      ${naglowek('code', 'Wydajność')}
      ${toggleRow('hardwareAcceleration', 'Przyspieszenie sprzętowe', 'Renderowanie grafiki przez kartę graficzną. Zmiana zadziała po ponownym uruchomieniu')}
      ${toggleRow('tabSleepEnabled', 'Usypianie nieużywanych kart', 'Karta w tle, z której jakiś czas nie korzystasz, zwalnia zajmowaną przez siebie pamięć - wraca do życia (z krótkim przeładowaniem) w chwili, gdy znów w nią klikniesz. Czas bezczynności potrzebny do uśpienia sam się skraca, gdy w systemie robi się mało wolnej pamięci, i wydłuża, gdy jest jej pod dostatkiem - tak samo jak Oszczędzanie pamięci w Chrome. Pojedynczą kartę można też uśpić ręcznie albo trwale z tego wyłączyć prawym przyciskiem na karcie')}
      <div class="row">
        <div class="body"><div class="title">Stan usypiania</div><div class="sub" id="tabSleepInfo">sprawdzam...</div></div>
      </div>
      ${toggleRow('tabPrewarmEnabled', 'Szybsze otwieranie nowej karty', 'Trzyma w tle jedną gotową kartę, żeby kliknięcie "+" nie czekało na uruchomienie nowego procesu. Zajmuje trochę więcej pamięci - jedną dodatkową kartę na każde otwarte okno')}
    </div>
    <div class="card">
      ${naglowek('puzzle', 'Rozszerzenia')}
      ${toggleRow('extensionsEnabled', 'Rozszerzenia', 'Wyłączenie odłącza wszystkie naraz, bez usuwania')}
    </div>
    <div class="card">
      ${naglowek('folder', 'Dane programu')}
      <div class="row">
        <div class="body"><div class="title">Folder z danymi przeglądarki</div><div class="sub">Profil, zakładki, historia i rozszerzenia</div></div>
        <div class="ctl"><button class="btn" id="openData">Otwórz folder</button></div>
      </div>
      <div class="row">
        <div class="body"><div class="title">Przywróć ustawienia domyślne</div><div class="sub">Nie usuwa zakładek ani historii</div></div>
        <div class="ctl"><button class="btn danger" id="reset">Przywróć</button></div>
      </div>
    </div>`;

  page.innerHTML = head('Ustawienia', 'settings') + `<div class="ust-uklad">
    ${nawigacja()}
    <div class="ust-tresc">
      ${sekcja('ogolne', ogolne)}
      ${sekcja('wyglad', wyglad)}
      ${sekcja('wyszukiwanie', wyszukiwanie)}
      ${sekcja('prywatnosc', prywatnosc)}
      ${sekcja('bezpieczenstwo', bezpieczenstwo)}
      ${sekcja('hasla', kartaHasel())}
      ${sekcja('zgody', kartaZgod())}
      ${sekcja('zakladki', kartaImportu())}
      ${sekcja('skroty', kartySkrotow())}
      ${sekcja('zaawansowane', zaawansowane)}
      <div class="card" id="ustBrakWynikow" hidden><div class="row"><div class="body"><div class="title">Nic nie znaleziono</div><div class="sub">Żadne ustawienie nie pasuje do wpisanego tekstu</div></div></div></div>
    </div>
  </div>`;

  podpisRysunku = podpis();
  const pole = pisane && page.querySelector(`input[data-key="${pisane.key}"]`);
  if (pole) {
    pole.value = pisane.value;
    pole.focus();
    pole.setSelectionRange(pisane.start, pisane.end);
  }
  if (ustFiltr) zastosujSzukanie();
  const szukaj = szukalem && document.getElementById(szukalem.id);
  if (szukaj) { szukaj.focus(); try { szukaj.setSelectionRange(szukalem.start, szukalem.end); } catch (_) {} }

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
    api.invoke('hasla.stan').catch(() => null).then((st) => { haslaStan = st || { dostepny: false, powod: 'Nie udało się otworzyć sejfu.', liczba: 0 }; render(); });
  }
  const ho = document.getElementById('haslaOtworz');
  if (ho) ho.addEventListener('click', () => api.send('tab.new', { url: 'nazuna://hasla' }));
  if (zgody === null && !zgodySzukam && !cfg.prywatne) {
    zgodySzukam = true;
    api.invoke('zgody.lista').catch(() => []).then((l) => { zgody = l || []; render(); });
  }
  const uz = document.getElementById('usunZgody');
  if (uz) uz.addEventListener('click', async () => {
    if (!confirm('Usunąć wszystkie zapamiętane zgody? Strony zapytają o nie ponownie.')) return;
    zgody = await api.invoke('zgody.usunWszystkie').catch(() => zgody) || [];
    zgodyFiltr = '';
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

page.addEventListener('click', async (e) => {
  const poz = e.target.closest('.ust-poz');
  if (poz && poz.dataset.dzial) {
    // Wybranie dzialu konczy szukanie.
    if (ustFiltr) { ustFiltr = ''; const pole = document.getElementById('ustSzukaj'); if (pole) pole.value = ''; zastosujSzukanie(); }
    pokazDzial(poz.dataset.dzial, true); window.scrollTo(0, 0); return;
  }
  if (poz && poz.dataset.idz) { api.send('tab.new', { url: poz.dataset.idz }); return; }
  const usun = e.target.closest('[data-zgoda]');
  if (usun) {
    const z = zgody && zgody[Number(usun.dataset.zgoda)];
    if (!z) return;
    zgody = await api.invoke('zgody.usun', { klucz: z.klucz, rodzaj: z.rodzaj }).catch(() => zgody) || [];
    render();
    toast('Zgoda usunięta');
  }
});
// Strzalki w gore i w dol chodza po dzialach, jak po liscie.
page.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const poz = e.target.closest('.ust-poz');
  if (!poz) return;
  const wszystkie = [...page.querySelectorAll('.ust-poz')];
  const nastepna = wszystkie[wszystkie.indexOf(poz) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (!nastepna) return;
  e.preventDefault();
  nastepna.focus();
  if (nastepna.dataset.dzial) pokazDzial(nastepna.dataset.dzial, true);
});
// Wyszukiwanie zgod przerysowuje sama liste, zeby pole nie tracilo kursora.
page.addEventListener('input', (e) => {
  if (e.target.id !== 'ustSzukaj') return;
  ustFiltr = e.target.value;
  zastosujSzukanie();
  window.scrollTo(0, 0);
});
page.addEventListener('keydown', (e) => {
  if (e.target.id !== 'ustSzukaj' || e.key !== 'Escape' || !ustFiltr) return;
  ustFiltr = ''; e.target.value = ''; zastosujSzukanie();
});
page.addEventListener('input', (e) => {
  if (e.target.id !== 'zgodySzukaj') return;
  zgodyFiltr = e.target.value;
  const lista = document.getElementById('zgodyLista');
  if (lista) lista.innerHTML = wierszeZgod();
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
  dzial = dzialZAdresu();
  render();
}
load();
