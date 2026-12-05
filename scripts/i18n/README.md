# Tłumaczenia OMNITUX

- Kluczem jest polski tekst z kodu: `tr('Tekst {0}', x)`.
- `keys.json` to lista kluczy (numer = pozycja). `<lang>.txt` to linie `numer|tłumaczenie` (`\n` = nowa linia).
- Po zmianie: `python3 scripts/i18n/build.py en de es fr pt uk ru zh ja` (sprawdza brakujące numery i parametry `{0}`).
- `find-strings.js` pokazuje teksty w kodzie, których jeszcze nie owinięto w `tr()`.
- Teksty pluginów są w `manifest.json` każdego pluginu, w polu `locales` (`pen.txt` = angielskie źródło).
