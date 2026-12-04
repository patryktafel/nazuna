'use strict';
/* Wyjatki od bledow certyfikatu: przycisk "Otworz mimo to" na stronie bledu,
   tak jak w Chrome i Firefoksie.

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
   - wyjatki sa tylko w pamieci, do zamkniecia Nazuny. Nic nie trafia na dysk. */
const { lokalnyHost } = require('./siecLokalna');

// adres (host:port) -> odcisk certyfikatu, ktory Chromium ostatnio odrzucil
const odrzucone = new Map();
// adres (host:port) -> odcisk certyfikatu zaakceptowanego przez uzytkownika
const zaufane = new Map();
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
    if (zaufane.get(a.klucz) === odcisk) {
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

/** Zapamietuje zgode uzytkownika. Zwraca false, gdy adres sie nie kwalifikuje. */
function zaufaj(url) {
  if (!mozna(url)) return false;
  const a = adres(url);
  zaufane.set(a.klucz, odrzucone.get(a.klucz));
  return true;
}

/** Czy strona pod tym adresem jest otwarta dzieki wyjatkowi (klodka ma byc otwarta). */
function wyjatek(url) {
  const a = adres(url);
  return !!(a && zaufane.has(a.klucz));
}

module.exports = { init, mozna, lokalny, zaufaj, wyjatek };
