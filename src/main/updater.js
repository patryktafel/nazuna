'use strict';
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

/* Dziennik do diagnozowania automatycznego sprawdzania w terenie - u kogos,
   kogo komputera nie widzimy. Zapisuje sie w folderze danych Nazuny
   (nazuna://about -> "Ta instalacja" -> "Otworz"), plik aktualizacje.log.
   Obejmuje zarowno nasze wlasne zdarzenia (kiedy odpala sie timer, jaki
   wynik), jak i wewnetrzny dziennik samego electron-updatera (dokladnie
   jakie zapytania wysyla i co dostaje w odpowiedzi). */
let logPath = null;
function log(poziom, ...args) {
  try {
    if (!logPath) {
      logPath = path.join(app.getPath('userData'), 'aktualizacje.log');
      require('./starttrace').przytnij(logPath);
    }
    const tekst = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${poziom}: ${tekst}\n`);
  } catch (_) { /* dziennik nigdy nie moze wywrocic aplikacji */ }
}

/* Automatyczne aktualizacje maja sens tylko na spakowanej wersji dla
   Windows - to jedyna platforma, ktora ma instalator NSIS (electron-updater
   podmienia pliki wlasnie przez taki instalator). Wersja portable nie ma
   z czego sie aktualizowac (nie ma gdzie zapisac nowego pliku bez utraty
   danych na pendrivie). Linux ma paczke .deb, ktorej instalacja wymaga hasla
   administratora, wiec tam Nazuna tylko sprawdza, czy jest nowsza wersja, i
   podaje adres paczki (patrz sprawdzLinux). */
function dostepny() {
  return app.isPackaged && process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_DIR;
}

let autoUpdater = null;

/* Sprawdzenie podpisu pobranego instalatora - to samo, co robi electron-updater
   (PowerShell, Get-AuthenticodeSignature, porownanie wystawcy), tylko z
   dluzszym limitem czasu i druga proba. electron-updater daje PowerShellowi
   na sztywno 20 sekund, a Windows Defender skanuje wtedy swiezo pobrany,
   prawie 100-megabajtowy instalator - przy 0.1.82 nie zdazyl i aktualizacja
   zostala po cichu odrzucona ("Command failed" w aktualizacje.log), a Nazuna
   zostala na starej wersji. Zwraca null, gdy podpis jest dobry, albo opis
   bledu (tak jak oryginal). */
function uruchomPowerShell(plik, limitMs) {
  const { execFile } = require('child_process');
  const bezpieczny = plik.replace(/'/g, "''");
  return new Promise((resolve) => {
    execFile('set "PSModulePath=" & chcp 65001 >NUL & powershell.exe',
      ['-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-Command',
        /* WzorNiezaufany = tresc bledu CERT_E_UNTRUSTEDROOT w jezyku tego Windowsa;
           pozwala odroznic "niezaufany certyfikat glowny" od innych bledow, ktore
           Get-AuthenticodeSignature tez zglasza jako Status 1 (UnknownError). */
        `"$s = Get-AuthenticodeSignature -LiteralPath '${bezpieczny}'; $s | Add-Member -NotePropertyName WzorNiezaufany -NotePropertyValue (New-Object ComponentModel.Win32Exception(-2146762487)).Message; $s | ConvertTo-Json -Compress"`],
      { shell: true, timeout: limitMs, windowsHide: true },
      (error, stdout, stderr) => resolve({ error, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}

/* Odcisk (SHA-1) certyfikatu z resources/nazuna-cert.cer (CN=Nazuna, wazny do
   2041). Przy odnowieniu certyfikatu dopisac nowy odcisk obok starego. */
const ODCISKI_NAZUNY = ['A56E158A80E250C19D0DFAF9E572FD7673C8E325'];

async function sprawdzPodpis(wystawcy, plik) {
  const { parseDn } = require('builder-util-runtime');
  let ostatni = '';
  for (let proba = 1; proba <= 2; proba++) {
    const start = Date.now();
    const { error, stdout, stderr } = await uruchomPowerShell(plik, 120 * 1000);
    log('info', `sprawdzPodpis: proba ${proba}, ${Date.now() - start} ms`);
    if (error || stderr || !stdout.trim()) {
      ostatni = `nie udalo sie odczytac podpisu: ${(error && (error.killed ? 'przekroczony limit czasu' : error.message)) || stderr}`;
      log('warn', 'sprawdzPodpis:', ostatni);
      continue;
    }
    let dane;
    try { dane = JSON.parse(stdout); } catch (e) { ostatni = `nieczytelna odpowiedz PowerShell: ${e.message}`; continue; }
    /* Status 1 (UnknownError) z bledem "niezaufany certyfikat glowny" znaczy, ze
       skrot pliku i sam podpis sa poprawne (Windows sprawdza je wczesniej niz
       lancuch certyfikatow), ale Windows nie ufa naszemu wlasnemu certyfikatowi.
       Tak jest przy instalacji "tylko dla mnie": instalator nie ma wtedy uprawnien,
       zeby dodac certyfikat do zaufanych (certutil w installer.nsh), i kazda
       aktualizacja bylaby odrzucana. Przyjmujemy to tylko wtedy, gdy plik podpisal
       dokladnie nasz certyfikat (odcisk wpisany na stale). Inne bledy w Status 1,
       zly skrot (3), brak lub zepsuty podpis (2) i certyfikat jawnie zablokowany
       w Windows (4, NotTrusted) dalej odrzucamy. */
    const odcisk = String((dane.SignerCertificate && dane.SignerCertificate.Thumbprint) || '').toUpperCase();
    const naszCertyfikat = ODCISKI_NAZUNY.includes(odcisk);
    const niezaufanyKorzen = dane.Status === 1 && !!dane.WzorNiezaufany && dane.StatusMessage === dane.WzorNiezaufany;
    if (dane.Status !== 0 && !(niezaufanyKorzen && naszCertyfikat)) {
      return `podpis instalatora jest nieprawidlowy (Status ${dane.Status})`;
    }
    /* Odcisk jest wymagany zawsze, takze gdy Windows uznaje podpis za zaufany.
       Sama nazwa podmiotu (CN=Nazuna) nie wystarcza: certyfikat o tej samej
       nazwie, ktoremu ufa dany komputer, przechodzilby kontrole. */
    if (!naszCertyfikat) {
      return `instalator podpisany certyfikatem o innym odcisku (${odcisk || 'brak'})`;
    }
    if (dane.Status !== 0) log('info', `sprawdzPodpis: Status ${dane.Status}, ale odcisk zgadza sie z certyfikatem Nazuny`);
    if (dane.Path && path.normalize(dane.Path) !== path.normalize(plik)) return 'sprawdzono inny plik niz pobrany';
    const podmiot = parseDn((dane.SignerCertificate && dane.SignerCertificate.Subject) || '');
    const pasuje = wystawcy.some((nazwa) => {
      const dn = parseDn(nazwa);
      if (dn.size) return [...dn.keys()].every((k) => dn.get(k) === podmiot.get(k));
      return nazwa === podmiot.get('CN');
    });
    return pasuje ? null : `instalator podpisany innym certyfikatem (${dane.SignerCertificate && dane.SignerCertificate.Subject})`;
  }
  return ostatni || 'nie udalo sie sprawdzic podpisu';
}
let stanAktualizacji = { status: 'niedostepna' };
let nasluchujacy = null;

/* Chwilowe klopoty sieci albo serwerow GitHuba (503, 504, brak internetu)
   to nie blad aktualizacji - nie pokazujemy okienka, tylko sprawdzamy znowu
   za 15 minut. Wczesniej wyskakiwala cala surowa odpowiedz serwera, z
   naglowkami i ciasteczkami GitHuba (8.11.2026). */
const CHWILOWY = /^(50[0-9]|429)\b|(HttpError|Response code|status code)\D{0,3}(50[0-9]|429)\b|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|socket hang up|net::ERR_|Service Unavailable|Gateway Time-?out|No server is available/i;
let ponowienie = null;
function bladAktualizacji(err) {
  const tresc = String((err && (err.message || err)) || '');
  const pierwszaLinia = tresc.split('\n')[0];
  if (CHWILOWY.test(tresc)) {
    log('info', 'chwilowy problem z serwerem/siecia, ponowie za 15 min:', pierwszaLinia.slice(0, 200));
    if (!ponowienie) {
      ponowienie = setTimeout(() => { ponowienie = null; sprawdz('ponowienie-po-bledzie-sieci').catch(() => {}); }, 15 * 60 * 1000);
      if (ponowienie.unref) ponowienie.unref();
    }
    ustaw({ status: 'gotowa', komunikat: null });
    return;
  }
  // Prawdziwy blad: jedno krotkie zdanie, bez zrzutu odpowiedzi serwera.
  const zdanie = pierwszaLinia.replace(/\s*(Headers|Data):.*$/i, '').trim().slice(0, 160);
  ustaw({ status: 'blad', komunikat: zdanie || 'Nieznany błąd' });
}

/* Linux: zainstalowana z paczki .deb. Pytamy GitHuba o najnowsze wydanie i
   porownujemy numery; nic nie pobieramy i nic nie instalujemy sami. */
const WYDANIA_LINUX = 'https://api.github.com/repos/patryktafel/nazuna-updates/releases/latest';
function linuxReczny() {
  return app.isPackaged && process.platform === 'linux';
}
function nowsza(a, b) {
  const x = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const y = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}
/* Rodzaj paczki, z ktorej zainstalowano Nazune: system z programem pacman i
   bez dpkg to Arch i pochodne, reszta dostaje .deb. */
function paczkaLinux() {
  const fs = require('fs');
  const jest = (p) => { try { return fs.existsSync(p); } catch (_) { return false; } };
  if (jest('/usr/bin/pacman') && !jest('/usr/bin/dpkg')) return { rodzaj: 'pacman', wzor: /-x86_64\.pkg\.tar\.(xz|zst)$/i };
  return { rodzaj: 'deb', wzor: /_amd64\.deb$/i };
}
async function sprawdzLinux() {
  ustaw({ status: 'sprawdzanie', komunikat: null });
  try {
    const { net } = require('electron');
    const odp = await net.fetch(WYDANIA_LINUX, { headers: { Accept: 'application/vnd.github+json' } });
    if (!odp.ok) throw new Error(`Response code ${odp.status}`);
    const wydanie = await odp.json();
    const wersja = String(wydanie.tag_name || '').replace(/^v/, '');
    const system = paczkaLinux();
    const paczka = (wydanie.assets || []).find((p) => system.wzor.test(p.name || ''));
    const adres = paczka ? String(paczka.browser_download_url || '') : '';
    log('info', 'sprawdzLinux: najnowsze wydanie', wersja, 'paczka', system.rodzaj, !!paczka);
    if (wersja && paczka && nowsza(wersja, app.getVersion()) && adres.startsWith('https://github.com/patryktafel/nazuna-updates/')) {
      ustaw({ status: 'recznie', wersja, adres, paczka: system.rodzaj });
    } else {
      ustaw({ status: 'aktualna' });
    }
  } catch (err) {
    log('error', 'sprawdzLinux:', err && err.message);
    bladAktualizacji(err);
  }
  return stanAktualizacji;
}

function ustaw(patch) {
  stanAktualizacji = { ...stanAktualizacji, ...patch };
  if (nasluchujacy) { try { nasluchujacy(stanAktualizacji); } catch (_) {} }
}

/* onZmiana(stan) wywoluje sie przy kazdej zmianie stanu - main.js rozglasza
   to do wszystkich okien, zeby karta nazuna://about mogla pokazac postep. */
function init(onZmiana) {
  nasluchujacy = onZmiana;
  log('info', 'init() start, app.getVersion()=', app.getVersion(), 'dostepny()=', dostepny());

  if (linuxReczny()) {
    ustaw({ status: 'gotowa' });
    const pierwsze = setTimeout(() => { sprawdzLinux().catch(() => {}); }, 20 * 1000);
    if (pierwsze.unref) pierwsze.unref();
    return;
  }
  if (!dostepny()) { ustaw({ status: 'niedostepna' }); return; }

  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (err) {
    log('error', 'require(electron-updater) nie powiodlo sie:', err && err.message);
    ustaw({ status: 'blad', komunikat: 'Modul aktualizacji nie jest dostepny w tej kopii.' });
    return;
  }

  /* Znaleziona aktualizacja pobiera sie sama, w tle, bez pytania, a instaluje
     przy nastepnym uruchomieniu, zanim pokaze sie okno (patrz czekaPobrana i
     sprawdzPrzedStartem). Karta w rogu okna i przycisk w nazuna://about
     zostaja dla kogos, kto woli zainstalowac od razu. Instalacja przy
     zamykaniu jest wylaczona: instalator dzialajacy w tle po zamknieciu
     zamykalby Nazune uruchomiona zaraz potem. */
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  // Wlasny dziennik zamiast domyslnego - przekazuje surowy, wewnetrzny log
  // electron-updatera (dokladne URL-e, odpowiedzi, porownania wersji) do
  // tego samego pliku co nasze zdarzenia wyzej.
  autoUpdater.logger = {
    info: (...a) => log('eu:info', ...a),
    warn: (...a) => log('eu:warn', ...a),
    error: (...a) => log('eu:error', ...a),
    debug: (...a) => log('eu:debug', ...a)
  };

  try { autoUpdater.verifyUpdateCodeSignature = sprawdzPodpis; } catch (err) { log('warn', 'verifyUpdateCodeSignature:', err && err.message); }

  autoUpdater.on('checking-for-update', () => { log('info', 'checking-for-update'); ustaw({ status: 'sprawdzanie', komunikat: null }); });
  autoUpdater.on('update-available', (info) => { log('info', 'update-available', info && info.version); ustaw({ status: 'dostepna', wersja: info.version, komunikat: null }); });
  autoUpdater.on('update-not-available', (info) => { log('info', 'update-not-available, aktualna wersja to', info && info.version); ustaw({ status: 'aktualna', wersja: null, komunikat: null }); });
  autoUpdater.on('download-progress', (p) => ustaw({ status: 'pobieranie', procent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => { log('info', 'update-downloaded', info && info.version); ustaw({ status: 'pobrana', wersja: info.version, komunikat: null }); });
  autoUpdater.on('error', (err) => { log('error', 'error event:', err && (err.stack || err.message)); bladAktualizacji(err); });

  ustaw({ status: 'gotowa' });
  log('info', 'init() koniec, autoUpdater gotowy');
}

async function sprawdz(zrodlo) {
  log('info', 'sprawdz() wywolane, zrodlo=', zrodlo || '(brak)', 'autoUpdater gotowy=', !!autoUpdater);
  if (linuxReczny()) return sprawdzLinux();
  if (!autoUpdater) return stanAktualizacji;
  try {
    const wynik = await autoUpdater.checkForUpdates();
    log('info', 'checkForUpdates() zakonczone, updateInfo.version=', wynik && wynik.updateInfo && wynik.updateInfo.version);
  } catch (err) {
    log('error', 'checkForUpdates() rzucilo wyjatek:', err && (err.stack || err.message));
    bladAktualizacji(err);
  }
  return stanAktualizacji;
}

function pobierz() {
  if (!autoUpdater) return;
  autoUpdater.downloadUpdate().catch((err) => bladAktualizacji(err));
}

/* Przycisk "Zainstaluj i uruchom ponownie": po cichu, bez okna instalatora,
   tak samo jak instalacja przy starcie (zainstalujCicho). Okno instalatora z
   paskiem postepu nic tu nie daje - nie ma w nim czego wybierac. */
function zainstaluj() {
  if (!autoUpdater) return;
  log('info', 'zainstaluj(): na zadanie, po cichu');
  autoUpdater.quitAndInstall(true, true);
}

/* Zamyka Nazune, instaluje po cichu (bez okienka instalatora) i sama
   otwiera ja z powrotem - to samo co zainstaluj(), tylko bez widocznego
   okna instalatora, do uzycia automatycznie, zanim uzytkownik cokolwiek
   zobaczy. */
function zainstalujCicho() {
  if (!autoUpdater) return;
  log('info', 'zainstalujCicho(): zamykam, instaluje po cichu i wracam');
  autoUpdater.quitAndInstall(true, true);
}

/* Czy na dysku czeka pobrany instalator wersji nowszej niz uruchomiona.
   Tylko wtedy start czeka na sprawdzenie aktualizacji (sprawdzPrzedStartem);
   w kazdym innym przypadku okno pokazuje sie od razu, a sprawdzenie idzie w
   tle. Wczesniej kazde uruchomienie czekalo na odpowiedz serwera 1-2 sekundy.
   electron-updater trzyma pobrany plik w folderze "pending" swojej pamieci
   podrecznej, a numer wersji jest w nazwie pliku instalatora. Kazda
   watpliwosc (brak pliku, nieczytelny opis) daje false: sprawdzenie w tle
   pobierze wtedy wersje od nowa i zainstaluje ja przy kolejnym starcie. */
function czekaPobrana() {
  try {
    if (!dostepny()) return false;
    const baza = process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local');
    const folder = path.join(baza, 'nazuna-updater', 'pending');
    const opis = JSON.parse(fs.readFileSync(path.join(folder, 'update-info.json'), 'utf8'));
    const nazwa = path.basename(String((opis && opis.fileName) || ''));
    const m = /(\d+\.\d+\.\d+)/.exec(nazwa);
    if (!m || !fs.existsSync(path.join(folder, nazwa))) return false;
    const czeka = nowsza(m[1], app.getVersion());
    log('info', 'czekaPobrana: w pamieci podrecznej', m[1], 'uruchomiona', app.getVersion(), 'czeka=', czeka);
    return czeka;
  } catch (_) { return false; }
}

/* Sprawdzenie tuz przy starcie, zanim pokaze sie okno. Uzywane, gdy pobrana
   aktualizacja juz czeka na dysku (czekaPobrana): instaluje ja, zanim uzytkownik
   zobaczy przegladarke, a potem otwiera ja juz zaktualizowana. Zwraca true,
   jesli aktualizacja zostala pobrana i wolajacy powinien wywolac
   zainstalujCicho() i nie budowac juz okna w tym uruchomieniu (program i tak
   zaraz sie zamknie i otworzy na nowo). Zwraca false w kazdym innym
   przypadku (brak aktualizacji, blad, albo zwyczajnie zabrako czasu) -
   wtedy program ma ruszyc normalnie, pobieranie leci dalej w tle i
   zainstaluje sie przy nastepnym uruchomieniu. Limit
   czasu jest tylko siatka bezpieczenstwa na wypadek zlego polaczenia -
   nigdy nie chcemy, zeby przegladarka odmowila otwarcia sie przez sam
   problem z siecia. */
function sprawdzPrzedStartem(limitMs) {
  return new Promise((resolve) => {
    if (!autoUpdater) { resolve(false); return; }
    let zakonczone = false;
    const koniec = (zainstalowano) => {
      if (zakonczone) return;
      zakonczone = true;
      clearTimeout(zegar);
      autoUpdater.removeListener('update-downloaded', naPobrana);
      autoUpdater.removeListener('update-not-available', naBrak);
      autoUpdater.removeListener('error', naBlad);
      resolve(zainstalowano);
    };
    const naPobrana = () => { log('info', 'sprawdzPrzedStartem: aktualizacja pobrana przed otwarciem okna'); koniec(true); };
    const naBrak = () => koniec(false);
    const naBlad = () => koniec(false);
    autoUpdater.once('update-downloaded', naPobrana);
    autoUpdater.once('update-not-available', naBrak);
    autoUpdater.once('error', naBlad);
    const zegar = setTimeout(() => {
      log('warn', 'sprawdzPrzedStartem: limit czasu (', limitMs, 'ms) minal, otwieram bez czekania');
      koniec(false);
    }, limitMs);
    sprawdz('start-przed-oknem').catch(() => koniec(false));
  });
}

function stan() { return stanAktualizacji; }

module.exports = { init, sprawdz, pobierz, zainstaluj, zainstalujCicho, sprawdzPrzedStartem, czekaPobrana, stan, dostepny };
