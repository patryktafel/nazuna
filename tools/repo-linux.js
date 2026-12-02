/* Repozytorium paczek dla Linux: spisy, po ktorych system sam znajduje nowa
   wersje Nazuny ("sudo apt upgrade" w Ubuntu i Debianie, "sudo pacman -Syu"
   w Archu).

   Uzycie: node tools/repo-linux.js <folder z paczkami> <folder wyjsciowy>

   W folderze wyjsciowym powstaje komplet plikow do wgrania pod jeden staly
   adres (wydanie "linux-repo" w repozytorium wydan):
   - apt (repozytorium plaskie): paczka .deb, Packages, Packages.gz, Release,
     Release.gpg, InRelease;
   - pacman: paczka .pkg.tar.xz z podpisem .sig, nazuna.db, nazuna.db.sig;
   - nazuna.asc: klucz publiczny do sprawdzania podpisow.

   Wymaga systemu Linux z programami gpg, dpkg-scanpackages (dpkg-dev),
   apt-ftparchive (apt-utils) i bsdtar (libarchive-tools). Klucz prywatny
   musi byc juz w pęku kluczy gpg; skrypt go nie wczytuje i nie wypisuje. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

/* Odcisk klucza, ktorym podpisywane sa spisy (czesc publiczna:
   build/linux/nazuna-paczki.asc). Zmienna srodowiskowa sluzy tylko do testow
   z kluczem probnym. */
const ODCISK = process.env.NAZUNA_GPG_ODCISK || '7125C0E813CDAD5C63E4DCADCB739AB66AD2FA65';
const NAZWA_REPO = 'nazuna';

const [, , wejscieArg, wyjscieArg] = process.argv;
if (!wejscieArg || !wyjscieArg) {
  console.error('Uzycie: node tools/repo-linux.js <folder z paczkami> <folder wyjsciowy>');
  process.exit(1);
}
const WE = path.resolve(wejscieArg);
const WY = path.resolve(wyjscieArg);

