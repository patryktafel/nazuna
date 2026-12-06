const page = document.getElementById('page');

/* Strona nazuna://hasla: zapisane hasla. Uklad jak w innych przegladarkach:
   lista wpisow po lewej, szczegoly wybranego po prawej, u gory wyszukiwarka,
   dodawanie i menu z plikami. Haslo wpisu jest pobierane dopiero po
   kliknieciu "Pokaz" i znika samo po pol minucie. */
let prywatne = false;
let haslaStan = null;
let haslaLista = [];
let haslaFiltr = '';
let wybrany = null;
let menuOtwarte = false;
const haslaPokazane = new Map();
const HASLO_WIDOCZNE_MS = 30 * 1000;
let zegarHasla = null;

async function wczytajHasla() {
  haslaStan = await api.invoke('hasla.stan').catch(() => null) || { dostepny: false, powod: 'Nie udało się otworzyć sejfu.', liczba: 0 };
  haslaLista = haslaStan.dostepny ? (await api.invoke('hasla.lista').catch(() => [])) || [] : [];
  if (!haslaLista.some((h) => h.id === wybrany)) wybrany = haslaLista.length ? haslaLista[0].id : null;
}
function haslaSlownie(n) {
  if (n === 1) return '1 hasło';
  const r10 = n % 10, r100 = n % 100;
  return `${n} ${r10 >= 2 && r10 <= 4 && (r100 < 12 || r100 > 14) ? 'hasła' : 'haseł'}`;
}
const dzien = (ms) => (ms ? new Date(ms).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }) : 'brak daty');

function widoczne() {
  const f = haslaFiltr.trim().toLowerCase();
  return f ? haslaLista.filter((h) => h.host.toLowerCase().includes(f) || h.login.toLowerCase().includes(f)) : haslaLista;
}

function szczegoly(h) {
  if (!h) return `<div class="hs-pusto">${haslaLista.length ? 'Wybierz wpis z listy' : 'Nie ma jeszcze żadnego zapisanego hasła.<br>Nazuna zaproponuje zapisanie po zalogowaniu na stronie, a ręcznie dodasz je przyciskiem "Dodaj hasło".'}</div>`;
  const jawne = haslaPokazane.get(h.id);
  return `
    <div class="hs-naglowek">
      <div class="hs-znak">${esc((h.host.replace(/^www\./, '')[0] || '?').toUpperCase())}</div>
      <div class="hs-tytul"><h2>${esc(h.host)}</h2><button class="hs-link" data-otworz="${esc(h.adres)}">Otwórz stronę</button></div>
      <div class="hs-akcje"><button class="btn" data-haslo-zmien="${esc(h.id)}">Zmień</button><button class="btn danger" data-haslo-usun="${esc(h.id)}">Usuń</button></div>
    </div>
    <div class="hs-pole"><span class="hs-etykieta">Adres strony</span><div class="hs-wartosc">${esc(h.adres)}</div></div>
    <div class="hs-pole"><span class="hs-etykieta">Login</span>
      <div class="hs-wiersz"><div class="hs-wartosc">${esc(h.login || 'bez loginu')}</div>${h.login ? `<button class="btn" data-login-kopiuj="${esc(h.id)}">Kopiuj</button>` : ''}</div></div>
    <div class="hs-pole"><span class="hs-etykieta">Hasło</span>
      <div class="hs-wiersz"><div class="hs-wartosc ust-haslo${jawne !== undefined ? ' jawne' : ''}">${jawne !== undefined ? esc(jawne) : '••••••••••'}</div>
        <button class="btn" data-haslo-pokaz="${esc(h.id)}">${jawne !== undefined ? 'Ukryj' : 'Pokaż'}</button>
        <button class="btn" data-haslo-kopiuj="${esc(h.id)}">Kopiuj</button></div></div>
    <div class="hs-daty">Utworzono: ${esc(dzien(h.utworzono))} · Ostatnia zmiana: ${esc(dzien(h.zmieniono))}</div>`;
}

