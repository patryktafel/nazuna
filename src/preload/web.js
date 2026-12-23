'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');

/* Mostek do procesu głównego dostają wyłącznie wewnętrzne strony nazuna://
   i tylko wtedy, gdy są ramką najwyższego poziomu. Strona internetowa nie
   może więc osadzić ustawień w ukrytej ramce i sięgnąć przez nie głębiej. */
let internal = false;
try {
  const isNazuna = String(location.protocol).toLowerCase() === 'nazuna:';
  const isTopFrame = window === window.top;
  internal = isNazuna && isTopFrame;
} catch (_) {
  internal = false;
}

if (internal) {
  contextBridge.exposeInMainWorld('nazuna', {
    invoke: (method, payload) => ipcRenderer.invoke('nazuna:invoke', method, payload),
    send: (method, payload) => ipcRenderer.send('nazuna:send', method, payload),
    on: (channel, callback) => {
      const wrapped = (_event, ...args) => callback(...args);
      ipcRenderer.on(channel, wrapped);
      return () => ipcRenderer.removeListener(channel, wrapped);
    },
    platform: process.platform,
    internal: true
  });
}

/* Kliknięcie środkowym przyciskiem myszy w link ma otwierać go w nowej karcie
   w tle, tak jak w każdej innej przeglądarce - Chromium samo tak robi tylko
   dla linków z target="_blank" (patrz setWindowOpenHandler w window.js), a
   zwykły link (bez target, czyli zdecydowana większość linków w sieci) po
   środkowym kliknięciu nie robi nic. Dopinamy więc to sami, na poziomie
   DOM-u strony - preload widzi ten sam dokument co strona, mimo izolacji
   kontekstu, więc nasłuch tutaj łapie kliknięcia nawet w osadzonych ramkach
   (nodeIntegrationInSubFrames w window.js). */
