'use strict';
/* Menedzer hasel na stronach: propozycja zapisania hasla po zalogowaniu,
   podpowiedzi zapisanych danych pod polem logowania i wypelnianie formularza.

   Strona internetowa nie ma dostepu do sejfu. Rozmawia z nim wylacznie nasz
   skrypt wstepny (preload/web.js), ktory dziala w osobnym swiecie i ktorego
   kod strony nie moze wywolac. Zasady po tej stronie:
   - adres, dla ktorego szukamy albo zapisujemy haslo, bierzemy zawsze z ramki,
     ktora wyslala wiadomosc, nigdy z tresci wiadomosci;
   - podpowiedzi sa rysowane przez pasek przegladarki, poza strona, i zawieraja
     same loginy. Haslo trafia do strony dopiero po wybraniu pozycji przez
     uzytkownika (albo samo, gdy wlaczy on wypelnianie bez pytania);
   - haslo jest wysylane tylko do ramki, ktora nadal jest pod tym samym
     adresem co w chwili pytania;
   - okno prywatne niczego nie zapisuje. */
const data = require('./data');
const hasla = require('./hasla');

const NIGDY = 'zapis-hasla';          // uprawnienie w sites.json: 'deny' = nie proponuj zapisu dla tej strony
const ZWLOKA_PYTANIA_MS = 1200;       // strona po logowaniu zwykle przechodzi dalej - pytamy po chwili
const LIMIT_CZEKANIA_MS = 8000;

// klucz -> { win, adres, host, login, haslo }: zgloszone logowania czekajace na odpowiedz
const doZapisania = new Map();
// okno -> { klucz, ramka, adres }: otwarta lista podpowiedzi
const podpowiedzi = new WeakMap();
let licznik = 0;