function render() {
  const akt = document.activeElement;
  const pisane = akt && akt.id === 'haslaFiltr' ? akt.selectionStart : null;
  const gotowy = haslaStan && haslaStan.dostepny;
  const naglowek = head('Hasła', 'lock', gotowy ? `
    <input class="field search" id="haslaFiltr" type="search" placeholder="Szukaj w hasłach" value="${esc(haslaFiltr)}" spellcheck="false">
    <button class="btn" id="hasloDodaj">Dodaj hasło</button>
    <div class="hs-wiecej">
      <button class="btn" id="haslaWiecej" aria-haspopup="menu" aria-expanded="${menuOtwarte}" title="Więcej">${iconSvg('menu')}</button>
      ${menuOtwarte ? `<div class="hs-menu card" role="menu">
        <button role="menuitem" id="haslaImport">Wczytaj z pliku</button>
        <button role="menuitem" id="haslaEksport" ${haslaLista.length ? '' : 'disabled'}>Zapisz do pliku</button>
        <button role="menuitem" id="haslaUstawienia">Ustawienia haseł</button>
        <button role="menuitem" class="danger" id="haslaUsunWszystkie" ${haslaLista.length ? '' : 'disabled'}>Usuń wszystkie hasła</button>
      </div>` : ''}
    </div>` : '');
  let tresc;
  if (prywatne) tresc = '<div class="card"><div class="hint">Zapisane hasła nie są dostępne w oknie prywatnym. Otwórz tę stronę w zwykłym oknie.</div></div>';
  else if (haslaStan === null) tresc = '<div class="card"><div class="hint">Wczytuję...</div></div>';
  else if (!haslaStan.dostepny) tresc = `<div class="card"><div class="row"><div class="body"><div class="title">Zapisywanie haseł jest niedostępne</div><div class="sub">${esc(haslaStan.powod || '')}</div></div></div></div>`;
  else {
    const lista = widoczne();
    const h = haslaLista.find((x) => x.id === wybrany) || null;
    tresc = `<div class="hs-uklad">
      <div class="card hs-lista" id="haslaListaEl">
        <div class="hs-ile">${haslaLista.length ? haslaSlownie(haslaLista.length) : 'Brak haseł'}${haslaFiltr.trim() && haslaLista.length ? ` · pasuje: ${lista.length}` : ''}</div>
        ${lista.map((x) => `<button class="hs-poz${x.id === wybrany ? ' wybrana' : ''}" data-wpis="${esc(x.id)}"><b>${esc(x.host)}</b><span>${esc(x.login || 'bez loginu')}</span></button>`).join('')}
        ${haslaLista.length && !lista.length ? '<div class="hs-ile">Nic nie pasuje do wyszukiwania</div>' : ''}
      </div>
      <div class="card hs-szczegoly">${szczegoly(h)}</div>
    </div>
    <div class="hs-stopka" id="haslaPlikOpis">${esc(haslaPlikOpis || 'Hasła są zapisane tylko na tym komputerze, zaszyfrowane, z kluczem pilnowanym przez system dla Twojego konta. Kto usiądzie przy odblokowanym komputerze, może je tutaj zobaczyć.')}</div>`;
  }
  const przewiniecie = (document.getElementById('haslaListaEl') || {}).scrollTop || 0;
  page.innerHTML = naglowek + tresc;
  const nowaLista = document.getElementById('haslaListaEl');
  if (nowaLista) nowaLista.scrollTop = przewiniecie;
  if (pisane !== null) { const p = document.getElementById('haslaFiltr'); if (p) { p.focus(); p.setSelectionRange(pisane, pisane); } }
}

page.addEventListener('input', (e) => {
  if (e.target.id !== 'haslaFiltr') return;
  haslaFiltr = e.target.value;
  const lista = widoczne();
  if (lista.length && !lista.some((x) => x.id === wybrany)) wybrany = lista[0].id;
  render();
});

