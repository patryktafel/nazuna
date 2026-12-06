/* Pre-bakes the filter engine so the browser blocks ads on first launch, offline. */
const fs = require('fs');
const path = require('path');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

(async () => {
  const out = path.join(__dirname, '..', 'resources', 'adblock.bin');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (fs.existsSync(out) && !process.env.FORCE_ADBLOCK) {
    console.log('adblock.bin juz istnieje, pomijam');
    return;
  }
  // Kilka prob: pojedynczy blad sieci nie powinien decydowac o wydaniu.
  let blad = null;
  for (let proba = 1; proba <= 3; proba++) {
    try {
      const blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch);
      fs.writeFileSync(out, Buffer.from(blocker.serialize()));
      console.log('adblock.bin zapisany,', (fs.statSync(out).size / 1024 / 1024).toFixed(2), 'MB');
      return;
    } catch (err) {
      blad = err;
      console.warn(`proba ${proba}: nie udalo sie pobrac list filtrow:`, err.message);
      await new Promise((r) => setTimeout(r, 5000 * proba));
    }
  }
  /* Przy budowaniu wydania brak list to blad: instalator wyszedlby bez blokera
     dzialajacego od pierwszego uruchomienia. Lokalnie tylko ostrzezenie. */
  if (process.env.CI) {
    console.error('brak list filtrow, budowanie wydania przerwane:', blad && blad.message);
    process.exitCode = 1;
    return;
  }
  console.warn('przegladarka pobierze je przy pierwszym uruchomieniu');
})();