function zrodlo(ramka) {
  try {
    if (!ramka || ramka.isDestroyed()) return null;
    const u = new URL(ramka.url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return { adres: u.origin, host: u.host, glowna: !ramka.parent };
  } catch (_) { return null; }
}

/* Przelacznik z Ustawien; brak wartosci oznacza wartosc domyslna. */
function wlaczone(klucz, domyslnie) {
  const v = data.settings.get(klucz, domyslnie);
  return v === true || (v !== false && domyslnie === true);
}

/* -------------------------------------------------- zapis po zalogowaniu */

/** Skrypt wstepny zglasza wyslany formularz logowania. */
function zgloszenie(win, p, sender, ramka) {
  if (!win || win.isPrivate || !wlaczone('hasloZapis', true)) return;
  const z = zrodlo(ramka);
  if (!z || data.permissionFor(z.host, NIGDY) === 'deny') return;
  const login = typeof p.login === 'string' ? p.login.trim().slice(0, 512) : '';
  const haslo = typeof p.haslo === 'string' ? p.haslo : '';
  if (!haslo || haslo.length > 4096) return;
  if (!hasla.stan().dostepny) return;
  const zapisane = hasla.dlaStrony(z.adres);
  if (zapisane.some((w) => w.login === login && w.haslo === haslo)) return;   // juz to mamy
  const rodzaj = zapisane.some((w) => w.login === login) ? 'zmiana' : 'nowe';

  // Jedno pytanie na karte: nowe zgloszenie zastepuje poprzednie.
  for (const [k, d] of doZapisania) if (d.sender === sender) doZapisania.delete(k);
  const klucz = `haslo|${Date.now()}|${++licznik}`;
  doZapisania.set(klucz, { win, sender, adres: z.adres, host: z.host, login, haslo, rodzaj });

  const start = Date.now();
  const pokaz = () => {
    const d = doZapisania.get(klucz);
    if (!d || d.pokazane) return;
    try {
      if (sender.isDestroyed()) { doZapisania.delete(klucz); return; }
      if (sender.isLoading() && Date.now() - start < LIMIT_CZEKANIA_MS) { setTimeout(pokaz, 400); return; }
      const aktywna = win.activeTab && win.activeTab();
      if (!aktywna || aktywna.wc !== sender) { doZapisania.delete(klucz); return; }
      d.pokazane = true;
      win.pokazToast('haslo:pytanie', { klucz, host: d.host, login: d.login, rodzaj: d.rodzaj });
      /* Pytanie bez odpowiedzi nie trzyma hasla w pamieci bez konca:
         powiadomienie samo znika po pol minuty, tu zapas na kursor nad nim. */
      setTimeout(() => doZapisania.delete(klucz), 5 * 60 * 1000).unref();
      sender.once('destroyed', () => doZapisania.delete(klucz));
    } catch (_) { doZapisania.delete(klucz); }
  };
  setTimeout(pokaz, ZWLOKA_PYTANIA_MS);
}

/** Odpowiedz z powiadomienia: 'zapisz', 'nigdy' albo cokolwiek innego (nie teraz). */
function odpowiedz(win, p) {
  const klucz = String((p && p.klucz) || '');
  const d = doZapisania.get(klucz);
  if (!d || d.win !== win) return { ok: false };
  doZapisania.delete(klucz);
  if (p.wybor === 'zapisz') return hasla.dodaj({ adres: d.adres, login: d.login, haslo: d.haslo });
  if (p.wybor === 'nigdy') data.setPermission(d.host, NIGDY, 'deny');
  return { ok: true };
}

/* ------------------------------------------------------------ podpowiedzi */

/** Klikniecie w pole logowania: pokaz liste zapisanych loginow dla tej strony. */
function pole(win, p, sender, ramka) {
  if (!win || !wlaczone('hasloPodpowiedzi', true)) return;
  const z = zrodlo(ramka);
  if (!z) return;
  const aktywna = win.activeTab && win.activeTab();
  if (!aktywna || aktywna.wc !== sender) return;
  if (!hasla.stan().dostepny) return;
  const wpisy = hasla.dlaStrony(z.adres);
  if (!wpisy.length) return;
  const klucz = `podpowiedz|${Date.now()}|${++licznik}`;
  podpowiedzi.set(win, { klucz, ramka, adres: z.adres });
  // Polozenie pola znamy tylko dla glownej ramki; w ramce osadzonej lista staje pod paskiem adresu.
  let kotwica = null;
  const r = p && p.rect;
  if (z.glowna && r && [r.x, r.y, r.w, r.h].every((n) => Number.isFinite(n))) {
    let skala = 1;
    try { skala = sender.getZoomFactor() || 1; } catch (_) {}
    kotwica = { x: Math.round(r.x * skala), y: Math.round(r.y * skala) + win.chromeHeight(), w: Math.round(r.w * skala), h: Math.round(r.h * skala) };
  }
  win.openPopover('haslo-podpowiedz', {
    klucz, host: z.host, kotwica,
    pozycje: wpisy.map((w) => ({ id: w.id, login: w.login })).slice(0, 12)
  }, { bezFokusu: true });
}

/** Uzytkownik zaczal pisac albo opuscil pole: lista znika. */
function poleZamknij(win) {
  if (win && win.popover === 'haslo-podpowiedz') win.closePopover();
}

/** Wybrana pozycja z listy: wyslij login i haslo do ramki, ktora pytala. */
function wybor(win, p) {
  const stan = win && podpowiedzi.get(win);
  if (!stan || stan.klucz !== String((p && p.klucz) || '')) return;
  podpowiedzi.delete(win);
  const wpis = hasla.dlaStrony(stan.adres).find((w) => w.id === String(p.id || ''));
  const z = zrodlo(stan.ramka);
  // Ramka mogla w miedzyczasie przejsc pod inny adres - wtedy nic nie wysylamy.
  if (wpis && z && z.adres === stan.adres) {
    try { stan.ramka.send('hasla:wypelnij', { adres: stan.adres, login: wpis.login, haslo: wpis.haslo }); } catch (_) {}
  }
  if (win.popover === 'haslo-podpowiedz') win.closePopover();
}

/** Wypelnianie bez pytania (opcja w Ustawieniach): tylko glowna ramka i tylko
    gdy dla strony jest dokladnie jedno zapisane haslo. */
function sam(win, _p, sender, ramka) {
  if (!win || !wlaczone('hasloWypelniajSam', false) || !wlaczone('hasloPodpowiedzi', true)) return null;
  const z = zrodlo(ramka);
  if (!z || !z.glowna || !hasla.stan().dostepny) return null;
  const wpisy = hasla.dlaStrony(z.adres);
  if (wpisy.length !== 1) return null;
  return { adres: z.adres, login: wpisy[0].login, haslo: wpisy[0].haslo };
}

module.exports = { zgloszenie, odpowiedz, pole, poleZamknij, wybor, sam, NIGDY };