page.addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) { if (menuOtwarte) { menuOtwarte = false; render(); } return; }
  if (t.id === 'haslaWiecej') { menuOtwarte = !menuOtwarte; render(); return; }
  const zMenu = !!t.closest('.hs-menu');
  if (menuOtwarte) { menuOtwarte = false; if (!zMenu) render(); }
  if (t.dataset.wpis) { wybrany = t.dataset.wpis; render(); return; }
  if (t.id === 'hasloDodaj') { oknoHasla(null); return; }
  if (t.id === 'haslaImport') { render(); wczytajPlikHasel(); return; }
  if (t.id === 'haslaEksport') { render(); oknoEksportuHasel(); return; }
  if (t.id === 'haslaUstawienia') { render(); api.send('tab.new', { url: 'nazuna://settings' }); return; }
  if (t.id === 'haslaUsunWszystkie') {
    render();
    if (!confirm('Usunąć wszystkie zapisane hasła z tego komputera? Tego nie da się cofnąć.')) return;
    await api.invoke('hasla.usunWszystkie').catch(() => false);
    haslaPokazane.clear(); haslaPlikOpis = '';
    await wczytajHasla(); render(); toast('Usunięto wszystkie hasła');
    return;
  }
  if (t.dataset.otworz) { api.send('tab.new', { url: t.dataset.otworz }); return; }
  if (t.dataset.hasloPokaz) {
    const id = t.dataset.hasloPokaz;
    if (haslaPokazane.has(id)) { clearTimeout(zegarHasla); haslaPokazane.delete(id); render(); return; }
    const r = await api.invoke('hasla.pokaz', { id }).catch(() => null);
    if (!r || typeof r.haslo !== 'string') { toast('Nie udało się odczytać hasła'); return; }
    haslaPokazane.clear();
    haslaPokazane.set(id, r.haslo);
    render();
    // Jeden zegar: poprzedni (z wczesniejszego pokazania) chowal haslo za wczesnie.
    clearTimeout(zegarHasla);
    zegarHasla = setTimeout(() => { if (haslaPokazane.delete(id)) render(); }, HASLO_WIDOCZNE_MS);
    return;
  }
  if (t.dataset.hasloKopiuj) {
    const ok = await api.invoke('hasla.kopiuj', { id: t.dataset.hasloKopiuj }).catch(() => false);
    toast(ok ? 'Hasło skopiowane. Schowek wyczyści się za minutę' : 'Nie udało się skopiować hasła');
    return;
  }
  if (t.dataset.loginKopiuj) {
    const w = haslaLista.find((h) => h.id === t.dataset.loginKopiuj);
    if (w) { api.send('app.copy', { text: w.login }); toast('Login skopiowany'); }
    return;
  }
  if (t.dataset.hasloZmien) { const w = haslaLista.find((h) => h.id === t.dataset.hasloZmien); if (w) oknoHasla(w); return; }
  if (t.dataset.hasloUsun) {
    const w = haslaLista.find((h) => h.id === t.dataset.hasloUsun);
    if (!w || !confirm(`Usunąć zapisane hasło do ${w.host}${w.login ? ` (${w.login})` : ''}?`)) return;
    await api.invoke('hasla.usun', { id: w.id }).catch(() => false);
    haslaPokazane.delete(w.id);
    await wczytajHasla(); render(); toast('Hasło usunięte');
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menuOtwarte) { menuOtwarte = false; render(); } });

/* Haslo moglo dojsc w innej karcie (zapis po zalogowaniu), gdy ta strona byla w tle. */
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || prywatne || !haslaStan) return;
  const st = await api.invoke('hasla.stan').catch(() => null);
  if (st && st.liczba !== haslaLista.length) { await wczytajHasla(); render(); }
});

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


(async () => {
  const s = await api.invoke('settings.get').catch(() => null);
  prywatne = !!(s && s.prywatne);
  if (!prywatne) await wczytajHasla();
  render();
})();
