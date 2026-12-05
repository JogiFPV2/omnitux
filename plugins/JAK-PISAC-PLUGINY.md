# Jak napisać plugin OMNITUX

Plugin to plik `.zip`. W środku leży `manifest.json` (w katalogu głównym albo w jednym folderze) i opcjonalnie skrypty.
Import: **Pluginy → Importuj .zip**. Przykład: folder `systemd`.

## manifest.json

| Pole | Opis |
| --- | --- |
| `id` | małe litery, cyfry, `.`, `-`, `_` (2–64 znaki) |
| `name`, `version`, `description`, `author` | opis |
| `icon` | nazwa ikony, np. `server`, `database`, `container`, `gauge`, `key`, `git`, `network`, `usb`, `cpu` |
| `permissions` | `wsl`, `wsl-root`, `windows`, `network`; musi obejmować każdy użyty `runtime` |
| `settings` | ustawienia z wartością `default` (to jest domyślny config) |
| `views` | widoki: `scope: "distro"` (menu „…” przy dystrybucji) albo `"global"` (menu boczne) |

Typy ustawień: `text`, `number`, `boolean`, `select` (z `options`), `password`, `textarea`.

## Skrypty

`runtime`: `wsl` (bash użytkownika), `wsl-root` (bash jako root), `powershell` (Windows).
Treść w `script` albo w pliku `file` (ścieżka w pluginie).

Dane trafiają do skryptu przez zmienne środowiskowe:

- `OMNITUX_DISTRO` – wybrana dystrybucja
- `OMNITUX_SET_<KLUCZ>` – ustawienie, klucz wielkimi literami (np. `OMNITUX_SET_JOURNALLINES`)
- `OMNITUX_ROW_<KOLUMNA>` – wartość z wiersza listy (akcje wiersza)
- `OMNITUX_INPUT` – tekst z okna `input`
- `OMNITUX_PLUGIN_DIR` – folder pluginu (w WSL jako `/mnt/...`)
- `OMNITUX_VIEW`, `OMNITUX_ACTION` – id widoku i akcji (`list` dla listy); jeden plik skryptu może obsłużyć wiele akcji przez `case`

Zawsze używaj cudzysłowów: `"$OMNITUX_ROW_UNIT"`.

## Lista

`list` wypisuje wiersze jako JSON: tablicę albo jeden obiekt na linię. `columns` mówi, co pokazać
(`style`: `text`, `mono`, `badge`). `refreshSeconds` odświeża listę automatycznie.

## Akcje

`actions` (przyciski nad listą) i `rowActions` (przy każdym wierszu). Opcje:
`confirm` (pytanie; `{kolumna}` wstawia wartość z wiersza), `input` (pole tekstowe), `danger`,
`terminal: true` (osobne okno konsoli, dla programów interaktywnych).

W widoku `global` pole `distroPicker: true` pokazuje wybór dystrybucji także dla skryptów PowerShell.
W widoku `global` akcje wiersza działają w dystrybucji z kolumny `distro` tego wiersza (jeśli jest).
Skrypty PowerShell dostają wyjście w UTF-8. Listę w PowerShell zwracaj przez `ConvertTo-Json -InputObject @($rows) -Compress`.
