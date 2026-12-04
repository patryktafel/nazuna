const params = new URLSearchParams(location.search);
const url = params.get('url') || '';
const code = params.get('code') || '';
const description = params.get('description') || '';

const REASONS = {
  'awaria': ['Ta karta uległa awarii', 'Kliknij "Spróbuj ponownie", żeby wczytać ją od nowa.'],
  '-105': ['Nie znaleziono tej domeny', 'Sprawdź, czy adres nie ma literówki.'],
  '-106': ['Brak połączenia z internetem', 'Wygląda na to, ze komputer nie ma dostepu do sieci.'],
  '-109': ['Serwer nie odpowiada', 'Adres jest poprawny, ale nikt pod nim nie odbiera.'],
  '-118': ['Połączenie trwało zbyt długo', 'Serwer nie odpowiedział na czas.'],
  '-137': ['Nie udało się ustalić adresu serwera', 'Problem z DNS albo z siecią.'],
  '-200': ['Certyfikat nie pasuje do adresu', 'Połączenie może być niebezpieczne.'],
  '-201': ['Certyfikat strony stracił ważność', 'Połączenie może być niebezpieczne. Sprawdź też, czy zegar komputera pokazuje dobrą datę.'],
  '-202': ['Nie można potwierdzić, kto wystawił certyfikat', 'Połączenie może być niebezpieczne.'],
  '-501': ['Połączenie nie jest bezpieczne', 'Strona nie udostępnia poprawnego szyfrowania.']
};

let [title, hint] = REASONS[code] || ['Nie udało się otworzyć strony', 'Spróbuj odświeżyć za chwilę.'];
/* Blad certyfikatu: proces glowny dopisuje wyjatek=lokalny albo
   wyjatek=publiczny i tylko wtedy jest przycisk wejscia mimo bledu. O samym
   wyjatku i tak decyduje proces glowny. Urzadzenie w sieci lokalnej (router,
   drukarka, dysk sieciowy) dostaje spokojniejszy opis, strona z internetu
   wyrazne ostrzezenie. */
const wyjatek = params.get('wyjatek');
// W oknie prywatnym nic nie jest zapisywane, wiec nie ma tam "zapamietaj".
const mozeZapamietac = params.get('prywatne') !== '1';
if (wyjatek === 'lokalny') {
  title = 'To urządzenie ma własny certyfikat';
  hint = 'Adres należy do Twojej sieci lokalnej. Routery, drukarki i dyski sieciowe zwykle wystawiają certyfikat same sobie, więc przeglądarka nie może go potwierdzić. Jeśli to Twoje urządzenie, możesz otworzyć jego stronę.';
} else if (wyjatek === 'publiczny') {
  hint = 'Przeglądarka nie może potwierdzić, że to prawdziwa strona. Ktoś może się pod nią podszywać albo podsłuchiwać połączenie, zwłaszcza w obcej sieci Wi-Fi.';
}

document.getElementById('err').innerHTML = `
  ${iconSvg('alert')}
  <h1>${esc(title)}</h1>
  <p>${esc(hint)}</p>
  <p><code>${esc(url)}</code></p>
  ${description ? `<p style="color:var(--text-faint);font-size:12px">${esc(description)} (${esc(code)})</p>` : ''}
  <div class="actions">
    <button class="btn primary" id="retry">${iconSvg('reload', 'err-btn-ikona')}Spróbuj ponownie</button>
    <button class="btn" id="home">Nowa karta</button>
  </div>
  ${wyjatek ? `<div class="card err-wyjatek">
    <div class="err-wyjatek-tytul">${iconSvg('lock', 'err-wyjatek-ikona')}Otwórz mimo to</div>
    <p>${wyjatek === 'lokalny'
      ? 'Jeśli to Twoje urządzenie i jesteś we własnej sieci, możesz otworzyć jego stronę.'
      : 'Otwierasz tę stronę na własną odpowiedzialność. Nie wpisuj na niej haseł ani danych karty.'}</p>
    <div class="err-wyjatek-akcje">
      <button class="btn" id="mimoTo">Tylko tym razem</button>
      ${mozeZapamietac ? '<button class="btn" id="mimoToZapamietaj">Otwórz i zapamiętaj</button>' : ''}
    </div>
    <p class="err-wyjatek-stopka">${mozeZapamietac
      ? '"Tylko tym razem" działa do zamknięcia Nazuny. "Otwórz i zapamiętaj" zapisuje wyjątek dla tego adresu i tego certyfikatu, więc pytanie już się nie pojawi. Zapisany wyjątek usuniesz w Ustawieniach, w karcie "Zapamiętane zgody stron". Gdy certyfikat się zmieni, Nazuna zapyta ponownie.'
      : 'Wyjątek działa do zamknięcia okna prywatnego i tylko dla tego certyfikatu.'}</p>
  </div>` : ''}`;

document.getElementById('retry').addEventListener('click', () => api.send('nav.go', { input: url }));
document.getElementById('home').addEventListener('click', () => api.send('nav.go', { input: 'nazuna://newtab' }));
const mimoTo = document.getElementById('mimoTo');
if (mimoTo) mimoTo.addEventListener('click', () => api.send('cert.zaufaj', {}));
const mimoToZapamietaj = document.getElementById('mimoToZapamietaj');
if (mimoToZapamietaj) mimoToZapamietaj.addEventListener('click', () => api.send('cert.zaufaj', { zapamietaj: true }));
