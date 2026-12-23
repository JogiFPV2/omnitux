<p align="center">
  <img src=".github/assets/banner.svg" alt="OMNITUX: Linux z jednego pliku ISO" width="100%">
</p>

<p align="center">
  <a href="https://github.com/JogiFPV2/omnitux/releases/latest/download/OMNITUX-Setup.exe"><img src="https://img.shields.io/badge/Pobierz_dla_Windows-e4ee6b?style=for-the-badge&labelColor=e4ee6b&color=e4ee6b&logo=windows&logoColor=141413" alt="Pobierz dla Windows"></a>
  &nbsp;
  <a href="https://github.com/JogiFPV2/omnitux/releases/latest/download/OMNITUX-portable.exe"><img src="https://img.shields.io/badge/Wersja_przenośna-1b1b19?style=for-the-badge&logo=usb&logoColor=ecebe4" alt="Wersja przenośna"></a>
  &nbsp;
  <a href="https://jogifpv2.github.io/omnitux/"><img src="https://img.shields.io/badge/Strona-1b1b19?style=for-the-badge&logo=googlechrome&logoColor=ecebe4" alt="Strona OMNITUX"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/JogiFPV2/omnitux?style=flat-square&label=wersja&labelColor=141413&color=e4ee6b" alt="Wersja">
  <img src="https://img.shields.io/badge/Windows-10_·_11-c3b8e6?style=flat-square&labelColor=141413" alt="Windows 10 i 11">
  <img src="https://img.shields.io/badge/języki-10-a8d5c2?style=flat-square&labelColor=141413" alt="10 języków">
  <img src="https://img.shields.io/badge/pluginy-20-f2c79a?style=flat-square&labelColor=141413" alt="20 pluginów">
</p>

<br>

**OMNITUX** instaluje dowolną dystrybucję Linuxa z pliku ISO **do WSL** albo **na osobny dysk**, a potem pomaga nią zarządzać. Bez pendrive’a i bez restartu.

<p align="center">
  <img src=".github/assets/1-dystrybucje.png" alt="Dystrybucje WSL w OMNITUX" width="100%">
</p>

## Dwie drogi

<table>
<tr>
<td width="50%" valign="top">

### Obok Windowsa · WSL
Wskazujesz ISO, wpisujesz użytkownika i hasło. OMNITUX rozpakowuje system, zakłada konto, ustawia nazwę komputera i włącza systemd. Kilka minut.

<img src=".github/assets/3-instalacja-wsl-postep.png" alt="Instalacja z ISO do WSL">
</td>
<td width="50%" valign="top">

### Na własnym dysku
Czyści wybrany dysk, tworzy partycje EFI i ext4 i dodaje Linuxa do menu startowego komputera. Dysk z Windowsem zostaje nietknięty.

<img src=".github/assets/6-instalacja-na-dysk.png" alt="Instalacja na osobny dysk">
</td>
</tr>
</table>

## Co potrafi

| | |
| --- | --- |
| **Dystrybucje** | Rodziny Ubuntu, Debian, Arch, Fedora, openSUSE i inne. Pobieranie ISO w aplikacji ze sprawdzeniem SHA-256. |
| **Pulpity** | 13 środowisk: KDE Plasma, GNOME, Hyprland, niri, Sway, XFCE… W oknie, na pełnym ekranie, bezszwowo, przez WSLg albo Pulpit zdalny. |
| **Zarządzanie** | Zwijane karty z akcjami: terminal, pulpit, pliki, pakiety, eksport, klonowanie, WSL 1/2, usuwanie. |
| **Partycje** | Dzielenie, tworzenie, zmiana rozmiaru i przywracanie partycji bez restartu, także na dysku z Windowsem. Najpierw plan i podgląd, potem zapis ze sprawdzeniem po każdym kroku. |
| **Zestawy pakietów** | Popularne programy dla kilku dystrybucji naraz, z postępem, prędkością pobierania i anulowaniem. |
| **Pluginy** | 20 wbudowanych (bazy danych z Supabase, Docker, kopie zapasowe, monitor zasobów, USB w WSL…) i własne z pliku .zip. |
| **Most CLI** | `claude`, `codex`, `gh` i inne narzędzia z WSL dostępne prosto z terminala Windows. |
| **Języki** | polski, angielski, niemiecki, hiszpański, francuski, portugalski, ukraiński, rosyjski, chiński, japoński. |
| **Motywy** | Jasny, ciemny i systemowy, import motywów z [tweakcn.com](https://tweakcn.com). |

## Instalacja

1. Pobierz [`OMNITUX-Setup.exe`](https://github.com/JogiFPV2/omnitux/releases/latest/download/OMNITUX-Setup.exe) (albo [wersję przenośną](https://github.com/JogiFPV2/omnitux/releases/latest/download/OMNITUX-portable.exe)).
2. Uruchom. Aplikacja nie ma jeszcze płatnego podpisu, więc SmartScreen może zapytać: **Więcej informacji → Uruchom mimo to**.
3. Potrzebne: Windows 10 (19041+) lub 11 i WSL 2 (brak? `wsl --install`).

> [!NOTE]
> To wersja **beta**. Instalacja na osobny dysk kasuje cały wybrany dysk, więc sprawdź dwa razy, który wybierasz.

## Dla programistów

Potrzebny jest [Node.js 22 LTS](https://nodejs.org) lub nowszy.

```powershell
npm install
npm run dev
```

| Polecenie | Co robi |
| --- | --- |
| `npm run dev` | aplikacja w trybie deweloperskim z odświeżaniem na żywo |
| `npm run typecheck` | sprawdzenie typów TypeScript |
| `npm run build` | budowa do folderu `out` |
| `npm run dist` | exe w nowym folderze `dist\<wersja>-build-<numer>` (to samo robi `zbuduj-exe.bat`) |

**Wydanie:** wypchnięcie taga `v*` (np. `v1.0.0-beta`) uruchamia workflow *Wydanie*, który buduje exe na Windows i dołącza je do wydania. Strona z folderu `landing/` publikuje się na GitHub Pages przy każdej zmianie.

<details>
<summary>Struktura, log, motywy</summary>

```
src/main        proces główny Electron: okno, dialogi, PowerShell, WSL
src/preload     bezpieczny most między oknem a procesem głównym (window.omnitux)
src/shared      typy wspólne i tłumaczenia
src/renderer    interfejs React + Tailwind (komponenty w stylu shadcn/ui)
plugins         pluginy wbudowane (format: plugins/JAK-PISAC-PLUGINY.md)
landing         strona www (statyczna, bez budowania)
```

Log aplikacji: `%APPDATA%\OMNITUX\omnitux.log`. Na maszynie wirtualnej bez karty graficznej uruchom `OMNITUX.exe --no-gpu`.

Import motywu: **Motywy → Importuj z tweakcn**, wklej link do motywu albo kod CSS (bloki `:root` i `.dark`).
</details>

<p align="center"><br><sub>OMNITUX · Linux i Windows na jednym komputerze</sub></p>
