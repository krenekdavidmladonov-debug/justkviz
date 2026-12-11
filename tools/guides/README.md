# Návody pro obsluhu

Obsah sedmi videí, kroky a vazby mezi kapitolami upravujte v `apps/web/src/routes/admin/guides/guideContent.ts`. Každé video má vlastní ID, komentář, zvuk, časování, náhled, titulky a odkaz na pokračování. Kapitoly F a G patří k videu 06.

## Obnova jednoho videa

Příklad používá `06-body`. Příkazy Node spouštějte z kořene projektu v Node 22.23 nebo novějším. Proměnná `$work` v PowerShellu označuje absolutní cestu k soukromé pracovní složce mimo repozitář. Složka `$work/clips` obsahuje záznamy obrazovky. V `$work/seven` jsou zdrojové soubory jednotlivých videí. Výstupní složku pro kontrolu všech MP4 a VTT nastavte do `$export`.

1. `node tools/guides/build-media.mjs "$work/seven" --script-only --id 06-body` připraví QR kód a společný seznam videí. Komentáře uchovávejte jen v soukromé pracovní složce v souborech `<id>.txt` v UTF-8.
2. V ElevenLabs vygenerujte jen text z `06-body.txt` stejným českým hlasem Jana v4. Do `seven` uložte samostatný `06-body.wav` včetně pauz, mono PCM 16 bitů, 48 kHz. Cílová hlasitost výsledného MP4 je −16 LUFS. V `alignment.json` upravte pouze pole `cues` pod ID videa. Každá dvojice obsahuje začátek titulku v milisekundách od začátku daného videa a pořadí jeho prvního slova od nuly.
3. `node tools/guides/measure.mjs "$work/seven" --id 06-body` změří zvuk a obnoví příslušnou položku v `guideTiming.ts`. Poté spusťte `node tools/guides/build-media.mjs "$work/seven" --verify-audio --id 06-body`. Titulky v `$work/seven` zkopírujte i vedle MP4.
4. Pro střih použijte Python 3.11 nebo novější s PyAV, OpenCV, NumPy, Pillow a písmem Segoe UI ve Windows. Při změně tempa upravte v `render.py` začátky záběrů v `edits` a konec ukázky v `outros` podle nové nahrávky. Časy jsou v sekundách. Pozice kurzoru, zaostření a odkazy na snímky čte skript z místních záznamů `clips/<záběr>.json`. Používejte pouze demo záznamy se skrytými soukromými odkazy a QR rozhodčích.
5. Z pracovní složky `$work` spusťte `python <cesta-k-repozitáři>/tools/guides/render.py 06-body`. Vznikne náhled `seven/06-body.jpg` pro `apps/web/public/navody` a němé video `seven/06-body-silent.mp4`. Spojte obraz beze změny s odpovídajícím WAV do `$export/06-body.mp4` se zvukem AAC 128 kb/s. Změřte hlasitost po exportu. Pro celou sérii vynechte příslušný argument ID ve všech příkazech.
6. Z kořene projektu obnovte společnou příručku s tahákem příkazem `node tools/guides/build-pdf.mjs "$work/seven"` s nainstalovaným Chromium pro Playwright. Hotové PDF uložte do `$export` k titulkům a videím.

## Kontrola

- `pnpm exec vitest run --config vitest.config.ts tests/adminGuides.test.tsx` kontroluje karty, texty, návaznost, náhledy a oddělení soukromých souborů od veřejného webu.
- `node tools/guides/test-media.mjs "$export" "$work/seven"` kontroluje příručku včetně taháku a všech sedm skutečných MP4 a VTT proti seznamu videí, délce WAV a časování. Chybějící soubory test zastaví. Obrazová i zvuková stopa musí odpovídat délce WAV s tolerancí jednoho snímku.
- `pnpm test:rules:access` ověřuje přístup ve vyhrazených lokálních emulátorech.

## Soukromé uložení

MP4, VTT, PDF ani zdrojové záznamy nepatří do Gitu ani do veřejné složky webu. Při samostatně schváleném nasazení uložte do Firebase Storage sedm dvojic `navody/<id>.mp4` a `navody/<id>.vtt` a `navody/justkviz-prirucka.pdf` s příslušnými typy `video/mp4`, `text/vtt` a `application/pdf`, Cache-Control `private, no-store`, bez veřejných práv a bez metadat `firebaseStorageDownloadTokens`. Ověřte CORS pro původ aplikace. Přehrávač načte jen zvolený soubor přes autorizované `getBlob` a při zavření uvolní místní URL. Pravidla vyžadují ověřený účet, aktuální relaci, aktivní členství a oprávnění číst kvízy nebo akce. Samotný odkaz rozhodčího vstup do administrace neumožňuje.
