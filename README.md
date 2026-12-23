# Nazuna

Przeglądarka internetowa dla Windows i Linux (Ubuntu, Debian, Arch i pochodne), zbudowana na silniku Chromium (Electron od castLabs, z obsługą Widevine). Stawia na prywatność, spokojny wygląd i brak zbędnych dodatków: bez kont, bez synchronizacji, bez wbudowanego AI.

**Strona z prezentacją i pobieraniem:** https://patryktafel.github.io/nazuna-updates/
**Wydania (instalatory):** https://github.com/patryktafel/nazuna-updates/releases

## Co potrafi

- **Sześć wyglądów:** Lawendowa mgła, Washi (japoński ogród sakury, za dnia i nocą), Engawa (japoński ogród widziany z werandy, za dnia i nocą), Satoyama (wioska pod górą Fuji, za dnia i w czasie wieczornego festynu), Ginsekai (zimowa stacja i pociąg w zaśnieżonej dolinie, za dnia i nocą) oraz Klasyczny. Nowa karta z zegarem, powitaniem i licznikiem zablokowanych elementów śledzących.
- **Prywatność od pierwszego uruchomienia:** wbudowany bloker reklam i śledzenia (listy Ghostery, tryb Bezpieczny i Agresywny), osobne ciasteczka dla każdej strony (jak Total Cookie Protection w Firefoksie), DNT i GPC, ochrona WebRTC, DNS przez HTTPS, zaburzanie odcisku przeglądarki (canvas, WebGL, audio), ostrzeżenia przed stronami z wirusami i wyłudzaniem haseł.
- **Ochrona sieci lokalnej:** strona z internetu musi zapytać o zgodę, zanim połączy się z urządzeniami w sieci domowej albo z programami na komputerze.
- **Okno prywatne,** które niczego nie zapisuje na dysku.
- **Serwisy z DRM:** Netflix, HBO Max, Prime Video (Widevine).
- **Rozszerzenia ze sklepu Chrome,** klucze dostępu (passkeys), podgląd PDF i JSON, przenoszenie zakładek z Chrome, Edge, Brave, Vivaldi, Opery i Firefoksa.
- **Wygodne czytanie i oglądanie:** tryb czytania (sam tekst artykułu), obraz w obrazie (film w osobnym okienku), blokada autoodtwarzania z dźwiękiem z wyjątkami dla wybranych stron, zrzut całej strony do pliku.
- **Karty i ustawienia:** przypinanie kart, menedżer haseł, Ustawienia podzielone na działy z wyszukiwaniem i listą skrótów klawiszowych.
- **Automatyczne aktualizacje** podpisanym instalatorem (Windows). W wersji dla Linux nowe wersje przychodzą z aktualizacją systemu, z repozytorium paczek Nazuny.

## Instalacja w systemie Linux

Paczka `.deb` dla systemów 64-bitowych (Ubuntu, Debian, Linux Mint i pochodne) jest w każdym wydaniu obok instalatora dla Windows.

```
sudo apt install ./nazuna_<wersja>_amd64.deb
```

Dla Arch Linux i pochodnych (Manjaro, EndeavourOS) jest osobna paczka dla programu pacman:

```
sudo pacman -U nazuna-<wersja>-x86_64.pkg.tar.xz
```

Nazuna pojawia się potem w menu programów. Odinstalowanie: `sudo apt remove nazuna` albo `sudo pacman -R nazuna`.

### Aktualizacje w systemie Linux

Paczka `.deb` dodaje do systemu repozytorium Nazuny (plik `/etc/apt/sources.list.d/nazuna.sources` i klucz `/usr/share/keyrings/nazuna.asc`). Nowe wersje instalują się potem razem z resztą systemu:

```
sudo apt update && sudo apt upgrade
```

W Arch Linux repozytorium dodaje się jednorazowo:

```
curl -fsSL https://github.com/patryktafel/nazuna-updates/releases/download/linux-repo/nazuna.asc | sudo pacman-key --add -
sudo pacman-key --lsign-key 7125C0E813CDAD5C63E4DCADCB739AB66AD2FA65
printf '\n[nazuna]\nServer = https://github.com/patryktafel/nazuna-updates/releases/download/linux-repo\n' | sudo tee -a /etc/pacman.conf
```

Od tej chwili Nazunę aktualizuje `sudo pacman -Syu`. Spisy paczek i paczki dla pacmana są podpisane kluczem o odcisku `7125C0E813CDAD5C63E4DCADCB739AB66AD2FA65` (część publiczna: `build/linux/nazuna-paczki.asc`).

## Gdzie są dane

Windows: `%LOCALAPPDATA%\Nazuna`, Linux: `~/.config/Nazuna`. Są tam zakładki, historia, ustawienia, ciasteczka i rozszerzenia. Folder można otworzyć z poziomu przeglądarki (Ustawienia > Zaawansowane).

Tryb przenośny: pusty plik `portable.txt` obok `Nazuna.exe` przenosi profil do folderu `Nazuna-Data` obok programu.

## Budowanie ze źródeł

Wymagany Node.js (LTS).

```
npm install
npm run pobierz-silnik   # silnik castLabs z Widevine (sprawdzany sumą SHA-256)
npm start                # uruchomienie z kodu
npx electron-builder --config electron-builder.config.js --win nsis --publish never
```

Instalator trafia do folderu `dist`. Paczki `.deb` i pacman buduje się w systemie Linux poleceniem `npm run dist:linux` (paczka pacman wymaga programu `bsdtar`). Spisy repozytorium paczek tworzy `tools/repo-linux.js`.

Wydania budują się automatycznie w GitHub Actions (`.github/workflows/release.yml`) po wypchnięciu znacznika wersji `vX.Y.Z`: podpis Authenticode, podpis VMP castLabs i publikacja w repozytorium `nazuna-updates`. Historia zmian: [CHANGELOG.txt](CHANGELOG.txt).

## Struktura

- `src/main` - proces główny (okna, karty, sesje, bloker, aktualizacje, pobieranie, import zakładek)
- `src/preload` - mostki do pasków i stron
- `src/ui` - pasek przeglądarki, strony `nazuna://` i wyglądy
- `tools` - skrypty budowania (silnik, lista blokera, ikona, podpisy)
- `build` - zasoby instalatora

Interfejs jest po polsku.
