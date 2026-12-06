'use strict';
/* Wyjatki od bledow certyfikatu: wejscie na strone mimo bledu, tak jak w
   Chrome i Firefoksie.

   Router, drukarka czy dysk sieciowy prawie zawsze ma certyfikat wystawiony
   przez samego siebie, bo dla adresu w sieci domowej nikt nie wystawi
   zaufanego. Chromium odrzuca takie polaczenie i bez tego modulu strona
   bledu byla slepa uliczka: do panelu routera nie dalo sie wejsc wcale.
   Wyjatek jest dostepny takze dla stron z internetu; decyzje i ryzyko bierze
   na siebie uzytkownik, a strona bledu ostrzega tam mocniej.

   Zasady:
   - wyjatek powstaje tylko po swiadomym kliknieciu na stronie bledu;
   - wyjatek dotyczy pary adres (host i port) + odcisk konkretnego
     certyfikatu, wiec podmieniony certyfikat znow zatrzyma polaczenie;
   - "tym razem": wyjatek jest tylko w pamieci, do zamkniecia Nazuny;
   - "zapamietaj": wyjatek trafia do zapisanych zgod stron (sites.json) i
     mozna go usunac w Ustawieniach. Okno prywatne niczego nie zapisuje. */
const data = require('./data');
const { lokalnyHost } = require('./siecLokalna');

// adres (host:port) -> odcisk certyfikatu, ktory Chromium ostatnio odrzucil
const odrzucone = new Map();
// adres (host:port) -> odcisk certyfikatu zaakceptowanego na czas tego uruchomienia
const zaufane = new Map();
// adresy, dla ktorych wyjatek zostal w tym uruchomieniu faktycznie uzyty
const uzyte = new Set();
const LIMIT = 200;

function adres(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'wss:') return null;
    return { klucz: u.host.toLowerCase(), host: u.hostname };
  } catch (_) { return null; }
}

function init(app) {
  app.on('certificate-error', (event, _wc, url, _blad, certyfikat, callback) => {
    const a = adres(url);
    const odcisk = certyfikat && certyfikat.fingerprint;
    if (!a || !odcisk) return;
    if (zaufane.get(a.klucz) === odcisk || data.certyfikatZapamietany(a.klucz) === odcisk) {
      uzyte.add(a.klucz);
      event.preventDefault();
      callback(true);
      return;
    }
    if (odrzucone.size >= LIMIT) odrzucone.delete(odrzucone.keys().next().value);
    odrzucone.set(a.klucz, odcisk);
  });
}

/** Czy dla tego adresu jest odrzucony certyfikat, dla ktorego mozna zrobic wyjatek. */
function mozna(url) {
  const a = adres(url);
  return !!(a && odrzucone.has(a.klucz));
}

/** Czy adres nalezy do sieci lokalnej (strona bledu ma wtedy lagodniejszy opis). */
function lokalny(url) {
  const a = adres(url);
  return !!(a && lokalnyHost(a.host));
}

/** Zapamietuje zgode uzytkownika: na to uruchomienie albo na stale.
    Zwraca false, gdy adres sie nie kwalifikuje. */
function zaufaj(url, naStale) {
  if (!mozna(url)) return false;
  const a = adres(url);
  const odcisk = odrzucone.get(a.klucz);
  zaufane.set(a.klucz, odcisk);
  if (naStale) data.zapamietajCertyfikat(a.klucz, odcisk);
  return true;
}

/** Usuniecie zapisanego wyjatku w Ustawieniach ma dzialac od razu, takze
    dla strony otwartej w tym uruchomieniu. Bez klucza czysci wszystkie. */
function zapomnij(klucz) {
  // Razem z wyjatkiem znika znacznik "otwarte mimo bledu" (otwarta klodka).
  if (klucz === undefined) { zaufane.clear(); uzyte.clear(); return; }
  zaufane.delete(String(klucz).toLowerCase());
  uzyte.delete(String(klucz).toLowerCase());
}

/** Czy strona pod tym adresem zostala otwarta dzieki wyjatkowi (klodka ma byc otwarta). */
function wyjatek(url) {
  const a = adres(url);
  return !!(a && uzyte.has(a.klucz));
}

module.exports = { init, mozna, lokalny, zaufaj, zapomnij, wyjatek };
