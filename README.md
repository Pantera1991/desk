<div align="center">

# desk

**Jedno okno. Wszystkie sesje agentów. Każdy projekt na swoim miejscu.**

Natywna aplikacja z siatką żywych terminali: po jednej sesji Claude Code
(albo Codex, opencode, Antigravity, Gemini, aider, Qwen Code, Pi, shell) na projekt.

![macOS](https://img.shields.io/badge/macOS-000000?style=flat-square&logo=apple&logoColor=white)
![Linux](https://img.shields.io/badge/Linux-000000?style=flat-square&logo=linux&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-000000?style=flat-square&logo=windows&logoColor=white)
![Tauri 2](https://img.shields.io/badge/Tauri-2-000000?style=flat-square&logo=tauri&logoColor=white)
![tmux](https://img.shields.io/badge/sesje-tmux-000000?style=flat-square&logo=tmux&logoColor=white)

[Funkcje](#funkcje) · [Skróty](#skróty) · [Instalacja](#instalacja) · [Rozwój](#rozwój)

</div>

<br>

![desk: trzy projekty, dwie sesje Claude Code, testy, serwer dev i historia gita w jednym oknie](docs/screenshot.png)

<br>

<table>
<tr>
<td width="33%" valign="top">

**Sesje przeżywają okno**

Każda sesja żyje w tmux na prywatnym sockecie. Zamykasz desk, otwierasz znowu: kafelki wracają w tym samym układzie. Po restarcie komputera też, a Claude wraca do swojej ostatniej rozmowy.

</td>
<td width="33%" valign="top">

**Stan widać od razu**

Hooki Claude Code mówią, kto pracuje, kto czeka, a kto jest bezczynny. Dołączane przez `claude --settings`, więc Twoja konfiguracja zostaje nietknięta.

</td>
<td width="33%" valign="top">

**Zero tokenów**

Okno nie wywołuje żadnych modeli. Limity planu czyta z plików, które agenci i tak zapisują lokalnie.

</td>
</tr>
</table>

---

## Funkcje

### Podgląd obok sesji

![Panel podglądu: plan w Markdown z diagramem mermaid, checklistą i tabelą obok sesji Claude, reszta sesji jako mini karty po lewej](docs/panel.png)

⌘W otwiera panel obok terminali. Kliknięty link (strona, `localhost`, plik) otwiera się w nim, a ⌥-klik
w przeglądarce. W Opcjach (Terminal i linki) można to odwrócić albo wyłączyć zwykły klik: wtedy link
otwiera dopiero ⌘-klik (panel) lub ⌥-klik (przeglądarka). Klikalne są też ścieżki względne, np. `docs/plan.md`, liczone od folderu projektu kafelka.

- **Pokazuje** strony, obrazki, PDF, Markdown z diagramami mermaid, pliki `.mmd`, JSON, CSV i TSV jako
  tabelę oraz kod i tekst.
- **Edytuje** kod i tekst od razu, z kolorowaniem składni w kolorach motywu. Markdown, diagramy
  i tabele startują jako podgląd, a ✎ przełącza je na edytor. ⌘S zapisuje, ⌘Z / ⌘⇧Z cofa i ponawia.
- **Pasek adresu** działa jak w przeglądarce: wstecz, odśwież, wpisany adres albo ścieżka. Globus
  u góry otwiera panel od razu z paskiem.
- **Strony poza desk:** ↗ otwiera stronę w Brave, a gdy go nie ma w Chrome (do zmiany w Opcjach,
  także na przeglądarkę systemową), a plik w jego domyślnym programie. Panel nie ma rozszerzeń, więc
  przy polu hasła pasek proponuje „🔑 Zaloguj w Brave (Bitwarden)”.
- **Reszta sesji** czeka po lewej jako mini karty ze stanem i ostatnimi liniami. Klik albo ⌘1–9
  przenosi sesję do środka.

### Dropdown z góry ekranu

![desk zadokowany u góry ekranu jako dropdown: trzy kolumny sesji na całą szerokość](docs/dropdown.png)

⌘` z dowolnej aplikacji: desk zjeżdża z góry ekranu, na którym jest kursor, jak okno iTerm na skrót.
Na całą szerokość, nad innymi oknami i na każdym biurku. Pasek menu zostaje od aplikacji, w której
pracujesz, a desk znika wtedy z Docka i ⌘Tab. Drugie ⌘` chowa go i wraca do poprzedniej aplikacji;
klik w inną aplikację też go chowa. Przeciągnięta dolna krawędź ustawia wysokość na stałe.

Opcje → Dropdown: wysokość, czas animacji, chowanie przy utracie fokusu i wyłączenie (przywraca zwykłe
okno). Na Windows i Linuksie skrót to Ctrl+`, włączany w Opcjach.

### Pełny ekran z zakładkami

![Sesja Claude na pełnym ekranie, nad nią zakładki wszystkich sesji z ⌘1–9](docs/fullscreen.png)

⌘E (albo ⌘↵) daje kafelkowi całe okno, a ⌘Esc wraca do siatki. Nad nim pasek zakładek: kropka stanu,
projekt, rodzaj sesji i skrót. Klik w zakładkę przełącza sesję, a zamknięcie kafelka zostawia pełny
ekran na sąsiednim.

Przy wielu projektach ikona folderu na końcu paska grupuje zakładki jak ramka w zakładkach: u góry
jeden projekt na zakładkę (kropka pokazuje, czy któraś z jego sesji pracuje albo czeka), pod nim
sesje wybranego projektu. Klik w projekt wraca do jego ostatniej sesji. Wybór zostaje w układzie.

Na pełnym ekranie każdy projekt liczy swoje sesje od 1: ⌘1–9 skacze do sesji pokazanego projektu,
a ⌘← / ⌘→ do poprzedniego i następnego projektu (do jego ostatniej sesji). W zakładkach po projektach
sąsiednie projekty mają przy nazwie ⌘← i ⌘→, a w jednym rzędzie numery innych projektów są przygaszone.
Po ⌘Esc wraca zwykła numeracja całej siatki. W polu tekstowym i w edytorze ⌘← / ⌘→ zostają skokiem na
początek i koniec linii.

Zakładki przeciągniesz w inne miejsce. Sesja zmienia miejsce wśród sesji swojego projektu, a projekt
(albo sesja upuszczona przy innym projekcie) przenosi całą ramkę, bo sesje projektu stoją razem.
Ta kolejność to ⌘1–9 i kolejność ramek w siatce: kolumny zostają, ramki przesuwają się po nich jak
tekst. Puszczenie zakładki daleko od paska niczego nie zmienia.

### Skróty pod Ciebie

![Opcje, zakładka Skróty: lista akcji z ich skrótami, każdy do zmiany](docs/shortcuts.png)

Każdy skrót desk zmienisz w Opcje → Skróty: kliknij skrót i naciśnij nowy, ↺ wraca do domyślnego.
Zajęty skrót (inna akcja, ⌘C / ⌘V, ⌘Z...) desk odrzuca z komunikatem, a nowe skróty od razu widać
w dolnym pasku i podpowiedziach.

### Motywy

<table>
<tr>
<td width="50%"><img src="docs/themes.png" alt="Opcje, zakładka Ogólne: 16 motywów do wyboru"></td>
<td width="50%"><img src="docs/light.png" alt="desk w jasnym motywie GitHub Light"></td>
</tr>
</table>

16 motywów, ciemnych i jasnych: desk, Cursor Dark, One Dark, Dracula, Monokai, Nord, Tokyo Night,
Catppuccin (Mocha, Latte), Gruvbox, Rosé Pine, Solarized (Dark, Light), GitHub (Dark, Light), Ayu Light.
Zmieniają okno i terminale od razu.

### Wszystko inne

| | |
|---|---|
| **Projekty** | Sam znajduje repo git i projekty z `~/.claude/projects`. Worktree są pod repo głównym: scalone zwinięte w jeden wiersz, `⌘⌫` usuwa niepotrzebne; zmiany w usuwanym worktree odkłada do `git stash` albo, gdy klikniesz, usuwa razem z nim. Przy projekcie widać, z jakiego repo pochodzi (albo „tylko lokalnie” czy „bez gita”) i ile zajmuje na dysku razem ze swoimi worktree; nazwa repo znajduje projekt także wtedy, gdy folder nazywa się inaczej. Szyna po lewej stronie ⌘P zawęża listę do widoku: Aktywne (otwarty kafelek albo sesja w tle), Częste (najczęściej otwierane z palety w ostatnich 30 dniach), Start z aplikacją, worktree (wszystkie, ze zmianami, do sprzątania z sumą miejsca) i pochodzenie; `⌃Tab` przechodzi po widokach, a w widokach worktree `⌘⇧⌫` usuwa naraz wszystkie scalone z listy, po potwierdzeniu. Gdy w widoku nic nie pasuje do wpisanego tekstu, paleta szuka we wszystkich projektach. Ręcznie dodasz dowolny folder. |
| **Nowy projekt** | ⌘N tworzy folder (opcjonalnie `git init`) i od razu otwiera w nim sesję. |
| **Klonowanie z GitHuba** | ⌘P i ⌘N podpowiadają Twoje repozytoria i repozytoria Twoich organizacji (przez GitHub CLI, `gh`); wybrane klonuje do folderu projektów. Dokładna nazwa repozytorium i Enter klonują je także wtedy, gdy lista jeszcze się wczytuje albo repozytorium powstało przed chwilą: zanim desk założy pusty folder, pyta GitHuba. W oknie ⌘N repozytorium o wpisanej nazwie jest od razu zaznaczone, a ↑ je odznacza. Opcje → Ogólne → GitHub pokazuje, czy `gh` jest zainstalowany i zalogowany i ile repozytoriów widać, łączy z GitHubem jednym przyciskiem (kod do wpisania na github.com), a „Sprawdź teraz” od razu dociąga świeżo założone repozytorium. |
| **Autostart** | W Opcjach wybierasz projekty, które startują z desk. Domyślnie żaden. |
| **Agenci** | Claude Code, Codex, opencode, Antigravity (Gemini 4 Neon High), Gemini, aider, Cursor, Qwen Code, Pi, shell, a w Opcjach także własne komendy. Tab w palecie przełącza agenta. |
| **Druga sesja** | Kilka sesji w jednym projekcie (⌘D), w jednej ramce projektu: pod sobą, obok siebie albo w zakładkach (ikony w nagłówku ramki). ⌘T dokłada do niej zwykły terminal. |
| **Rozmowa** | ⌘R: czat o czymkolwiek, bez projektu, każdy we własnej ramce i czystym folderze. Zachowanie ustawiasz w `rozmowa/CLAUDE.md` w danych desk. |
| **Ostatnie rozmowy** | ⌘S: rozmowy Claude z projektu aktywnego kafelka, od najnowszej, z tytułem i branchem. Wybrana wraca w nowym kafelku (`claude --resume`), a otwarta tylko dostaje fokus. |
| **Zapisane rozmowy** | Nazwa kafelka z Claude (✎) zapisuje jego rozmowę. W ⌘S zapisane stoją na górze, zawsze wszystkie, pod Twoją nazwą, a wybrana wraca z tą nazwą także po zamknięciu kafelka i restarcie. ⌘↵ albo ✎ w ⌘S nazywa rozmowę, ⌘⌫ albo × usuwa ją z zapisanych. Po `/clear` nazwa zostaje przy starej rozmowie. |
| **Sugestie nazw** | Po pierwszym prompcie w kafelku Claude desk podpowiada nazwę obok etykiety (✦): to tytuł, który Claude Code sam nadaje rozmowie, więc nic nie trzeba ustawiać. Klik w podpowiedź nazywa kafelek (i zapisuje rozmowę jak ✎), × ją odrzuca, a ✎ zaczyna od niej. Kafelka nazwanego ręcznie przed pierwszym promptem desk nie rusza. Gdy kolejny prompt zaczyna zupełnie inną pracę, desk podpowiada nową nazwę, także przy nazwanym kafelku; to rozpoznaje model z „Poprawiania promptu” (Opcje), gdy jest włączone, więc bez niego podpowiedź jest tylko po pierwszym prompcie i po `/clear`. Krótkich odpowiedzi („tak”, „popraw to”) desk nie sprawdza. Wyłączysz w Opcje → „Sugeruj nazwę kafelka Claude”. |
| **Sesje w tle** | ⌘Q zamyka kafelek, a sesja działa dalej. Gdy takie są, górny pasek pokazuje „N w tle”, a ⌘Y (albo klik w licznik) otwiera ich listę: ↵ otwiera sesję w kafelku, ⌘⌫ albo ✕ ją zabija, „Zabij wszystkie” kończy resztę. Przy zamykaniu desk (⏻) widać, które sesje zostaną, i można zabić wszystkie naraz. |
| **Limity** | Górny pasek: zużycie planu (5h / 7d) dla otwartych agentów, z czasem do resetu (↻2h13m). Claude z konta co 5 min i ze status line sesji, Codex z `~/.codex/sessions`, Antigravity z limitów raportowanych przez CLI w otwartym kafelku (odświeżysz je komendą `/usage`). Kolor z najgorszego limitu: ocena Anthropic, a bez niej bursztyn od 70% i czerwień od 90%; kropka, gdy ostrzega coś, czego licznik nie pokazuje (limit modelu, np. Fable, albo tempo). |
| **Szczegóły limitów** | Klik w licznik otwiera dymek (zakładki albo wszystko naraz, Opcje → Statystyki AI). **Teraz**: tempo i prognoza, czy limit skończy się przed resetem, dzienny budżet tygodnia, limity modeli i resety do `/limit-reset`. **Sesje**: model, koszt (cennik API, nie rachunek), cache i szacowany udział każdej sesji w oknie 5 h, liczony z kosztu sesji desk albo z transkryptów Claude Code. **Historia**: ostatnie 24 h i tydzień dzień po dniu; najechanie na słupek 24 h mówi, ile ma i od kiedy trwa jego okno 5 h, a kliknięcie pokazuje koszt i tokeny per model od początku tego okna (z transkryptów Claude Code). desk trzyma historię 8 dni w `usage-history.jsonl` w swoich danych. |
| **Układ** | Ramki stoją tam, gdzie je przeciągniesz (przy brzegu kolumny powstaje nowa), a linie między kolumnami, ramkami i sesjami zmieniają rozmiar. Nowy projekt trafia w wolne miejsce, a ⌘L układa wszystko od nowa. W Opcjach wyłączysz dokładanie kolumn i ustawisz ich liczbę ręcznie. |
| **Okno** | Otwiera się tam, gdzie je zamknięto: ten sam monitor, miejsce i rozmiar. Gdy monitora nie ma, okno otwiera się domyślnie. |
| **Kafelek** | Projekt w swoim stonowanym kolorze, branch git (klik przełącza przez `git switch`, który przy niezapisanych zmianach odmawia) i stan. Powiadomienie, gdy sesja czeka, a okno nie ma fokusu. |
| **Prawy klik** | Trafia do programu, który obsługuje mysz (vim, htop). Menu tmuxa (podział, zamiana, zamknięcie panelu) włączysz w Opcje → Ogólne. |
| **Kopiuj i wklej** | Zaznaczenie trafia do schowka (także z tmux). ⌘C / ⌘V, a na Windows i Linuksie Ctrl⇧C / Ctrl⇧V. Program zmieni schowek tylko do 3 s po Twoim kliknięciu albo klawiszu w kafelku (np. `/copy` w Claude), każda zmiana pokazuje komunikat, a czytać schowka nie może. |
| **Komunikaty** | W prawym górnym rogu, pod paskiem, najnowszy na górze. Ikona i kolor mówią, czy to potwierdzenie, informacja, ostrzeżenie czy błąd. Błąd zostaje, aż go zamkniesz, i ma „Kopiuj błąd”; reszta znika sama (cienki pasek pokazuje, ile zostało, a najechanie wstrzymuje). Niektóre mają przycisk, np. „Przywróć” sesję, która się skończyła, albo „Zainstaluj” nową wersję. Dzwonek w dolnym pasku liczy ostrzeżenia i błędy, które mogły umknąć (czerwona kropka: błąd), i otwiera listę ostatnich 50 komunikatów z godziną. Przyciski nad listą (Sesje, Projekty, Temperatura, Kawa, Aktualizacje, Schowek, Inne, z liczbą przy każdym) pokazują komunikaty tylko z jednego tematu, a „Wyczyść widoczne” usuwa tylko je, np. same „Skopiowano do schowka”. |
| **Czcionka** | ⌘= większa, ⌘- mniejsza, ⌘0 zwykła. Rozmiar w px ustawisz też w Opcjach. |
| **Szukaj w terminalu** | ⌃⌘F (Ctrl+Alt+F na Windows i Linuksie): pasek w prawym górnym rogu kafelka szuka w całej historii sesji, nie tylko na ekranie. ↵ idzie wyżej (starsze), ⇧↵ niżej (nowsze), licznik mówi, ile jest trafień. Małe litery: bez względu na wielkość liter, z wielką literą: dokładnie. Tekst zaznaczony w terminalu trafia od razu do pola. Esc albo pierwszy klawisz wpisany w terminal zamyka pasek i wraca do bieżącego wyjścia. W sesjach tmux szuka sam tmux (tryb kopiowania, do 50 000 linii), na Windows terminal desk. |
| **Pliki** | ⌘F: drzewo plików projektu (z `git ls-files`, bez `node_modules`). Filtr po nazwie, `?tekst` szuka w treści. Klik pokazuje plik w podglądzie, dwuklik otwiera edytor. Folder ma akcje: dodaj do sesji (`@ścieżka`), terminal tutaj, pokaż w Finderze i otwórz w edytorze. Ta ostatnia otwiera folder jako projekt (`subl folder`, `code folder`) w programie z Opcje → Terminal i linki → Edytor plików. Skrót do otwarcia tak projektu aktywnego kafelka ustawisz w Opcje → Skróty („otwórz projekt aktywnego kafelka w edytorze plików”); domyślnie go nie ma. |
| **Edytory zewnętrzne** | Jak w Notepad++: Opcje → Terminal i linki → Edytory zewnętrzne. Każdy wiersz to nazwa, program (`code`, pełna ścieżka albo na macOS aplikacja `.app`, wybierzesz ją przyciskiem …) i rozszerzenia, np. `md, markdown`. Plik z takim rozszerzeniem otwiera się w tym programie, a nie w aplikacji wybranej przez system (np. `.md` w Xcode): link otwarty poza desk, ↗ w panelu, dwuklik w drzewie i Szukaj w plikach. Każdy program jest też w menu pod prawym przyciskiem w drzewie plików (Otwórz w…). Powłok, interpreterów i terminali desk nie przyjmie: uruchomiłyby plik, zamiast go otworzyć. |
| **Git** | Gałąź na górnym pasku otwiera osobne okno z drzewem branchy i grafem historii aktywnego projektu. Prawy klik na branchu: Przełącz, Merge 'X' into 'bieżący', Nowy branch od bieżącego i Push. Push, Fetch i ⟳ są na górze okna. Push (z góry okna albo z menu brancha) najpierw pokazuje podgląd jak w PhpStorm: `branch → remote : branch`, commity do wysłania i drzewo zmienionych plików (klik w commit pokazuje tylko jego pliki), a na dole „Wyślij tagi” (wszystkie albo z bieżącego brancha). Enter wysyła, Esc anuluje. Push zawsze idzie na branch o tej samej nazwie. Push nie pyta o nic w tle, a gdy potrzebuje hasła, daje „Push w terminalu”, który wpisuje komendę w kafelek projektu. |
| **Uruchom** | ⌘U albo ▶: skrypty z `package.json` (pnpm/yarn/npm/bun według lockfile), `cargo run`/`test`, cele `Makefile`, `docker compose up`, Django. Link `localhost` z wyjścia otwiera podgląd. |
| **Kawa** | ⌘K: komputer nie zaśnie. Drugie ⌘K: także przy zamkniętej klapce. Wyłącza się sama przy przegrzaniu albo baterii ≤15%. Działa na macOS, Windows i Linuksie. |
| **Temperatura** | Górny pasek: temperatura procesora (żółta 10°C przed progiem, czerwona od progu; własny zakres, np. żółta od 80°C i czerwona od 90°C, ustawisz w Opcje → Temperatura i kawa). Kliknięcie wysuwa spod paska panel procesora (tak jak limity AI): w trzech pierścieniach temperatura, użycie procesora i średnie obciążenie, pod nimi historia użycia z ostatnich 10 minut, podział na użytkownika, system i bezczynność, średnie obciążenie z 1, 5 i 15 minut oraz procesy, które najbardziej obciążają procesor. Przy procesach z sesji desk stoi nazwa karty, a kliknięcie ją otwiera; na górze listy jest karta, która obciąża najbardziej. Póki panel jest otwarty, odświeża się co 2 s; przycisk na dole otwiera ustawienia temperatury. Które części panelu widać, wybierasz w Opcje → Temperatura i kawa → Panel procesora (domyślnie wszystkie, wybór zostaje na tym komputerze); bez top procesów desk w ogóle nie sprawdza procesów, a opis stanu z przyciskiem Wznów po awaryjnym zatrzymaniu pokazuje się zawsze. Co desk robi przy przegrzaniu, wybierasz w Opcje → Temperatura i kawa: nic, zwalnia sesje (domyślnie), wiatraki i zwalnianie albo tylko wiatraki. **Zwalnianie:** gdy przez 15 s temperatura trzyma się powyżej progu (domyślnie 75°C), desk zwalnia pracę w swoich sesjach: testy, buildy i wszystko, co uruchamia agent, działają dalej, tylko wolniej (↓ przy temperaturze). Tego, w czym piszesz (powłoka, agent, edytor), nie zwalnia, więc pisanie się nie zacina. Innych programów nie rusza. Działa na macOS, Windows i Linuksie. Pełna moc sesji wraca 7°C niżej. **Wiatraki** (macOS na Apple Silicon), tylko w trybie, który sam wybierzesz: ustawiasz do 4 stopni „od X °C → Y%” (obroty 40–100%, domyślnie jeden: od 70°C na 100%), są też gotowe zestawy i wykres (zaznacza bieżącą temperaturę, próg zwalniania i, gdy jest włączone, próg awaryjnego zatrzymania). desk patrzy na średnią z 15 s: w górę wchodzi od razu, a każdy stopień schodzi niżej dopiero 7°C pod swoim progiem i nie częściej niż co minutę (oba ustawisz w Opcjach: zapas 0–15°C, przy 0 stopień schodzi, gdy tylko temperatura spadnie pod jego próg; czas od 15 s do 5 min); poniżej pierwszego progu wiatraki zawsze wracają do auto, czyli pod kontrolę macOS. Bieżące obroty widać przy temperaturze (≋ 70%). Za pierwszym razem macOS raz pyta o hasło administratora. Wiatraków, którymi steruje inny program (Stats, Macs Fan Control), desk nie rusza. **Awaryjne zatrzymanie** (domyślnie wyłączone): gdy średnia z 15 s najgorętszego czujnika (rdzenie procesora, te same co w Stats, albo czujnik desk, który pod obciążeniem pokazuje nawet o 25°C mniej) dojdzie do ustawionego progu (domyślnie 90°C), a od razu, gdy macOS zgłosi krytyczną temperaturę, desk zamraża pracę we wszystkich sesjach: agenci, testy i buildy stoją, nic nie ginie, a przy temperaturze jest ⏸ i przycisk ▶ Wznów (do tego powiadomienie). Praca rusza dopiero po kliknięciu Wznów, gdy procesor zejdzie 5°C pod próg, albo po wyłączeniu opcji; samo ostygnięcie jej nie wznawia. Program wpisany ręcznie w powłoce działa dalej (zatrzymanie oddałoby terminal powłoce), stoi to, co uruchomił. Zamknięcie desk wznawia wszystko. |
| **Język** | Polski albo angielski. Pierwsze uruchomienie bierze język systemu (polski, a każdy inny to angielski), zmienisz go w Opcje → Ogólne. |
| **Blokada** | ⌘B: terminale widać, ale nic nie wpiszesz, dopóki nie odblokujesz: Touch ID albo hasło na macOS, Windows Hello na Windows, hasło konta na Linuksie. |

---

## Skróty

| Okno | | Kafelki | |
|---|---|---|---|
| ⌘P | projekty (paleta) | ⌘1–9 | skok do kafelka (na pełnym ekranie: do sesji pokazanego projektu) |
| ⌘N | nowy projekt | ⌘E / ⌘↵ | ekran pełny, ⌘Esc wraca |
| ⌘D | druga sesja w projekcie | ⌘J | zwiń do nagłówka z ostatnią linią (⌘J albo klik rozwija) |
| ⌘T | terminal w projekcie kafelka | ⌘Q | zamknij kafelek (sesja zostaje) |
| ⌘F | pliki projektu | ⌘⇧Q | zabij sesję |
| ⌘U | uruchom (dev serwer, testy...) | ✎ | nazwij kafelek (albo prawy klik na tytule), pusta nazwa wraca do domyślnej |
| ⌘R | rozmowa | ⌘L | ułóż ramki od nowa |
| ⌘S | zapisane i ostatnie rozmowy Claude w projekcie | ⌘⇧T | przywróć zamknięty kafelek |
| ⌘Y | sesje w tle (bez kafelka) | ⌘← / ⌘→ | poprzedni / następny projekt |
| ⌘W | podgląd obok | **Terminal** | |
| ⌘K | kawa | ⌘= / ⌘- / ⌘0 | czcionka większa / mniejsza / zwykła |
| ⌘B | blokada | ⌘C / ⌘V | kopiuj zaznaczenie / wklej |
| | | ⌃⌘F | szukaj w terminalu (Ctrl+Alt+F na Windows i Linuksie) |
| ⌘` | dropdown z góry ekranu | | |
| ⌘O | opcje | | |
| ⏻ | zamknij desk z dropdownu (z potwierdzeniem; skrót przypiszesz w Opcjach) | | |

W palecie: ↵ otwiera, ⌘↵ włącza lub wyłącza autostart, ⌘⌫ zabija sesję, Tab wybiera agenta. ⇧↑ / ⇧↓ albo ⇧ z kliknięciem zaznacza kilka worktree: ↵ otwiera je wszystkie, ⌘⌫ usuwa je po jednym pytaniu, Esc odznacza. ← / → (gdy nic nie jest wpisane) zwijają i rozwijają worktree repo i grupę scalonych, a ⌘← / ⌘→ wszystko naraz, także przy wpisanym tekście (znalezione worktree chowają się pod swoje projekty).
Zwykłe Esc trafia do terminala, więc dalej przerywa Claude. desk zamyka się z menu (desk › Quit desk), a w dropdownie przyciskiem ⏻ na górnym pasku.
⌘⇧Q desk przejmuje, zanim zrobi to macOS, więc skrót nie wylogowuje z systemu.
⌃⌘F to w macOS zwykle pełny ekran okna: w desk szuka w terminalu, a pełny ekran zostaje w menu Window (bez skrótu) i pod zielonym przyciskiem okna.

Wszystkie poza ⌘1–9, kopiuj / wklej, klawiszami palety i ⌘S w edytorze zmienisz w Opcje → Skróty.
Na Windows i Linuksie ⌘ to Ctrl⇧ (Ctrl⇧P, Ctrl⇧D...), a zabicie sesji to Ctrl⇧⌫.

---

## Instalacja

Gotowe paczki są w [Releases](https://github.com/knehrybecki/desk/releases):

| System | Paczka |
|---|---|
| macOS (Apple Silicon, M1 i nowsze) | `.dmg` |
| Linux | `.deb`, `.AppImage` |
| Windows 10/11 | `*-setup.exe` |

Aplikacja nie jest podpisana, więc na macOS po skopiowaniu do Applications uruchom raz:

```bash
xattr -dr com.apple.quarantine /Applications/desk.app
```

### Wymagania

- macOS, Linux (webkit2gtk 4.1) albo Windows 10/11 (WebView2).
- **tmux przychodzi z desk:** jest w aplikacji na macOS i w AppImage, a paczka `.deb` instaluje go
  z repozytorium systemu. Twój własny `tmux` (3.2+) w PATH ma pierwszeństwo. Bez żadnego sesje kończą
  się razem z desk (jak na Windows), a okno o tym mówi.
- **Agentów nie instalujesz ręcznie.** Pierwszy kafelek z brakującym agentem uruchamia jego oficjalny
  instalator (Claude Code, Cursor, Antigravity, opencode, aider i Pi przez `curl`, Codex, Gemini i Qwen Code przez `npm`, więc
  potrzebny jest Node.js), a potem samego agenta. W palecie taki agent ma znak ↓. desk bierze PATH
  z Twojej powłoki logowania, a do tego `~/.local/bin` i `~/.opencode/bin`.

### Aktualizacje

desk sprawdza, czy w Releases jest nowsza wersja, zaraz po starcie i potem co 30 minut (Opcje →
Wersja → „Sprawdź teraz” sprawdza od razu). Repozytorium jest prywatne, więc pyta przez GitHub
CLI (`gh`, zalogowane kontem z dostępem); bez `gh` nie ma powiadomień, a Opcje mówią dlaczego. Nowa
wersja pojawia się u góry jako `↑ 0.1.x` i w Opcje → Wersja z przyciskiem „Zainstaluj”, a komunikat
o niej wyskakuje raz na wersję. Gdy nowej wersji nie ma, Opcje mówią, kiedy ostatnio sprawdzono.
Kliknięcie pobiera nową wersję, podmienia aplikację i uruchamia ponownie:

- macOS: podmienia `desk.app` tam, gdzie leży; sesje w tmux działają dalej,
- Windows: uruchamia nowy instalator; sesje w oknie desk się kończą,
- Linux: podmienia plik `.AppImage`; przy instalacji z `.deb` otwiera stronę wydania.

<details>
<summary><b>Windows</b></summary>

- **Sesje działają bez tmux:** trzyma je sam desk (ConPTY), więc kończą się po zamknięciu desk.
  Zamknięcie kafelka (Ctrl⇧Q) zostawia sesję, dopóki desk jest otwarty.
- **Skróty to Ctrl+Shift+litera** zamiast ⌘. Zwykłe Ctrl+C trafia do programu w terminalu,
  a kopiowanie i wklejanie to Ctrl⇧C / Ctrl⇧V. Tak samo jest na Linuksie.
- **Agenci działają w PowerShellu** (pwsh, jeśli jest zainstalowany) i po wyjściu z agenta zostaje
  PowerShell.
- **Hooki i status line uruchamiają sam `desk.exe`**, więc nie potrzeba sh. Limity Claude działają,
  a status line z `~/.claude/settings.json` wywołuje się przez Git Bash albo PowerShell, tak jak robi
  to Claude Code.
- **Kawa** trzyma komputer obudzonym. Tryb z klapką ustawia w planie zasilania „po zamknięciu
  pokrywy: nic nie rób” (`powercfg`, bez uprawnień administratora). Poprzednie ustawienie wraca po
  wyłączeniu kawy, a także wtedy, gdy desk się zamknie albo padnie.
- **Blokada** odblokowuje się przez Windows Hello (PIN, odcisk palca albo twarz). Bez Windows Hello
  ustaw PIN w Ustawienia → Konta → Opcje logowania.

</details>

<details>
<summary><b>Bezpieczeństwo i prywatność</b></summary>

- **Kawa z klapką (macOS)** używa `pmset -a disablesleep`. Za pierwszym razem macOS pyta o hasło
  administratora i desk zapisuje regułę `/etc/sudoers.d/desk-pmset`, która pozwala tylko na
  `pmset -a disablesleep 1` i `0`. Później nie pyta. Regułę usuwasz w Opcje → Kawa. Jeśli desk zginie
  w trakcie, osobny strażnik przywraca usypianie.
- **Kawa na Linuksie** używa `systemd-inhibit` (z klapką: `handle-lid-switch`), a przegrzanie
  i baterię czyta z `/sys`.
- **Wiatraki (macOS)** zapisuje mały program `desk-fans` z paczki desk, bo SMC przyjmuje zapis tylko od
  roota. Gdy sam wybierzesz tryb z wiatrakami, macOS raz pyta o hasło administratora, a desk instaluje
  go jako `/Library/PrivilegedHelperTools/pl.makarowski.desk.fans` (właściciel root, po sprawdzeniu
  sumy SHA-256 kopii) z regułą `/etc/sudoers.d/desk-fans`, która pozwala tylko na `level 40`, `level 50` … `level 100`
  i `auto`. Żadnej innej wartości ani klucza SMC nie da się nim zapisać. Reguła działa dla każdego
  programu tego użytkownika, więc każdy z nich może też ustawić wiatraki wolniej, niż chciałby macOS
  (do 40% maksymalnych obrotów); procesor dalej chroni jego własne dławienie, które zwalnia go przy
  przegrzaniu. Odczyt wiatraków nie wymaga uprawnień.
  Zgodę usuwasz w Opcje → Temperatura i kawa. Gdy desk się zamknie albo zginie, osobny strażnik przywraca auto.
- **Temperatura** na macOS pochodzi z czujników procesora przez IOKit (jak w Stats czy macmon, bez
  uprawnień administratora), a zwalnianie to `setpriority(PRIO_DARWIN_BG)`, czyli to samo co
  `taskpolicy -b`. Na Windows desk czyta licznik „Thermal Zone Information” i włącza EcoQoS (tryb
  efektywności z Menedżera zadań). Na Linuksie czyta `/sys` (hwmon, strefy termiczne) i przenosi
  procesy sesji do zakresu systemd użytkownika `desk-sessions.scope` z limitem CPU na połowę rdzeni
  (`busctl --user`). Zwalnia tylko procesy uruchomione w sesjach desk, a przy zamknięciu desk
  przywraca im pełną moc. Pełną moc zawsze mają powłoki sesji i program, który powłoka uruchomiła,
  dopóki jego terminal przyjmuje pojedyncze klawisze (agent, edytor); zwalniane jest to, co taki
  program uruchamia. Program uruchomiony z powłoki bez trybu pojedynczych klawiszy (`pnpm test`)
  jest zwalniany w całości. Na Windows desk nie zna trybu konsoli, więc program uruchomiony
  z powłoki zawsze ma pełną moc.
- **Awaryjne zatrzymanie** na macOS i Linuksie wysyła `SIGSTOP` (a przy wznowieniu `SIGCONT`) do
  procesów uruchomionych w sesjach, a na Windows wstrzymuje ich wątki (`SuspendThread`, jak „Wstrzymaj
  proces” w Monitorze zasobów). Pomija procesy samych sesji (tmux i tak by je obudził), zadania, które
  powłoka uruchomiła z kontrolą zadań (zatrzymane oddałyby jej terminal i po wznowieniu zostały w tle),
  oraz to, co już było zatrzymane (Ctrl+Z). Wznawia dokładnie to, co zatrzymał; ich numery trzyma
  w `halted-pids`, więc po awarii desk następne uruchomienie je wznawia.
  Na macOS patrzy na najgorętszy z dwóch odczytów: rdzenie procesora z SMC (te klucze, z których Stats
  liczy „Hottest CPU”, lista dla M1–M6 i A18 Pro; sam odczyt, bez uprawnień) i czujnik desk (IOHID
  `PMU tdie*`), a krytyczny `NSProcessInfo.thermalState` zatrzymuje od razu. Na Macu z Intelem desk
  nie odczytuje temperatury, więc tam zatrzymuje tylko stan krytyczny. Na Linuksie i Windows patrzy na
  ten sam czujnik procesora co pasek.
- **Panel procesora** na macOS czyta użycie całego procesora z `host_statistics`, a czas procesora
  każdego procesu z `ps` (widzi też procesy systemu); na Linuksie z `/proc/stat` i `/proc/<pid>/stat`,
  na Windows z `GetSystemTimes` i `GetProcessTimes`. Windows nie liczy średniego obciążenia, więc panel
  ma tam dwa pierścienie. Historię desk zapisuje co 5 s także przy zamkniętym panelu (jeden odczyt
  licznika), a procesy porównuje tylko wtedy, gdy panel jest otwarty. Procent procesu to procent
  jednego rdzenia, jak w Monitorze aktywności.
- **Blokada** chroni sesje desk, a nie cały komputer: inny program działający jako Ty nadal może
  podłączyć się do `tmux -L desk`. Cały komputer blokuj ekranem blokady systemu. Na Linuksie hasło
  konta sprawdza PAM (tak jak wygaszacze ekranu).
- **Limity Claude** desk co 5 minut pobiera sam z Anthropic (to samo zapytanie co `/usage` w Claude
  Code, bez modelu i bez tokenów), używając loginu Claude Code: na macOS z pęku kluczy
  (`Claude Code-credentials`), gdzie indziej z `~/.claude/.credentials.json`. Token idzie tylko do
  `api.anthropic.com`; desk go nie odświeża ani nie zapisuje. Do tego dochodzą odczyty ze status line
  sesji desk (świeże po każdej turze), a wygrywa najświeższy: sesja liczy się dopiero wtedy, gdy
  odpowiedziała po ostatniej odpowiedzi Anthropic, więc bezczynna sesja nie trzyma starej liczby,
  np. po resecie limitu kupionym na claude.ai. Bez loginu zostają same sesje. Twoja własna status
  line działa dalej: desk ją wywołuje.
- **Udział sesji z transkryptów** (Opcje → Statystyki AI) desk liczy lokalnie: czyta tokeny
  z `~/.claude/projects` i wycenia je według cennika API z 14.11.2026. Treści rozmów nie zapisuje
  ani nigdzie nie wysyła.
- **Podgląd lokalnych plików** widzi tylko folder podglądanego pliku i nie ma dostępu do API desk.
  Markdown i inne dokumenty desk renderuje sam: ich własne skrypty się nie uruchamiają (mermaid jest
  wbudowany, działa bez internetu).

</details>

---

## Rozwój

```bash
pnpm install
pnpm tauri dev          # uruchomienie w trybie deweloperskim
pnpm check              # tsc, eslint, vitest, clippy, cargo test
pnpm tauri build        # macOS: src-tauri/target/release/bundle/macos/desk.app
```

Dane: `~/Library/Application Support/desk/` (macOS) albo `~/.local/share/desk/` (Linux): `layout.json`,
`state/`, ustawienia hooków, skrypty `desk-hook.sh` / `desk-statusline.sh` i `tmux.conf`. Hooki opisuje
[docs/hooks.md](docs/hooks.md). `DESK_SUPPORT_DIR` wskazuje inny folder danych, np. dla drugiej,
testowej instancji.

Napisy interfejsu są w `src/locales/` (`pl.ts` wyznacza klucze, `en.ts` musi mieć wszystkie), komunikaty
z Rusta w makrze `tr!` (`src-tauri/src/i18n.rs`). Nowy język: kolejny plik w `src/locales/` i wpis w
`LANGUAGES` w `src/i18n.ts`.

Release: push tagu `v*` uruchamia `.github/workflows/release.yml`, który buduje wersje na macOS
(Apple Silicon, `.app` + `.dmg`), Linux (`.deb` + `.AppImage`) i Windows (`setup.exe`) i dołącza je
do szkicu release na GitHubie.