function uruchom(program, argumenty, opcje = {}) {
  return execFileSync(program, argumenty, { maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'], ...opcje });
}
function podpisz(argumenty) {
  uruchom('gpg', ['--batch', '--yes', '--local-user', ODCISK, ...argumenty]);
}
function jedyna(wzor, opis) {
  const pliki = fs.readdirSync(WE).filter((n) => wzor.test(n));
  if (pliki.length !== 1) throw new Error(`Oczekiwano jednej paczki ${opis} w ${WE}, znaleziono ${pliki.length}`);
  return pliki[0];
}

fs.rmSync(WY, { recursive: true, force: true });
fs.mkdirSync(WY, { recursive: true });

/* ------------------------------------------------------------------- apt */

const deb = jedyna(/^nazuna_[0-9.]+_amd64\.deb$/, '.deb');
fs.copyFileSync(path.join(WE, deb), path.join(WY, deb));

// Spis paczek. Sciezki w nim sa wzgledne wobec adresu repozytorium ("./plik.deb").
const packages = uruchom('dpkg-scanpackages', ['--multiversion', '.'], { cwd: WY, stdio: ['ignore', 'pipe', 'ignore'] });
if (!/^Package: nazuna$/m.test(String(packages))) throw new Error('dpkg-scanpackages nie znalazl paczki nazuna');
fs.writeFileSync(path.join(WY, 'Packages'), packages);
fs.writeFileSync(path.join(WY, 'Packages.gz'), zlib.gzipSync(packages, { level: 9 }));

// Plik Release z sumami spisow. Powstaje w osobnym folderze, w ktorym leza
// tylko spisy, zeby nie trafila do niego sama paczka.
const spisy = fs.mkdtempSync(path.join(WY, '.spisy-'));
let release;
try {
  for (const n of ['Packages', 'Packages.gz']) fs.copyFileSync(path.join(WY, n), path.join(spisy, n));
  release = uruchom('apt-ftparchive', [
    '-o', 'APT::FTPArchive::Release::Origin=Nazuna',
    '-o', 'APT::FTPArchive::Release::Label=Nazuna',
    '-o', 'APT::FTPArchive::Release::Architectures=amd64',
    '-o', 'APT::FTPArchive::Release::Description=Nazuna - paczki dla Ubuntu, Debiana i pochodnych',
    'release', '.'
  ], { cwd: spisy });
} finally {
  fs.rmSync(spisy, { recursive: true, force: true });
}
fs.writeFileSync(path.join(WY, 'Release'), release);
podpisz(['--clearsign', '--output', path.join(WY, 'InRelease'), path.join(WY, 'Release')]);
podpisz(['--armor', '--detach-sign', '--output', path.join(WY, 'Release.gpg'), path.join(WY, 'Release')]);

/* ---------------------------------------------------------------- pacman */

const pkg = jedyna(/^nazuna-[0-9.]+-x86_64\.pkg\.tar\.xz$/, 'pacman');
const pkgSciezka = path.join(WY, pkg);
fs.copyFileSync(path.join(WE, pkg), pkgSciezka);
podpisz(['--detach-sign', '--output', `${pkgSciezka}.sig`, pkgSciezka]);

// Dane paczki z jej wlasnego opisu (.PKGINFO), bez rozpakowywania calosci.
const info = {};
for (const linia of String(uruchom('bsdtar', ['-xOf', pkgSciezka, '.PKGINFO'])).split('\n')) {
  const m = /^([a-z]+) = (.*)$/.exec(linia.trim());
  if (m) (info[m[1]] = info[m[1]] || []).push(m[2]);
}
const pole = (k) => (info[k] && info[k][0]) || '';
if (pole('pkgname') !== 'nazuna' || !pole('pkgver')) throw new Error('Nie udalo sie odczytac .PKGINFO paczki pacman');

const zawartosc = fs.readFileSync(pkgSciezka);
const wpis = [
  ['FILENAME', [pkg]],
  ['NAME', [pole('pkgname')]],
  ['VERSION', [pole('pkgver')]],
  ['DESC', [pole('pkgdesc')]],
  // pacman porownuje wpis ze spisu z opisem w samej paczce, wiec pola musza sie zgadzac.
  ['GROUPS', info.group || []],
  ['CSIZE', [String(zawartosc.length)]],
  ['ISIZE', [pole('size')]],
  ['SHA256SUM', [crypto.createHash('sha256').update(zawartosc).digest('hex')]],
  ['PGPSIG', [fs.readFileSync(`${pkgSciezka}.sig`).toString('base64')]],
  ['URL', [pole('url')]],
  ['LICENSE', info.license || []],
  ['ARCH', [pole('arch')]],
  ['BUILDDATE', [pole('builddate')]],
  ['PACKAGER', [pole('packager')]],
  ['REPLACES', info.replaces || []],
  ['CONFLICTS', info.conflict || []],
  ['PROVIDES', info.provides || []],
  ['DEPENDS', info.depend || []],
  ['OPTDEPENDS', info.optdepend || []]
].filter(([, wartosci]) => wartosci.length && wartosci[0] !== '')
  .map(([nazwa, wartosci]) => `%${nazwa}%\n${wartosci.join('\n')}\n`).join('\n') + '\n';

// Baza repozytorium to archiwum tar.gz z jednym folderem na paczke.
const tmp = fs.mkdtempSync(path.join(WY, '.baza-'));
const folderWpisu = `${pole('pkgname')}-${pole('pkgver')}`;
fs.mkdirSync(path.join(tmp, folderWpisu));
fs.writeFileSync(path.join(tmp, folderWpisu, 'desc'), wpis);
const baza = path.join(WY, `${NAZWA_REPO}.db`);
uruchom('bsdtar', ['-czf', baza, '--uid', '0', '--gid', '0', '-C', tmp, folderWpisu]);
fs.rmSync(tmp, { recursive: true, force: true });
podpisz(['--detach-sign', '--output', `${baza}.sig`, baza]);

/* ------------------------------------------------------------ klucz i koniec */

fs.copyFileSync(path.join(__dirname, '..', 'build', 'linux', 'nazuna-paczki.asc'), path.join(WY, 'nazuna.asc'));

// Kazdy podpis sprawdzamy od razu: bledny klucz ma zatrzymac wydanie tutaj,
// a nie u uzytkownika.
for (const [podpis, plik] of [['Release.gpg', 'Release'], [`${pkg}.sig`, pkg], [`${NAZWA_REPO}.db.sig`, `${NAZWA_REPO}.db`]]) {
  uruchom('gpg', ['--batch', '--verify', path.join(WY, podpis), path.join(WY, plik)], { stdio: ['ignore', 'ignore', 'ignore'] });
}
uruchom('gpg', ['--batch', '--verify', path.join(WY, 'InRelease')], { stdio: ['ignore', 'ignore', 'ignore'] });

console.log(`[repo-linux] Gotowe: ${fs.readdirSync(WY).sort().join(', ')}`);