try {
  document.addEventListener('auxclick', (event) => {
    // Tylko prawdziwe klikniecie - strona moglaby inaczej wygenerowac
    // "srodkowy klik" w skrypcie i tak otwierac karty z ominieciem blokady
    // wyskakujacych okien.
    if (event.button !== 1 || !event.isTrusted) return;
    const link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    if (!link) return;
    let href = '';
    try { href = new URL(link.getAttribute('href'), location.href).href; } catch (_) { return; }
    if (!/^https?:\/\//i.test(href)) return;
    event.preventDefault();
    event.stopPropagation();
    ipcRenderer.send('nazuna:send', 'link.middleClick', { url: href });
  }, true);
} catch (_) {}

/* ------------------------------------------------------------------ tozsamosc
   Nazuna jest przegladarka zbudowana na Chromium i tak sie przedstawia. Problem
   w tym, ze Electron wycina czesc standardowego wyposazenia Chromium, przez co
   strona badajaca przegladarke widziala trzy sprzeczne odpowiedzi: naglowek
   mowil "Chrome", JavaScript mowil "Chromium", a window.chrome bylo puste, co
   jest typowe dla okienka wklejonego w srodek innej aplikacji. Ponizej
   doprowadzamy te trzy miejsca do zgodnosci.

   Uwaga na granice: uzupelniamy WLASNA przegladarke o brakujace, standardowe
   elementy Chromium. Nie ruszamy niczyich stron i nie ukrywamy tego, ze te
   uzupelnienia pochodza od nas. */
/* Strona nie moze oznaczyc niczego jako uchwytu okna (-webkit-app-region:
   drag) - w oknie bez ramki Electron chwytalby wtedy cale okno zamiast
   klikniecia w strone. Wstawiamy to jak najwczesniej; proces glowny dokleja
   jeszcze silniejsza wersje stylu (zablokujUchwytOkna w window.js). */
if (!internal) {
  try {
    const wstaw = () => {
      const s = document.createElement('style');
      s.textContent = 'html, html *, html *::before, html *::after { -webkit-app-region: no-drag !important; app-region: no-drag !important; }';
      (document.head || document.documentElement).appendChild(s);
    };
    if (document.documentElement) wstaw();
    else document.addEventListener('readystatechange', wstaw, { once: true });
  } catch (_) {}
}

let bezKluczy = false;
try { bezKluczy = process.argv.indexOf('--nazuna-bez-kluczy') !== -1; } catch (_) {}

// Blokada autoodtwarzania wlaczona dla tej karty (patrz politykaAutoodtwarzania w window.js).
let autoplayBlok = false;
try { autoplayBlok = process.argv.indexOf('--nazuna-autoplay-blok') !== -1; } catch (_) {}

// Ziarno do domykania odcisku przegladarki - patrz fpSeed w window.js. Puste,
// gdy uzytkownik wylaczyl ochrone w Ustawieniach (fingerprintProtection).
let fpSeed = '';
try {
  const arg = process.argv.find((a) => a.indexOf('--nazuna-fp-seed=') === 0);
  if (arg) fpSeed = arg.slice('--nazuna-fp-seed='.length);
} catch (_) {}

/* ------------------------------------------------- sloiki ciasteczek
   Przy wlaczonym ustawieniu "Osobne ciasteczka dla kazdej strony" (flaga
   --nazuna-slojki-ciasteczek) osadzony element z innej strony zapisuje
   ciasteczka do swojego sloika dla tej strony (Partitioned), patrz index.js
   i session.js. Odczyt robi sam Chromium.

   Preload dziala w piaskownicy, wiec nie ma tu tldts z listy sufiksow. Pomylka
   ponizszego przyblizenia oznacza najwyzej, ze zapis ramki trafi do sloika
   albo zostanie odrzucony przez Chromium - nigdy, ze ramka zobaczy cudze
   ciasteczka. */
const DRUGI_POZIOM = new Set(['ac', 'biz', 'co', 'com', 'edu', 'go', 'gob', 'gouv', 'gov', 'info', 'ne', 'net', 'nom', 'or', 'org']);
function domenaGlowna(host) {
  const czlony = host.split('.');
  const ile = czlony[czlony.length - 1].length === 2 && DRUGI_POZIOM.has(czlony[czlony.length - 2]) ? 3 : 2;
  return czlony.slice(-ile).join('.');
}
// Adresy IP i nazwy bez kropki (router, localhost) pomija tez blokada naglowkow,
// bo tldts nie widzi w nich domeny. Skrypt ma sie zachowac tak samo.
function maDomene(host) {
  return host.indexOf('.') > 0 && host.indexOf('[') !== 0 && !/^\d+(\.\d+){3}$/.test(host);
}
function wDomenie(host, domena) {
  return !!domena && (host === domena || host.endsWith('.' + domena));
}

// Osadzony element z innej strony niz ta w pasku adresu: jego zapisy ciasteczek
// ida do sloika tej strony (Partitioned), patrz skrypt nizej i session.js.
let znacznikCiasteczek = '';
if (!internal) {
  try {
    if (window !== window.top && process.argv.indexOf('--nazuna-slojki-ciasteczek') !== -1) {
      // Ostatni przodek to strona w pasku adresu; origin "null" konczy sie tu wyjatkiem.
      const przodkowie = location.ancestorOrigins;
      const szczyt = new URL(przodkowie[przodkowie.length - 1]);
      // window.origin, bo about:blank i srcdoc dziedzicza origin po tworcy.
      const ramka = new URL(window.origin);
      const www = (u) => u.protocol === 'https:' || u.protocol === 'http:';
      if (www(szczyt) && www(ramka) && maDomene(szczyt.hostname) && maDomene(ramka.hostname)
        && domenaGlowna(szczyt.hostname) !== domenaGlowna(ramka.hostname)) {
        znacznikCiasteczek = 'sloik';
      }
    }
  } catch (_) {
    znacznikCiasteczek = '';
  }
}

if (!internal) {
  const FULL = String(process.versions.chrome || '120.0.0.0');
  const MAJOR = FULL.split('.')[0] || '120';
  const script = `(() => {
  const BEZ_KLUCZY = ${JSON.stringify(bezKluczy)};
  const FP_SEED = ${JSON.stringify(fpSeed)};
  const NA_LINUX = ${process.platform === 'linux'};
  const ZNACZNIK_CIASTECZEK = ${JSON.stringify(znacznikCiasteczek)};
  const AUTOPLAY_BLOK = ${JSON.stringify(autoplayBlok)};
  const CHROME = 'Google Chrome';
  const MAJOR = '${MAJOR}';
  const FULL = '${FULL}';

  /* --- 1. userAgentData ---------------------------------------------------
     Chromium wpisuje tu siebie, ale nie Chrome. Dopisujemy brakujaca marke
     w obu miejscach, w ktorych strona moze o nia zapytac: w skroconej liscie
     i w tej szczegolowej. Do 0.1.5 poprawialismy tylko jedno z nich, wiec
     wystarczylo zapytac o drugie, zeby zobaczyc niespojnosc. */
  try {
    const real = navigator.userAgentData;
    if (real && Array.isArray(real.brands)) {
      const add = (list, version) => {
        const copy = list.map((b) => ({ brand: b.brand, version: b.version }));
        if (!copy.some((b) => b.brand === CHROME)) copy.push({ brand: CHROME, version });
        return copy;
      };
      const brands = add(real.brands, MAJOR);
      const patched = {
        get brands() { return brands.map((b) => ({ brand: b.brand, version: b.version })); },
        get mobile() { return real.mobile; },
        get platform() { return real.platform; },
        toJSON() { return { brands: this.brands, mobile: real.mobile, platform: real.platform }; },
        getHighEntropyValues(hints) {
          return real.getHighEntropyValues(hints).then((v) => {
            if (Array.isArray(v.brands)) v.brands = add(v.brands, MAJOR);
            if (Array.isArray(v.fullVersionList)) v.fullVersionList = add(v.fullVersionList, FULL);
            return v;
          });
        }
      };
      Object.defineProperty(Navigator.prototype, 'userAgentData', {
        configurable: true, enumerable: true, get() { return patched; }
      });
    }
  } catch (_) {}

  /* --- 2. window.chrome ---------------------------------------------------
     W prawdziwym Chromium ten obiekt ma trzy czlony: app, csi i loadTimes.
     Electron zostawia puste pudelko, co jest jednym z najstarszych i
     najprostszych sposobow odroznienia zwyklej przegladarki od okienka
     wklejonego w aplikacje. Odtwarzamy standardowy ksztalt, z prawdziwymi
     czasami z performance.

     Ksztalt sprawdzony pomiarem na Chrome 151 na Windows: dokladnie te trzy
     czlony, te same cztery pola w csi i te same trzynascie w loadTimes.
     W 0.1.7 dokladalismy tu jeszcze chrome.runtime, ale prawdziwy Chrome go
     na zwyklej stronie nie ma, wiec bylismy lepiej wyposazeni niz oryginal.
     To tez jest niespojnosc, tylko w druga strone. */
  try {
    if (!window.chrome || Object.keys(window.chrome).length === 0) {
      const sec = (ms) => (typeof ms === 'number' && ms > 0 ? ms / 1000 : 0);
      const nav = () => { try { return performance.getEntriesByType('navigation')[0] || null; } catch (_) { return null; } };
      const origin = () => { try { return performance.timeOrigin || Date.now(); } catch (_) { return Date.now(); } };
      const paint = () => {
        try {
          const e = performance.getEntriesByType('paint').find((x) => x.name === 'first-paint');
          return e ? sec(origin() + e.startTime) : 0;
        } catch (_) { return 0; }
      };

      const chrome = {};

      chrome.app = {
        isInstalled: false,
        InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
        RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
        getDetails() { return null; },
        getIsInstalled() { return false; },
        installState(callback) { if (typeof callback === 'function') setTimeout(() => callback('not_installed'), 0); },
        runningState() { return 'cannot_run'; }
      };

      chrome.csi = function csi() {
        const n = nav();
        const start = origin();
        return {
          startE: Math.round(start),
          onloadT: Math.round(start + (n ? n.domContentLoadedEventEnd : 0)),
          pageT: n ? n.domContentLoadedEventEnd : 0,
          tran: 15
        };
      };

      chrome.loadTimes = function loadTimes() {
        const n = nav();
        const start = origin();
        const at = (v) => sec(start + (typeof v === 'number' ? v : 0));
        return {
          requestTime: sec(start),
          startLoadTime: sec(start),
          commitLoadTime: n ? at(n.responseStart) : sec(start),
          finishDocumentLoadTime: n ? at(n.domContentLoadedEventEnd) : 0,
          finishLoadTime: n ? at(n.loadEventEnd) : 0,
          firstPaintTime: paint(),
          firstPaintAfterLoadTime: 0,
          navigationType: n && n.type === 'reload' ? 'Reload' : 'Other',
          wasFetchedViaSpdy: !!(n && /h2|h3/.test(String(n.nextHopProtocol || ''))),
          wasNpnNegotiated: !!(n && n.nextHopProtocol),
          npnNegotiatedProtocol: n ? String(n.nextHopProtocol || '') : '',
          wasAlternateProtocolAvailable: false,
          connectionInfo: n ? String(n.nextHopProtocol || 'unknown') : 'unknown'
        };
      };

      Object.defineProperty(window, 'chrome', { value: chrome, configurable: true, enumerable: false, writable: true });
    }
  } catch (_) {}

  /* --- 3. klucze dostepu (passkeys) ---------------------------------------
     Strona pyta przegladarke, czy da sie zalogowac kluczem. Chrome, widzac ze
     na urzadzeniu nic nie ma, odpowiada "nie" i strona od razu pokazuje pole
     na haslo. Nazuna nie odpowiadala nic, wiec pytanie szlo dalej do systemu
     i Windows otwieral swoje okno "Zabezpieczenia Windows", nawet komus, kto
     zadnego klucza nie skonfigurowal. Tu odpowiadamy za siebie.

     Wylaczamy tylko klucze. Zapisane hasla i logowanie przez konto Google czy
     Facebooka ida ta sama funkcja i musza dzialac dalej, wiec przepuszczamy
     wszystko, co nie jest pytaniem o klucz. */
  if (BEZ_KLUCZY) try {
    if (window.PublicKeyCredential) {
      const nie = () => Promise.resolve(false);
      PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = nie;
      PublicKeyCredential.isConditionalMediationAvailable = nie;
      if (PublicKeyCredential.getClientCapabilities) {
        PublicKeyCredential.getClientCapabilities = () => Promise.resolve({
          conditionalCreate: false, conditionalGet: false, hybridTransport: false,
          passkeyPlatformAuthenticator: false, userVerifyingPlatformAuthenticator: false,
          relatedOrigins: false, signalAllAcceptedCredentials: false,
          signalCurrentUserDetails: false, signalUnknownCredential: false
        });
      }
    }
    if (window.CredentialsContainer && navigator.credentials) {
      const proto = CredentialsContainer.prototype;
      const oGet = proto.get;
      const oCreate = proto.create;
      // Tak samo jak po kliknieciu "Anuluj" w oknie systemu: strona wraca do hasla.
      const anulowane = () => Promise.reject(new DOMException(
        'The operation either timed out or was not allowed.', 'NotAllowedError'));
      // Przy trybie warunkowym prawdziwa przegladarka bez kluczy po prostu
      // milczy, wiec i my milczymy. Odrzucenie zapalaloby stronie blad.
      /* Milczy, dopoki strona sama nie przerwie prosby (AbortController). Strony
         przerywaja cicha prosbe przed pokazaniem zwyklego logowania kluczem i
         czekaja na jej odrzucenie - bez tego przycisk nic nie robil. */
      const milczenie = (opcje) => new Promise((_, odrzuc) => {
        const s = opcje && opcje.signal;
        if (!s || typeof s.addEventListener !== 'function') return;
        const przerwij = () => odrzuc(s.reason || new DOMException('The operation was aborted.', 'AbortError'));
        if (s.aborted) przerwij(); else s.addEventListener('abort', przerwij, { once: true });
      });
      Object.defineProperty(proto, 'get', {
        configurable: true, writable: true,
        value: function get(options) {
          if (options && options.publicKey) {
            if (options.mediation === 'conditional') {
              // Polaczona prosba - autouzupelnianie hasel razem z passkeyami
              // na tym samym polu - nie moze zostac calkiem uciszona, bo
              // wtedy gaslo tez autouzupelnianie zwyklych zapisanych hasel,
              // ktore nie ma nic wspolnego z WebAuthn.
              if (options.password) return oGet.call(this, options);
              return milczenie(options);
            }
            return anulowane();
          }
          return oGet.call(this, options);
        }
      });
      Object.defineProperty(proto, 'create', {
        configurable: true, writable: true,
        value: function create(options) {
          if (options && options.publicKey) return anulowane();
          return oCreate.call(this, options);
        }
      });
    }
  } catch (_) {}

  /* --- 3b. klucze WLACZONE: bez okna Windows przy kazdym logowaniu ---------
     Wiele stron (Google, Onet...) od razu po wejsciu na logowanie pyta "po
     cichu" o klucz: navigator.credentials.get z mediation:'conditional'. Chrome
     pokazuje wtedy klucze tylko w podpowiedziach pola logowania. Electron nie ma
     tych podpowiedzi i od razu otwieral okno "Zabezpieczenia Windows" - takze
     komus, kto na danej stronie zadnego klucza nie ma (zgloszenie 2026-11-10).
     Mowimy wiec stronom, ze tryb warunkowy nie jest dostepny (wtedy pokazuja
     przycisk "Zaloguj kluczem"), a gdyby i tak zapytaly - milczymy, tak jak
     prawdziwa przegladarka, gdy nikt nie wybierze klucza z podpowiedzi. Zwykle
     logowanie kluczem (klikniecie przycisku na stronie) dziala bez zmian. */
  if (!BEZ_KLUCZY) try {
    if (window.PublicKeyCredential) {
      PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
      if (PublicKeyCredential.getClientCapabilities) {
        const oCaps = PublicKeyCredential.getClientCapabilities.bind(PublicKeyCredential);
        PublicKeyCredential.getClientCapabilities = () => oCaps().then(
          (c) => Object.assign({}, c, { conditionalGet: false, conditionalCreate: false }),
          () => ({ conditionalGet: false, conditionalCreate: false }));
      }
    }
    if (window.CredentialsContainer && navigator.credentials) {
      const proto = CredentialsContainer.prototype;
      const oGet = proto.get;
      const oCreate = proto.create;
      Object.defineProperty(proto, 'get', {
        configurable: true, writable: true,
        value: function get(options) {
          if (options && options.publicKey && options.mediation === 'conditional') {
            // Polaczona prosba z haslami - hasla dalej musza dzialac, klucz nie.
            if (options.password) { const o = Object.assign({}, options); delete o.publicKey; delete o.mediation; return oGet.call(this, o); }
            const s = options.signal;
            return new Promise((_, odrzuc) => {
              if (!s || typeof s.addEventListener !== 'function') return;
              const przerwij = () => odrzuc(s.reason || new DOMException('The operation was aborted.', 'AbortError'));
              if (s.aborted) przerwij(); else s.addEventListener('abort', przerwij, { once: true });
            });
          }
          return oGet.call(this, options);
        }
      });
      // "Ciche" tworzenie klucza po zalogowaniu haslem (conditionalCreate) tez
      // otwieraloby okno Windows bez pytania - tylko na wyrazne klikniecie.
      Object.defineProperty(proto, 'create', {
        configurable: true, writable: true,
        value: function create(options) {
          if (options && options.publicKey && options.mediation === 'conditional') return new Promise(() => {});
          return oCreate.call(this, options);
        }
      });
    }
  } catch (_) {}

  /* --- 4. domykanie odcisku przegladarki (fingerprinting) -----------------
     Trzy klasyczne zrodla, po ktorych skrypty sledzace rozpoznaja jedno
     konkretne urzadzenie miedzy stronami: to, co narysuje canvas, to, co
     zwroci karta graficzna przez WebGL, i to, jak dokladnie zabrzmi cichy
     dzwiek wygenerowany przez Web Audio. Kazdy z tych trzech odczytow lekko
     przesuwamy - za malo, zeby cokolwiek bylo widac czy slychac, wystarczajaco,
     zeby wynik nie byl juz Twoim prawdziwym, unikalnym odciskiem sprzetu.

     FP_SEED miesza sie z domena aktualnej strony (nie samym FP_SEED), wiec
     kazda strona dostaje INNY falszywy odcisk (nie da sie po nim polaczyc
     wizyty na dwoch roznych stronach w jedna osobe), ale ZAWSZE TEN SAM przy
     kolejnych wizytach na TEJ SAMEJ stronie i przeladowaniach (zwykle strony
     dalej dzialaja normalnie, nic im nie "miga" ani nie znika). Nowe FP_SEED
     przy kazdym uruchomieniu Nazuny znaczy, ze nawet ten falszywy odcisk
     zmienia sie miedzy sesjami przegladania. */
  if (FP_SEED) try {
    function fnv1a(str) {
      let h = 0x811c9dc5;
      for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
      return h >>> 0;
    }
    function mulberry32(a) {
      return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    /* Ziarno od strony na samej gorze karty, nie od ramki. Liczone od adresu
       ramki dawalo temu samemu elementowi sledzacemu, osadzonemu na dwoch
       roznych stronach, identyczny odcisk - czyli dokladnie to, czemu ten
       mechanizm ma zapobiegac. */
    let host = '';
    try {
      const przodkowie = location.ancestorOrigins;
      host = przodkowie && przodkowie.length ? new URL(przodkowie[przodkowie.length - 1]).hostname : (location.hostname || '');
    } catch (_) { try { host = location.hostname || ''; } catch (_e) {} }
    const originSeed = fnv1a(FP_SEED + '|' + host);

    // --- canvas ---
    try {
      const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
      function noisifyPixels(bytes) {
        const rnd = mulberry32(originSeed);
        for (let i = 0; i < bytes.length; i += 4) {
          if (rnd() < 0.03) {
            const d1 = rnd() < 0.5 ? -1 : 1, d2 = rnd() < 0.5 ? -1 : 1, d3 = rnd() < 0.5 ? -1 : 1;
            bytes[i] = clamp(bytes[i] + d1);
            bytes[i + 1] = clamp(bytes[i + 1] + d2);
            bytes[i + 2] = clamp(bytes[i + 2] + d3);
          }
        }
      }
      const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
      const origToBlob = HTMLCanvasElement.prototype.toBlob;
      const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
      function noisyClone(canvas) {
        try {
          const clone = document.createElement('canvas');
          clone.width = canvas.width;
          clone.height = canvas.height;
          const cctx = clone.getContext('2d');
          cctx.drawImage(canvas, 0, 0);
          const id = origGetImageData.call(cctx, 0, 0, clone.width || 1, clone.height || 1);
          noisifyPixels(id.data);
          cctx.putImageData(id, 0, 0);
          return clone;
        } catch (_) { return canvas; }
      }
      HTMLCanvasElement.prototype.toDataURL = function (...args) {
        return origToDataURL.apply(noisyClone(this), args);
      };
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        return origToBlob.apply(noisyClone(this), [callback, ...args]);
      };
      CanvasRenderingContext2D.prototype.getImageData = function (...args) {
        const id = origGetImageData.apply(this, args);
        try { noisifyPixels(id.data); } catch (_) {}
        return id;
      };
    } catch (_) {}

    // --- WebGL: karta graficzna to jeden z najbardziej "gadatliwych" o Twoim
    // sprzecie odczytow - dokladny model i sterownik. Podmieniamy na inny,
    // pospolity, ale PRAWDZIWIE wygladajacy opis realnego GPU zamiast
    // Twojego prawdziwego modelu (patrz pula i uzasadnienie nizej). ---
    try {
      // Prawdziwe, pospolite opisy kart graficznych na Windows (backend
      // ANGLE/Direct3D11, tak jak faktycznie raportuje Chromium z wlaczona
      // akceleracja) - NIE renderer softwareowy typu SwiftShader. SwiftShader
      // to jeden z najbardziej rozpoznawalnych sygnalow "to bot/headless" dla
      // systemow antybotowych (hCaptcha, Cloudflare i inne) - realne
      // przegladarki uzytkownikow praktycznie nigdy go nie zglaszaja, wiec
      // podstawiajac go sami wywolywalismy podejrzenie automatyzacji na
      // kazdej stronie sprawdzajacej WebGL (obserwowane jako "wieczne
      // ladowanie" / petle captchy na suno.com, prawdopodobnie tez gdzie
      // indziej). Wybor z ponizszej puli jest stabilny per-domena (patrz
      // originSeed wyzej), tak jak reszta tego mechanizmu.
      /* Linux: Chrome pokazuje tam sterownik OpenGL (Mesa), nie Direct3D. Karta
         "Direct3D11" przy systemie Linux to sprzecznosc tego samego rodzaju co
         opisana wyzej. */
      const GPU_POOL = NA_LINUX ? [
        ['Google Inc. (Intel)', 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 630 (CFL GT2), OpenGL 4.6)'],
        ['Google Inc. (Intel)', 'ANGLE (Intel, Mesa Intel(R) Xe Graphics (TGL GT2), OpenGL 4.6)'],
        ['Google Inc. (Intel)', 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)'],
        ['Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon Graphics (radeonsi, renoir, LLVM 15.0.7, DRM 3.54, 6.5.0-28-generic), OpenGL 4.6)'],
      ] : [
        ['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E92) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
        ['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
        ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 (0x00001F82) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
        ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
        ['Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon(TM) Graphics (0x000015E7) Direct3D11 vs_5_0 ps_5_0, D3D11)'],
      ];
      const gpuPick = GPU_POOL[originSeed % GPU_POOL.length];
      const FAKE_VENDOR = gpuPick[0];
      const FAKE_RENDERER = gpuPick[1];
      function patchGl(proto) {
        if (!proto || !proto.getParameter) return;
        const orig = proto.getParameter;
        proto.getParameter = function (param) {
          if (param === 0x9245) return FAKE_VENDOR;
          if (param === 0x9246) return FAKE_RENDERER;
          return orig.call(this, param);
        };
      }
      if (window.WebGLRenderingContext) patchGl(WebGLRenderingContext.prototype);
      if (window.WebGL2RenderingContext) patchGl(WebGL2RenderingContext.prototype);
    } catch (_) {}

    // --- Web Audio: klasyczna sztuczka renderuje cichy dzwiek w tle i liczy
    // sume probek - na kazdym sprzecie/sterowniku wychodzi troszke inna suma,
    // co daje kolejny odcisk urzadzenia. Odczyt dostaje drobne, niesluchalne
    // przesuniecie zamiast prawdziwej proby.
    //
    // Przesuniecie dokladamy RAZ, w miejscu, do prawdziwego bufora (a nie do
    // kopii, jak do 0.1.80). getChannelData() to tez sposob, w jaki strony
    // same WPISUJA dzwiek do bufora (gry, syntezatory, efekty) - kopia
    // sprawiala, ze ich zapis ladowal w kopii i dzwiek wychodzil cichy albo
    // urwany. Szum rzedu 0.00005 na co 97. probce jest ponizej progu
    // slyszalnosci, wiec nawet w buforze, ktory strona potem nadpisze tylko
    // czesciowo, nic nie slychac. ---
    try {
      if (window.AudioBuffer) {
        const origGetChannelData = AudioBuffer.prototype.getChannelData;
        const origCopyFromChannel = AudioBuffer.prototype.copyFromChannel;
        const zaszumione = new WeakMap();   // bufor -> zbior kanalow juz przesunietych
        const zaszum = (buf, channel) => {
          const data = origGetChannelData.call(buf, channel);
          try {
            let kanaly = zaszumione.get(buf);
            if (!kanaly) { kanaly = new Set(); zaszumione.set(buf, kanaly); }
            if (!kanaly.has(channel)) {
              kanaly.add(channel);
              const rnd = mulberry32(originSeed ^ ((channel | 0) + 1));
              for (let i = 0; i < data.length; i += 97) data[i] += (rnd() - 0.5) * 0.0001;
            }
          } catch (_) {}
          return data;
        };
        AudioBuffer.prototype.getChannelData = function (channel) { return zaszum(this, channel); };
        if (origCopyFromChannel) {
          AudioBuffer.prototype.copyFromChannel = function (destination, channel, ...rest) {
            try { zaszum(this, channel); } catch (_) {}
            return origCopyFromChannel.call(this, destination, channel, ...rest);
          };
        }
      }
    } catch (_) {}
  } catch (_) {}

  /* --- 5. obraz jako cala strona ------------------------------------------
     Nawigacja bezposrednio pod adres obrazka (kliknij, otworz w nowej karcie
     itp.) - Chromium sam go wyswietla wysrodkowanego, ale na BIALYM tle,
     nawet w ciemnym motywie Nazuny. Dokladamy tylko tlo pod spodem, reszte
     (dopasowanie do okna, powiekszanie klikinieciem) Chromium juz robi samo. */
  try {
    if (document.contentType && document.contentType.indexOf('image/') === 0) {
      const zastosujTlo = () => {
        try {
          const style = document.createElement('style');
          style.textContent = 'html,body{background:#14151b !important;margin:0;}';
          (document.head || document.documentElement).appendChild(style);
        } catch (_) {}
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', zastosujTlo, { once: true });
      else zastosujTlo();
    }
  } catch (_) {}

  /* --- 6. obca ramka nie widzi ciasteczek ---------------------------------
     Patrz "obce ciasteczka" wyzej. Zachowanie jak w Chrome z blokada: odczyt
     pusty, zapis po cichu ignorowany. Oryginaly zostaja na czas po zgodzie
     uzytkownika na dostep do danych (storage-access). */
  /* --- Sloik ciasteczek osadzonego elementu --------------------------------
     Odczyt zalatwia sam Chromium (element widzi tylko swoj sloik dla tej
     strony). Zapis bez "Partitioned" Chromium by odrzucil, wiec dopisujemy
     go - tak jak Firefox, ktory sam trzyma takie ciasteczka osobno. */
  if (ZNACZNIK_CIASTECZEK) try {
    const podmien = (proto, nazwa, opis) => {
      const stary = Object.getOwnPropertyDescriptor(proto, nazwa);
      if (!stary) return;
      const nowy = Object.getOwnPropertyDescriptor(opis(stary), nazwa);
      nowy.enumerable = stary.enumerable;
      Object.defineProperty(proto, nazwa, nowy);
    };
    const doSloika = (v) => {
      let s = String(v);
      if (/;\\s*partitioned\\s*(;|$)/i.test(s)) return s;
      if (!/;\\s*secure\\s*(;|$)/i.test(s)) s += '; Secure';
      if (/;\\s*samesite\\s*=/i.test(s)) s = s.replace(/;\\s*samesite\\s*=\\s*[^;]*/i, '; SameSite=None');
      else s += '; SameSite=None';
      return s + '; Partitioned';
    };
    podmien(Document.prototype, 'cookie', (stary) => ({
      get cookie() { return stary.get.call(this); },
      set cookie(v) { stary.set.call(this, doSloika(v)); }
    }));
    if (window.CookieStore && window.cookieStore) {
      podmien(CookieStore.prototype, 'set', (stary) => ({
        set(nazwa, wartosc) {
          const opcje = nazwa && typeof nazwa === 'object' ? Object.assign({}, nazwa) : { name: nazwa, value: wartosc };
          opcje.partitioned = true;
          return stary.value.call(this, opcje);
        }
      }));
    }
  } catch (_) {}

  /* --- Blokada autoodtwarzania: sygnal dla paska ---------------------------
     Blokuje sam silnik. Tu tylko wiadomosc, ze strona chciala ruszyc z
     dzwiekiem i dostala odmowe - po niej w pasku adresu pojawia sie przycisk
     z wyjatkiem dla strony. Dwa przypadki: wywolanie play(), ktore silnik
     odrzuca bledem NotAllowedError, oraz atrybut autoplay, przy ktorym
     element po prostu nie rusza. Po pierwszym dzialaniu uzytkownika na
     stronie niczego juz nie sprawdzamy.
     Strona z wyjatkiem dostaje aktywacje z procesu glownego chwile po
     wczytaniu dokumentu, a skrypt strony moze zdazyc wywolac play() wczesniej.
     Dlatego odrzucone elementy sa pamietane i po zdarzeniu
     'nazuna-autoplay-wolno' (wysyla je proces glowny razem z aktywacja)
     ruszaja ponownie. */
  if (AUTOPLAY_BLOK) try {
    let zgloszone = false;
    const odrzucone = new Set();
    const zapamietaj = (m) => { try { if (odrzucone.size < 24) odrzucone.add(m); } catch (_) {} };
    const aktywna = () => { try { return !!navigator.userActivation.hasBeenActive; } catch (_) { return false; } };
    const zglos = () => {
      if (zgloszone) return;
      zgloszone = true;
      try { document.dispatchEvent(new CustomEvent('nazuna-autoplay-blok')); } catch (_) {}
    };
    const stary = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play');
    if (stary && typeof stary.value === 'function') {
      const nowy = Object.getOwnPropertyDescriptor({
        play() {
          const wynik = stary.value.apply(this, arguments);
          try {
            if (!aktywna() && wynik && typeof wynik.then === 'function') {
              const element = this;
              wynik.then(undefined, (blad) => { if (blad && blad.name === 'NotAllowedError') { zapamietaj(element); zglos(); } });
            }
          } catch (_) {}
          return wynik;
        }
      }, 'play');
      nowy.enumerable = stary.enumerable;
      Object.defineProperty(HTMLMediaElement.prototype, 'play', nowy);
    }
    document.addEventListener('canplay', (zdarzenie) => {
      try {
        const m = zdarzenie.target;
        if (aktywna() || !(m instanceof HTMLMediaElement)) return;
        if (m.autoplay && m.paused && !m.muted && m.volume > 0) { zapamietaj(m); zglos(); }
      } catch (_) {}
    }, true);
    if (stary && typeof stary.value === 'function') {
      document.addEventListener('nazuna-autoplay-wolno', () => {
        for (const m of odrzucone) {
          try { if (m.isConnected && m.paused) stary.value.call(m).then(undefined, () => {}); } catch (_) {}
        }
        odrzucone.clear();
      }, true);
    }
  } catch (_) {}
})();`;
  try { webFrame.executeJavaScript(script).catch(() => {}); } catch (_) {}
}

/* ------------------------------------------------- blokada autoodtwarzania
   Skrypt strony (wyzej) daje znac zdarzeniem w dokumencie, ze silnik odmowil
   odtwarzania z dzwiekiem. Stad idzie to do procesu glownego: jedna wiadomosc
   na dokument, bez zadnych danych. Strona moze takie zdarzenie udac - skutek
   to najwyzej przycisk w pasku adresu. */
if (!internal && autoplayBlok) {
  try {
    let wyslane = false;
    document.addEventListener('nazuna-autoplay-blok', () => {
      if (wyslane) return;
      wyslane = true;
      try { ipcRenderer.send('nazuna:send', 'autoplay.blok', {}); } catch (_) {}
    }, true);
  } catch (_) {}
}

/* ------------------------------------------------------- obraz w obrazie
   Pasek adresu pokazuje przycisk "Obraz w obrazie", gdy na stronie jest film,
   ktory warto wyjac do osobnego okienka. Tu tylko informacja "jest / nie ma"
   dla procesu glownego, wysylana przy zmianie. Liczy sie film wczytany, o
   sensownym rozmiarze i dluzszy niz pol minuty (albo transmisja na zywo) -
   bez krotkich petli w tle i miniatur, podobnie jak w Firefoksie. Samo
   otwarcie okienka robi proces glowny (przelaczPip w window.js). */
try {
  if (/^https?:$/i.test(String(location.protocol))) {
    let zgloszone = null;
    let zegar = null;
    let pilnuje = null;
    const nadajeSie = (v) => v.videoWidth >= 160 && v.videoHeight >= 120 && v.readyState >= 2 && !v.ended
      && (v.duration === Infinity || v.duration >= 30);
    const sprawdz = () => {
      zegar = null;
      let jest = false;
      try {
        if (document.pictureInPictureElement) jest = true;
        else for (const v of document.querySelectorAll('video')) { if (nadajeSie(v)) { jest = true; break; } }
      } catch (_) {}
      // Film wyjety ze strony nie daje zadnego zdarzenia, wiec dopoki jakis
      // jest zgloszony, co kilka sekund sprawdzamy, czy nadal istnieje.
      if (jest && !pilnuje) pilnuje = setInterval(sprawdz, 4000);
      if (!jest && pilnuje) { clearInterval(pilnuje); pilnuje = null; }
      if (jest === zgloszone) return;
      zgloszone = jest;
      try { ipcRenderer.send('nazuna:send', 'pip.wideo', { jest }); } catch (_) {}
    };
    const zaChwile = (e) => {
      if (e && !(e.target instanceof HTMLVideoElement)) return;
      if (!zegar) zegar = setTimeout(sprawdz, 300);
    };
    for (const typ of ['loadeddata', 'playing', 'ended', 'emptied', 'durationchange', 'enterpictureinpicture', 'leavepictureinpicture']) {
      document.addEventListener(typ, zaChwile, true);
    }
  }
} catch (_) {}

/* ------------------------------------------------------------ menedzer hasel
   Rozpoznawanie formularzy logowania na stronach (patrz main/haslaStrony.js).
   Ten kod dziala w odizolowanym swiecie skryptu wstepnego: widzi dokument
   strony, ale kod strony nie widzi jego zmiennych ani nie moze wywolac
   ipcRenderer. Zasady:
   - reagujemy tylko na prawdziwe dzialania uzytkownika (isTrusted), zeby
     strona nie mogla sama "kliknac" w pole i wywolac podpowiedzi ani
     podstawic falszywego logowania do zapisania;
   - do procesu glownego nie wysylamy adresu strony: ustala go sam, po ramce;
   - haslo przychodzi tu dopiero po wyborze uzytkownika i od razu trafia do
     pola formularza. */
try {
  if (/^https?:$/i.test(String(location.protocol))) {
    const wyslij = (metoda, dane) => { try { ipcRenderer.send('nazuna:send', metoda, dane || {}); } catch (_) {} };
    const TYPY_TEKSTU = new Set(['text', 'email', 'tel', 'url', 'search']);
    const widoczne = (el) => {
      try {
        if (!el || !el.isConnected || el.disabled || el.readOnly) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 6 || r.height < 6) return false;
        const s = getComputedStyle(el);
        return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
      } catch (_) { return false; }
    };
    const toHaslo = (el) => el instanceof HTMLInputElement && el.type === 'password';
    const toTekst = (el) => el instanceof HTMLInputElement && TYPY_TEKSTU.has(el.type);
    const zakres = (el) => (el && el.form) || document;
    const haslaW = (z) => [...z.querySelectorAll('input[type="password"]')].filter(widoczne);
    /* Pole loginu dla danego pola hasla: ostatnie widoczne pole tekstowe
       stojace przed nim w tym samym formularzu. */
    const loginDla = (z, haslo) => {
      let wynik = null;
      for (const k of z.querySelectorAll('input')) {
        if (!toTekst(k) || !widoczne(k)) continue;
        if (haslo && !(k.compareDocumentPosition(haslo) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        wynik = k;
      }
      return wynik;
    };
    /* Czy pole tekstowe sluzy do wpisania loginu: oznaczone przez strone,
       stojace w formularzu z haslem albo nazwane jak pole loginu (logowanie
       w dwoch krokach, gdzie haslo jest dopiero na nastepnym ekranie). */
    const toLogin = (el) => {
      if (!toTekst(el)) return false;
      if (/\busername\b/i.test(el.getAttribute('autocomplete') || '')) return true;
      const z = zakres(el);
      const h = haslaW(z);
      if (h.length && loginDla(z, h[0]) === el) return true;
      return /user|login|identifier/i.test(`${el.name || ''} ${el.id || ''}`);
    };
    /* Ustawia wartosc tak, zeby zauwazyly ja takze strony zbudowane na
       bibliotekach, ktore same pilnuja zawartosci pol. */
    const wpisz = (el, wartosc) => {
      try {
        const opis = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        opis.set.call(el, wartosc);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (_) {}
    };
    const wypelnij = (cel, login, haslo) => {
      let poleHasla = null, poleLoginu = null;
      if (cel && cel.isConnected && toHaslo(cel)) { poleHasla = cel; poleLoginu = loginDla(zakres(cel), cel); }
      else if (cel && cel.isConnected && toTekst(cel)) {
        poleLoginu = cel;
        poleHasla = haslaW(zakres(cel)).find((h) => cel.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING) || null;
      } else {
        poleHasla = haslaW(document)[0] || null;
        poleLoginu = poleHasla ? loginDla(zakres(poleHasla), poleHasla) : null;
      }
      if (poleLoginu && login) wpisz(poleLoginu, login);
      if (poleHasla) wpisz(poleHasla, haslo);
      return !!(poleHasla || poleLoginu);
    };

    /* ---- podpowiedzi po kliknieciu w pole ---- */
    let cel = null;          // pole, w ktore kliknieto
    let listaOtwarta = false;
    document.addEventListener('click', (e) => {
      const el = e.target;
      if (!e.isTrusted || !(el instanceof HTMLInputElement) || el.value !== '' || !widoczne(el)) return;
      if (!toHaslo(el) && !toLogin(el)) return;
      cel = el;
      listaOtwarta = true;
      let rect = null;
      if (window === window.top) {
        const r = el.getBoundingClientRect();
        rect = { x: r.left, y: r.top, w: r.width, h: r.height };
      }
      wyslij('hasla.pole', { rect });
    }, true);
    const zamknijListe = () => { if (listaOtwarta) { listaOtwarta = false; wyslij('hasla.poleZamknij'); } };
    document.addEventListener('input', (e) => { if (e.isTrusted) zamknijListe(); }, true);
    document.addEventListener('keydown', (e) => { if (e.isTrusted && e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt') zamknijListe(); }, true);
    window.addEventListener('scroll', zamknijListe, { capture: true, passive: true });

    ipcRenderer.on('hasla:wypelnij', (_e, d) => {
      listaOtwarta = false;
      if (!d || d.adres !== location.origin || typeof d.haslo !== 'string') return;
      wypelnij(cel, String(d.login || ''), d.haslo);
      cel = null;
    });

    /* ---- wypelnianie bez pytania (opcja wylaczona domyslnie) ---- */
    if (window === window.top) {
      let proby = 0, gotowe = false;
      const sprobuj = () => {
        if (gotowe || proby++ > 3) return;
        const h = haslaW(document)[0];
        if (!h || h.value !== '') return;
        ipcRenderer.invoke('nazuna:invoke', 'hasla.sam', {}).then((d) => {
          if (gotowe || !d || d.adres !== location.origin || typeof d.haslo !== 'string') return;
          const pole = haslaW(document)[0];
          if (!pole || pole.value !== '') return;
          const l = loginDla(zakres(pole), pole);
          if (l && l.value !== '' && l.value !== d.login) return;   // ktos juz wpisal inny login
          gotowe = wypelnij(pole, String(d.login || ''), d.haslo);
        }).catch(() => {});
      };
      const start = () => { sprobuj(); setTimeout(sprobuj, 1500); setTimeout(sprobuj, 4000); };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
      else start();
    }

    /* ---- propozycja zapisania hasla po zalogowaniu ---- */
    let ostatnieZgloszenie = '';
    let ostatnieKiedy = 0;
    const zglos = (z) => {
      const pola = haslaW(z && z !== document ? z : document).filter((h) => h.value !== '');
      if (!pola.length) return;
      /* Jedno haslo: logowanie. Dwa takie same: rejestracja. Trzy (stare,
         nowe, powtorzone): zmiana hasla, bierzemy nowe. */
      let poleHasla = pola[0];
      if (pola.length >= 3 && pola[pola.length - 1].value === pola[pola.length - 2].value) poleHasla = pola[pola.length - 1];
      const poleLoginu = loginDla(zakres(poleHasla), pola[0]);
      const login = poleLoginu ? poleLoginu.value : '';
      const odcisk = `${login}\u0000${poleHasla.value}`;
      const teraz = Date.now();
      if (odcisk === ostatnieZgloszenie && teraz - ostatnieKiedy < 5000) return;
      ostatnieZgloszenie = odcisk; ostatnieKiedy = teraz;
      wyslij('hasla.zgloszenie', { login, haslo: poleHasla.value });
    };
    document.addEventListener('submit', (e) => { if (e.isTrusted && e.target instanceof HTMLFormElement) zglos(e.target); }, true);
    /* Strony bez zwyklego formularza wysylaja logowanie same, po kliknieciu
       przycisku albo Enterze w polu. */
    document.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      const przycisk = e.target && e.target.closest ? e.target.closest('button, input[type="submit"], input[type="button"], [role="button"]') : null;
      if (!przycisk) return;
      // Male przyciski z sama ikona (np. "pokaz haslo") to nie wyslanie formularza.
      const r = przycisk.getBoundingClientRect();
      if (przycisk.type !== 'submit' && r.width < 56 && r.height < 56) return;
      zglos(przycisk.form || document);
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.isTrusted && e.key === 'Enter' && e.target instanceof HTMLInputElement && (toHaslo(e.target) || toTekst(e.target))) zglos(zakres(e.target));
    }, true);
  }
} catch (_) {}
