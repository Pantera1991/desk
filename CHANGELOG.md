# Zmiany

## 0.3.2 (2026-12-09)

Wydanie 0.3.1 nie zostało opublikowane (budowanie przerwano), więc jego zmiany wychodzą tutaj.

- **Karta z kartami zwija się w całości.** W karcie pokazującej sesje jako karty „–” i `⌘J`
  nic nie robiły, bo taka karta zawsze trzyma jedną sesję rozwiniętą. Teraz zwijają całą kartę:
  zostają nagłówki sesji, a gdy to jedyna karta w kolumnie, kolumna staje się wąskim paskiem
  z pionowymi etykietami. Kliknięcie nagłówka rozwija kartę z powrotem i pokazuje tę sesję.
- **Zakładka „Wersja” w Opcjach.** Ostatnia zakładka Opcji mówi, który desk masz i czy jest
  nowszy (sekcja „Aktualizacje” przeszła tu z „Ogólne”), a pod spodem pokazuje 10 ostatnich
  zmian: pięć w całości, pięć zwiniętych do tytułu. Kliknięcie rozwija wpis, „Pokaż wszystko”
  rozwija wszystkie, a „Wszystkie wydania na GitHubie” otwiera stronę Releases.
- **Sesja z zadaniem w tle dalej „pracuje”.** Gdy tura zostawia nowe zadanie w tle (np.
  `gh run watch`), kafelek zostaje na „pracuje” i czas biegnie dalej, bo Claude sam wróci
  z wynikiem; ◐ z nazwą zadania stoi obok chipa. Zadanie, które przetrwało kolejny prompt
  (serwer dev), nie trzyma sesji: kończy się ona na „gotowe”, a po obejrzeniu pokazuje „w tle”
  zamiast „bezczynna”. Dolny pasek liczy sesje „w tle”.
- **← i → przesuwają kursor w ⌘P.** Przy wpisanym tekście strzałki wpisywały do pola kwadracik
  zamiast przesuwać kursor. Teraz ← i → idą o znak, z `⇧` zaznaczają, a z `⌥` (poza macOS
  z `Ctrl`) skaczą o słowo. Przy pustym polu dalej zwijają drzewo.

## 0.3.0 (2026-12-09)

- **Widoki w ⌘P.** Po lewej stronie palety stoi szyna widoków z licznikami: Wszystkie, Aktywne
  (otwarty kafelek albo sesja w tle), Częste (najczęściej otwierane z palety w ostatnich
  30 dniach), Start z aplikacją, worktree (wszystkie, ze zmianami, do sprzątania z sumą miejsca)
  i pochodzenie (GitHub, tylko lokalnie, bez gita). `⌃Tab` i `⌃⇧Tab` przechodzą po widokach,
  klik też. Szukanie działa w wybranym widoku, a gdy nic w nim nie pasuje, paleta pokazuje
  wyniki ze wszystkich projektów i mówi o tym.
- **Czytelniejszy wiersz w ⌘P.** Wiersz jest ułożony w kolumny: nazwa, ścieżka projektu albo
  gałąź worktree, na żółto to, co zostało do zrobienia (zmiany, commity), znaczki, rozmiar
  i wiek. Ścieżka worktree przeszła do dymka, okno palety jest szersze i nie skacze między
  widokami, a repo z GitHuba ma jego znak.
- **Sprzątanie worktree naraz.** W widokach worktree `⌘⇧⌫` (poza macOS `Ctrl⇧Del`) usuwa
  wszystkie scalone z listy po jednym pytaniu. `⇧↑` / `⇧↓` albo `⇧` z kliknięciem zaznacza
  kilka worktree: `↵` otwiera je wszystkie, `⌘⌫` usuwa je po jednym pytaniu, `Esc` odznacza.
- **Usuwanie worktree ze zmianami.** Gdy w usuwanym worktree są zmiany, desk pokazuje je
  i pyta, co z nimi zrobić: odłożyć do `git stash` albo usunąć razem z folderem. Wcześniej
  odmawiał. Commity worktree z odłączonym HEAD, których nie ma na żadnej gałęzi, zostają na
  nowej gałęzi `desk/<folder>`, zamiast blokować usunięcie.
- **← i → zwijają drzewo w ⌘P.** Gdy nic nie jest wpisane, ← chowa worktree repo (wiersz
  pokazuje ▸ i ich liczbę), a → je pokazuje; tak samo zwija się i rozwija grupa scalonych.
  `⌘←` i `⌘→` zwijają i rozwijają wszystko naraz, także przy wpisanym tekście: znalezione
  worktree chowają się wtedy pod swoje projekty.
- **Powiadomienia nie zabierają fokusu.** Kliknięcie „Zamknij” albo „Kopiuj błąd” na
  powiadomieniu nie odbiera już klawiszy palecie ani terminalowi.

## 0.2.20 (2026-12-09)

- **Zadanie w tle to znaczek, nie stan.** Po skończonej turze kafelek jest „gotowe” albo
  „bezczynna” jak zawsze, bo odpowiedź czeka na Ciebie, a to, co Claude zostawił uruchomione,
  pokazuje zielony ◐ obok chipa i na zakładce sesji; dymek podaje zadanie, np.
  „w tle: shell · gh run watch”. Wcześniej stan „w tle” zasłaniał koniec tury. Sesja, która
  opublikowała artefakt, nie pokazuje już fałszywego „w tle”: nasłuch artefaktu nie jest pracą.
- **Okno gita.** Ikona gałęzi na górnym pasku otwiera osobne okno z drzewem branchy i grafem
  historii aktywnego projektu. Prawy klik na branchu: Przełącz, Merge, Nowy branch i Push;
  na górze Push, Fetch i ⟳. Push najpierw pokazuje podgląd: `branch → remote : branch`,
  commity do wysłania i drzewo zmienionych plików, z wyborem wysyłania tagów. Push idzie zawsze
  na branch o tej samej nazwie i nigdy nie czeka w tle na hasło: wtedy proponuje „Push w
  terminalu”.
- **Pochodzenie i rozmiar projektu w ⌘P.** Wiersz projektu pokazuje, skąd jest (`○ właściciel/repo`,
  `host/ścieżka`, „tylko lokalnie” albo „bez gita”), a przy nazwie łączny rozmiar na dysku
  razem z worktree. Nazwa repo znajduje projekt także wtedy, gdy folder nazywa się inaczej,
  a paleta nie podsuwa „sklonuj” dla repo, które już leży na dysku.

## 0.2.19 (2026-12-09)

- **Stan „w tle”.** Gdy Claude kończy turę i zostawia coś uruchomionego (powłokę, subagenta,
  monitor), kafelek pokazuje ◐ w tle z biegnącym czasem zamiast „bezczynna” albo „gotowe”,
  a powód nazywa zadanie, np. `shell · gh run watch`. Sesja wychodzi z tego stanu, gdy
  kolejna tura skończy się bez zadań w tle. Zmiana gałęzi pyta o potwierdzenie także przy
  sesji w tle.

## 0.2.18 (2026-12-09)

- **Stan kafelka jako chip z czasem i powodem.** Na początku nagłówka kafelka stoi znak, słowo
  i czas (● pracuje 4:12, ▲ czeka 0:45, ✓ gotowe 2 min, ○ bezczynna 7 h), a po prawej stronie
  tytułu powód: ostatnie narzędzie z argumentem, to, o co Claude prosi, albo pierwsza linia
  jego odpowiedzi. Nowy stan „gotowe” oznacza sesję, która skończyła w kafelku, na który nikt
  nie patrzył; gaśnie, gdy kafelek dostanie fokus. Zakładki, pasek projektów i mini-karty mają
  te same znaki stanu z czasem zamiast kropek.
- **Usuwanie worktree nie blokuje już ⌘P.** Po potwierdzeniu paleta od razu wraca do pracy, a
  worktree usuwają się w tle, jeden po drugim; kolejne ⌘⌫ dopisuje następne do trwającej
  kolejki. Worktree w kolejce ma w palecie znacznik „usuwanie”, nie da się go otworzyć, a jego
  wiersz znika, gdy tylko folder zniknie z dysku. Wcześniej paleta nie reagowała na klawisze
  do końca całej serii, a desk przerywał gita po 30 sekundach, także w środku kasowania
  dużego folderu; teraz czeka do 30 minut.
- **Pasek postępu przy worktree.** W rogu stoi karta „Usuwam worktree 3/7: nazwa” z animowanym
  paskiem: wypełnienie pokazuje, ile już usunięto, i powoli przesuwa się w trakcie kasowania
  kolejnego. Taka sama karta pojawia się, gdy ⌘P sprawdza, które worktree są scalone, i liczy
  ich rozmiar; krótkie sprawdzenie jej nie pokazuje.

## 0.2.17 (2026-12-08)

- **Sprzątanie worktree z palety.** W ⌘P wiersz worktree pokazuje gałąź, liczbę zmian, commity
  spoza main i rozmiar na dysku. Worktree scalone, czyste i nieużywane od doby są zwinięte pod
  repo w jeden wiersz z łącznym rozmiarem; ↵ go rozwija. ⌘⌫ na worktree bez sesji usuwa go,
  a na wierszu grupy usuwa wszystkie scalone, zawsze po potwierdzeniu z listą plików
  ignorowanych, które znikną razem z folderem. Desk nigdy nie wymusza usunięcia: worktree
  ze zmienionymi albo nowymi plikami zostaje, a gałąź znika tylko wtedy, gdy jej commity są
  już w main. Na wierszu z działającą sesją ⌘⌫ nadal zabija sesję.
- **Kafelek podpowiada swoją nazwę.** Po pierwszym prompcie obok etykiety kafelka Claude
  pojawia się `✦ nazwa ×`: klik nazywa kafelek, × odrzuca podpowiedź. Gdy w tym samym kafelku
  zaczyna się inna praca, podpowiedź przychodzi jeszcze raz (przy włączonym „Poprawianiu
  promptu”). Wyłączysz to w Opcjach: „Sugeruj nazwę kafelka Claude”.
- **GitHub w Opcjach.** Opcje → Ogólne pokazują wersję gh, konto i liczbę repozytoriów, które
  podpowie ⌘P. „Połącz z GitHubem” loguje bez terminala: kod trafia do schowka, a strona
  otwiera się w przeglądarce. „Sprawdź teraz” odświeża też listę w ⌘P.
- **⌘P klonuje repozytorium zamiast zakładać pusty projekt.** Enter, który niczego nie
  znajduje, najpierw pyta GitHuba (do 5 s) i klonuje repozytorium o wpisanej nazwie. Lista
  repozytoriów odświeża się przy otwarciu palety, dokładna nazwa jest domyślnym wierszem,
  a wiersz wybrany strzałkami zostaje wybrany, gdy lista dojdzie.

## 0.2.16 (2026-12-07)

- **Na pełnym ekranie każdy projekt liczy od 1.** ⌘1–9 skacze do sesji pokazanego projektu,
  a ⌘← / ⌘→ (Ctrl⇧← / Ctrl⇧→ na Windows i Linuksie) do poprzedniego i następnego projektu, na jego
  ostatnią sesję. W zakładkach po projektach sąsiednie projekty mają przy nazwie ⌘← i ⌘→, więc
  widać, jak dojść do schowanych sesji. W jednym rzędzie numery innych projektów są przygaszone.
  W siatce numeracja zostaje wspólna, a ⌘← / ⌘→ też przechodzi między projektami. W polu
  tekstowym i w edytorze ⌘← / ⌘→ dalej skacze na początek i koniec linii. Oba skróty zmienisz
  w Opcje → Skróty.

## 0.2.15 (2026-12-07)

- **Kolejność zakładek na pełnym ekranie.** Zakładki nad kafelkiem na pełnym ekranie (⌘E)
  przeciągniesz w inne miejsce. Sesja zmienia miejsce wśród sesji swojego projektu, a projekt
  (albo sesja upuszczona przy innym projekcie) przenosi całą ramkę, bo sesje projektu stoją
  razem. Ta kolejność to także ⌘1–9 i kolejność ramek w siatce: kolumny zostają, a ramki
  przesuwają się po nich. Puszczenie zakładki daleko od paska niczego nie zmienia.
- **Zakładki po projektach.** Przy wielu sesjach ikona folderu na końcu paska grupuje zakładki
  jak ramka w zakładkach: u góry jeden projekt na zakładkę, z liczbą sesji i kropką, która mówi,
  czy któraś z nich pracuje albo czeka, a pod nim sesje wybranego projektu. Klik w projekt wraca
  do jego ostatniej sesji. Wybór zostaje w układzie.
- **Poprawka bezpieczeństwa.** serde_json 1.0.157 (RUSTSEC-2026-0649, RUSTSEC-2026-0650).

## 0.2.14 (2026-12-04)

- **Qwen Code i Pi jako agenci.** W palecie projektów Tab wybiera teraz także `qwen` (Qwen Code)
  i `pi` (Pi), tak jak opencode czy Codex. Gdy agenta nie ma, pierwszy kafelek go instaluje:
  Qwen Code przez `npm install -g @qwen-code/qwen-code` (potrzebny Node.js), Pi oficjalnym
  instalatorem z pi.dev.

## 0.2.13 (2026-12-01)

- **Szukaj w terminalu.** ⌃⌘F na macOS (Ctrl+Alt+F na Linuksie i Windows) otwiera pasek
  w prawym górnym rogu kafelka. Szuka w całej historii sesji, nie tylko na ekranie. ↵ idzie
  do starszych trafień, ⇧↵ do nowszych, a licznik pokazuje, ile ich jest. Tekst pisany małymi
  literami pomija wielkość liter, z wielką literą szuka dokładnie. Zaznaczony tekst od razu
  trafia do pola. Esc albo pierwszy klawisz wpisany w terminal zamyka pasek i wraca do bieżącego
  wyjścia. Pełny ekran okna, który macOS zwykle trzyma pod ⌃⌘F, zostaje w menu Window
  i pod zielonym przyciskiem.
- **Edytory zewnętrzne, jak w Notepad++.** Opcje → Terminal i linki → Edytory zewnętrzne.
  Każdy wiersz to nazwa, program (`code`, pełna ścieżka albo na macOS aplikacja `.app`) i jego
  rozszerzenia, np. `md, markdown`. Plik z takim rozszerzeniem otwiera się w tym programie,
  a nie w aplikacji wybranej przez system, np. `.md` już nie w Xcode. Dotyczy to linków
  otwieranych poza desk, ↗ w panelu, dwukliku w drzewie i Szukaj w plikach. Każdy program jest
  też w menu pod prawym przyciskiem w drzewie plików (Otwórz w…). Powłok, interpreterów
  i terminali desk nie przyjmie, bo uruchomiłyby plik, zamiast go otworzyć.
- **Linux z tmux 3.2 (Ubuntu 22.04).** Pierwszy kafelek pokazywał błąd tmux
  `invalid option: allow-passthrough` zamiast powłoki. Teraz startuje od razu w powłoce.

## 0.2.12 (2026-11-23)

- W palecie projektów klawiszem Tab można teraz wybrać `antigravity`, żeby otworzyć kafelek z Gemini 4 Neon High. Przy pierwszym uruchomieniu desk instaluje brakujące CLI.
- Górny pasek pokazuje procent wykorzystanego limitu Antigravity i czas do resetu, gdy CLI udostępni dane. Wpisz `/usage` w kafelku, aby odświeżyć limity.

## 0.2.11 (2026-11-23)

- **Pasek szukania w edytorze w stylu desk.** ⌘F (Ctrl+F) w edytorze panelu i w podglądzie
  „Szukaj w plikach” otwiera jeden wiersz jak w „Szukaj w plikach”: pole z licznikiem trafień
  („3/12”), przełączniki Aa, W i .\*, strzałki ↑ ↓ i ×. Gdy nic nie pasuje albo wyrażenie jest
  błędne, ramka i licznik robią się czerwone. Wiersz „Zamień” jest tylko tam, gdzie plik można
  edytować: ↵ zamienia jedno trafienie, ⌘↵ (Ctrl+↵) wszystkie. Napisy po polsku i angielsku.
- **Kopiuj i wklej pliki w drzewie.** ⌘C / ⌘V (Ctrl+C / Ctrl+V) na wierszu albo menu pod prawym
  przyciskiem („Kopiuj plik”, „Wklej”). Skopiowany plik trafia do schowka jako plik, więc wkleisz
  go w Finderze, czacie czy mailu. Pliki skopiowane gdziekolwiek wklejają się do folderu
  projektu: na folderze do niego, na pliku obok niego, w pustym miejscu do katalogu projektu.
  Foldery kopiują się z zawartością, a zajęta nazwa dostaje „ (2)”, nic nie jest nadpisywane.

## 0.2.10 (2026-11-20)

- **Szukaj w plikach.** ⇧⌘F na macOS (Ctrl+Alt+Shift+F na Linuksie i Windows) otwiera okienko
  jak w PhpStorm. Szuka w treści plików aktywnego projektu, z przełącznikami Aa (wielkość liter),
  W (całe słowo) i .\* (wyrażenie regularne). Trafienia mają podświetlony fragment, a obok jest
  podgląd pliku przewinięty do tej linii. Enter albo dwuklik otwiera plik na tej linii, a tekst
  zaznaczony w terminalu lub edytorze od razu trafia do pola. Opcje → Terminal i linki →
  „Edytor plików” wybiera, czym otwierać: edytorem wbudowanym (domyślnie) albo programem, np.
  `code`, `subl` czy `phpstorm`, który dostaje też numer linii. Dwuklik w drzewie plików
  otwiera plik tak samo. W górnym pasku jest też przycisk z folderem, który pokazuje i chowa
  pliki projektu.
- **Panel plików w osobnym oknie.** Opcje → Okno i układ → „Panel plików: z boku | w osobnym
  oknie”. Okno „desk — pliki” idzie za aktywnym kafelkiem, chowa się przy blokadzie desk
  i otwiera tam, gdzie stało ostatnio. Zamknięcie tylko je chowa, więc niezapisane zmiany
  zostają. W tej samej grupie jest „Drzewo plików: z lewej | z prawej”, w obu trybach.
- **Wysyłka pliku na serwer.** ⇧⌘U (Ctrl+Alt+Shift+U na Linuksie i Windows) albo strzałki
  w górnym pasku otwierają panel Wysyłka z drzewem plików projektu. W drzewie są także pliki
  z .gitignore, np. zrzuty bazy. Wybierasz serwer i plik, a „Wyślij” najpierw pyta i pokazuje
  rozmiar i miejsce docelowe (`użytkownik@serwer:~/nazwa`). Serwer z „prod” w nazwie dostaje
  czerwone ostrzeżenie. Plik idzie w kafelku przez rsync po SSH, tylko z kluczem, bez hasła,
  a przerwaną wysyłkę można dokończyć. Dla serwera bez rsync jest metoda scp. Serwery dodajesz
  w Opcje → Wysyłka rsync, a przycisk i skrót pojawiają się dopiero wtedy.
- **Shift+Enter robi nową linię.** W kafelku Claude Shift+Enter dodawał nową linię i od razu
  wysyłał prompt. Teraz tylko dodaje linię.
- **Ikony w kafelkach.** Opcje → Wygląd → „Ikony w kafelkach” (100–175%) powiększa same
  przyciski w nagłówku kafelka (+, ▶, ✎, ×, ⏻…). Reszta interfejsu zostaje bez zmian.
- **Skrót można usunąć.** W Opcje → Skróty każdy skrót ma ×. Usuwa ono klawisz, a kombinacja
  zwalnia się dla innego skrótu. ↺ przywraca domyślny, także po usunięciu.
- **Linux: skróty na klawiszu Start.** Opcje → Skróty → „Klawisz skrótów: Ctrl+Shift | Start
  (Win)”. Ze Start skróty działają jak ⌘ na Macu, np. Start+F to pliki, a Start+W podgląd. P, L,
  S, N, D i O oraz przejście do kafelka zostają na Ctrl+Shift, bo GNOME zajmuje je ze Start.
  Domyślnie nic się nie zmienia.
- **Zębatka Opcji na końcu górnego paska.** Otwiera i zamyka Opcje, a w podpowiedzi ma skrót.
- **Stopka Opcji podaje prawdziwą ścieżkę ustawień.** Na Linuksie i Windows pokazywała ścieżkę
  z macOS. Teraz to `~/.local/share/desk/layout.json` na Linuksie
  i `~\AppData\Roaming\desk\layout.json` na Windows.

## 0.2.9 (2026-11-19)

- **Panel Dockera.** Serwery Dockera z sieci (np. `tcp://serwer:2375`) widać teraz w bocznym
  panelu obok plików: ⇧⌘G na macOS, Ctrl+Shift+G na Linuksie i Windows albo przycisk 🐳 w górnym
  pasku. Drzewo jak w PhpStorm: serwer → projekty compose → kontenery, do tego kontenery bez
  compose, obrazy, sieci i woluminy, z kropką stanu przy każdym. Logi i powłoka kontenera
  otwierają się w kafelku, a drugie kliknięcie przenosi do już otwartego. Restart kontenera
  i „Wdróż” projektu compose (`compose up -d --build` z folderu projektu otwartego w desk) zawsze
  pytają najpierw; przy wdrożeniu widać ścieżkę, gałąź i liczbę niezacommitowanych zmian. Obraz
  używany przez kontener ma dopisek „w użyciu” i nie da się go usunąć, nieużywany ma znaczek
  „nieużywany”. Serwery dodajesz w Opcje → Docker. Zamknięty panel nic nie robi w tle.
- **Wielkość interfejsu.** Opcje → Wygląd → „Wielkość interfejsu” (90–150%) powiększa paski,
  panele, Opcje i okna dialogowe od razu, bez restartu. Terminale w kafelkach zostają przy
  swojej czcionce, która ma osobne ustawienie.

## 0.2.8 (2026-11-18)

- **desk nie zjada już procesora w spoczynku.** Na Linuksie obserwator folderu `state/` reagował
  także na samo otwarcie pliku, a w odpowiedzi ten plik czytał, co dawało kolejne otwarcie i tak
  bez końca. Nawet z jednym bezczynnym kafelkiem desk i WebKit zajmowały razem kilka rdzeni,
  a zużycie rosło z czasem pracy, aż okno przestawało reagować. Teraz liczą się tylko zapisy
  pliku, więc w spoczynku desk zużywa 0–2% CPU.

## 0.2.7 (2026-11-17)

- **Opcje ostrzegają, gdy próg awaryjnego stopu jest za niski.** Rdzenie procesora przy zwykłym
  pełnym obciążeniu same trzymają do 103°C, więc próg wpisany ręcznie na 103°C lub mniej (np.
  101°C) zatrzymywał karty przy normalnej pracy. Pod progiem pojawia się teraz czerwone
  ostrzeżenie z podpowiedzią, żeby ustawić co najmniej 105°C. Zapisany próg się nie zmienia.
- **Komunikat o zatrzymaniu podaje próg.** Zamiast „Procesor ma 103°C: desk awaryjnie zatrzymał
  pracę…” jest „Procesor ma 103°C (próg 101°C): …”, więc od razu widać, dlaczego stop zadziałał.

## 0.2.6 (2026-11-16)

- **Awaryjny stop nie zatrzymuje już kart przy zwykłej pracy.** Domyślny próg był 90°C, a stop
  patrzy na najgorętszy rdzeń procesora, który przy dużym obciążeniu normalnie ma 100–103°C
  (macOS sam go tam trzyma i niczego nie zgłasza). Dlatego desk zatrzymywał karty raz za razem,
  także zaraz po ▶ Wznów. Domyślny próg to teraz 105°C, a kto miał stare 90°C, dostaje 105°C
  sam. Próg wpisany ręcznie zostaje bez zmian.

## 0.2.5 (2026-11-15)

- **Przewijanie w kafelku Claude już się nie zawiesza.** Po przełączeniu kart (⌘1–9) rozmowa
  potrafiła sama jechać w górę, a kółko działało tylko w dół, aż do samego dołu. Terminal gubił
  puszczenie przycisku myszy, a Claude Code myślał, że wciąż ciągniesz zaznaczenie. Teraz desk
  sam dosyła to puszczenie, więc przewijanie działa w obie strony.
- **Filtr w panelu „Komunikaty”.** Nad listą są przyciski tematów z liczbą przy każdym (Sesje,
  Projekty, Temperatura, Kawa, Aktualizacje, Schowek, Inne). Wybrany pokazuje tylko swoje
  komunikaty, a „Wyczyść widoczne” usuwa tylko je, np. same „Skopiowano do schowka”.
- **Światła okna nie wracają po odblokowaniu.** W desk wysuniętym przez ⌘` czerwone, żółte
  i zielone kółko wracało po blokadzie (⌘B) i zasłaniało przycisk „▭ okno”, a okno dawało się
  przesuwać. Teraz po odblokowaniu wszystko jest jak przed blokadą.
- **Wersja przy nazwie.** Górny pasek pokazuje obok „desk” numer wersji małą czcionką.

## 0.2.4 (2026-11-15)

- **Nowa wersja widoczna szybciej i w Opcjach.** desk sprawdza, czy jest nowsza wersja, zaraz po
  starcie i potem co 30 minut, a nie raz dziennie. Opcje → Aktualizacje pokazują nową wersję
  z przyciskiem „Zainstaluj”, a gdy jej nie ma, mówią, że masz najnowszą i kiedy sprawdzono, albo
  dlaczego sprawdzenie się nie udało (np. brak `gh`). Powiadomienie o danej wersji pojawia się
  raz, także po ponownym uruchomieniu; przycisk ↑ u góry i Opcje pokazują ją dalej.

## 0.2.3 (2026-11-15)

- **Limit tygodniowy po resecie pokazuje prawdę.** Po resecie kupionym na claude.ai (np. „Fable
  reset”) desk dalej pokazywał stare zużycie tygodnia, nawet 100%, aż do końca tygodnia, bo
  sesje, które od resetu nic nie robiły, pamiętały liczbę sprzed niego. Teraz liczą się tylko
  sesje, które odpowiedziały po ostatnim odczycie z Anthropic, więc reset widać od razu, a z nim
  poprawne tempo i dzienny budżet.

## 0.2.2 (2026-11-15)

- **Kopiowanie pokazuje jeden komunikat.** `/copy` w Claude Code (i każdy program, który
  wysyła kopię kilkoma drogami naraz) pokazywało „Skopiowano do schowka” dwa razy. Teraz
  jedna kopia to jeden komunikat, a ostrzeżenie o zablokowanej zmianie schowka też pojawia
  się tylko raz.

## 0.2.1 (2026-11-15)

- **Awaryjne zatrzymanie patrzy na najgorętszy czujnik.** Dotąd porównywało próg z czujnikiem,
  który pod obciążeniem pokazuje nawet o 25°C mniej niż rdzenie procesora, więc przy 95°C mogło
  nie zadziałać wcale. Teraz bierze najgorętszy odczyt: rdzenie procesora (te same, które pokazuje
  Stats; Stats nie jest potrzebny) albo czujnik desk. Gdy macOS zgłosi krytyczną temperaturę,
  zatrzymuje pracę od razu, a Wznów czeka, aż to minie. Domyślny próg to teraz 90°C. Próg zapisany
  w 0.2.0 (zwykle 95°C) zostaje, ale dotyczy już najgorętszego czujnika, więc zadziała dużo
  wcześniej niż dotąd; zmienisz go w Opcje → Temperatura i kawa.
- **Widać, na co patrzy zatrzymanie.** Podpowiedź przy temperaturze pokazuje rdzenie i czujnik
  desk, także po zatrzymaniu, więc wiadomo, na co czeka Wznów. Komunikat po zatrzymaniu podaje
  najgorętszy odczyt albo mówi, że zatrzymał macOS. Opcje ostrzegają, gdy na tym komputerze
  zatrzymanie widzi mniej: Mac z Intelem, układ, którego desk jeszcze nie zna, albo komputer bez
  odczytu temperatury.

## 0.2.0 (2026-11-15)

- **Awaryjne zatrzymanie przy przegrzaniu.** W Opcje → Temperatura i kawa (domyślnie wyłączone,
  próg 95°C): gdy średnia z 15 s dojdzie do progu, desk zamraża pracę w swoich sesjach. Nic nie
  ginie, a praca rusza dopiero po kliknięciu ▶ Wznów, gdy procesor zejdzie 5°C pod próg, po
  wyłączeniu opcji albo po zamknięciu desk; samo ostygnięcie jej nie wznawia. Przy zatrzymaniu
  temperatura ma ⏸, do tego komunikat i powiadomienie systemowe.
- **Kliknięcie w temperaturę otwiera panel procesora:** temperatura, użycie i średnie obciążenie,
  historia z ostatnich 10 minut i procesy, które najbardziej obciążają procesor. Przy procesach
  z sesji desk stoi nazwa karty, a kliknięcie ją otwiera. Kolory chipa temperatury możesz ustawić
  sam, a które części panelu widać, wybierasz w Opcjach.
- **Nowe komunikaty.** Pojawiają się w prawym górnym rogu, z dala od pola wpisywania, z ikoną
  i kolorem: potwierdzenie, informacja, ostrzeżenie albo błąd. Kilka naraz układa się jeden pod
  drugim, zamiast się zasłaniać. Błąd zostaje, aż go zamkniesz, i ma „Kopiuj błąd”; reszta znika
  sama, a najechanie wstrzymuje odliczanie. „Przywróć” wznawia sesję, która się skończyła,
  a „Zainstaluj” instaluje nową wersję. Dzwonek w dolnym pasku liczy ostrzeżenia i błędy, które
  mogły umknąć, i otwiera listę ostatnich komunikatów.
- **Poprawianie promptu (⌘G) ma pigułkę jak w CRM** (BETA). Claude zostaje na ekranie zamiast
  czarnego kafelka, pigułka mówi, co się dzieje („Poprawiam prompt”, „Nic do poprawy”, serwer nie
  odpowiada), a **Cofnij** wstawia z powrotem tekst sprzed poprawki.
- **Fable widać w sesjach.** Tabela sesji w szczegółach limitów pokazuje „+ Fable” przy każdej
  sesji, która go użyła, także przez subagenta, z kosztem w podpowiedzi. Kropka przy liczniku nie
  gaśnie, gdy limit Fable jest równie zły jak tygodniowy.
- **Wykres stopni wiatraków jest czytelny:** etykiety z temperaturą stoją nad wykresem i nie
  nachodzą na siebie. Zapas „W dół” można ustawić na 0°C: stopień schodzi wtedy zaraz pod swoim
  progiem.
- **Przeglądarka i kawa w górnym pasku to ikony w kolorze motywu** zamiast kolorowych emoji,
  w tej samej ramce co limity i temperatura.

## 0.1.38 (2026-11-14)

- **Przy przegrzaniu desk może też włączyć wiatraki (macOS na Apple Silicon).** W Opcje →
  Zasilanie są cztery tryby: nic, zwalnianie sesji (domyślnie), wiatraki i zwalnianie albo tylko
  wiatraki. W trybie z wiatrakami ustawiasz do 4 stopni „od X °C → Y%” (obroty 40–100%), są też
  gotowe zestawy i wykres. W górę desk wchodzi od razu, a w dół schodzi dopiero o ustawiony zapas
  pod progiem (domyślnie 7°C) i nie częściej niż co ustawiony czas (domyślnie minuta). Poniżej
  pierwszego progu wiatrakami zawsze steruje macOS. Bieżące obroty widać przy temperaturze
  (≋ 70%). Wiatraki działają tylko w trybie, który sam wybierzesz: macOS raz pyta o hasło
  administratora, zgodę usuwasz w Opcjach, a gdy desk się zamknie, osobny strażnik oddaje
  wiatraki macOS. Wiatraków, którymi steruje inny program (Stats, Macs Fan Control), desk nie
  rusza.
- **Temperatura stoi zaraz za licznikiem limitów** w górnym pasku.
- **Wykres 24 h mówi, co zapełniło okno 5 h.** Najechanie na słupek pokazuje, ile ma i od kiedy
  trwa jego okno, a kliknięcie (konta Claude) koszt i tokeny każdego modelu od początku tego
  okna, policzone z transkryptów Claude Code. Esc chowa rozbicie.
- **Sesje i Historia w szczegółach limitów się ładują.** W wydanych wersjach dymek zatrzymywał
  się na „wczytuję…”, bo zabezpieczenia aplikacji odrzucały pytanie o szczegóły. Teraz ładują
  się od razu, dymek nie przewija się na boki, a długie nazwy sesji są skracane „…” (cała nazwa
  w podpowiedzi).

## 0.1.37 (2026-11-14)

- **Pisanie nie zacina się, gdy desk chłodzi komputer.** Przy przegrzaniu desk zwalniał każdy
  proces sesji, razem z powłoką i agentem, w którego piszesz, więc klawisze czekały w kolejce
  z testami. Teraz zwalnia pracę: testy, buildy i wszystko, co uruchamia agent. Powłoka oraz
  program, w którym możesz pisać (agent, edytor), mają pełną moc. Zadanie wpisane w powłoce
  (`pnpm test`) jest zwalniane w całości. Na Windows program uruchomiony z powłoki zawsze ma
  pełną moc.
- **Polskie litery w terminalu stoją równo z resztą.** Z zainstalowanym JetBrainsMono Nerd Font
  zwykłe litery były rysowane krojem SF Mono, a „ą”, „ł”, „ó”, „ś” i kolorowy tekst krojem
  JetBrains Mono: cieńsze i 3 px wyżej w tym samym wierszu. Teraz wszystkie znaki pochodzą
  z jednej czcionki.

## 0.1.36 (2026-11-14)

- **Klik w licznik limitów pokazuje szczegóły.** Licznik w górnym pasku otwiera dymek z trzema
  zakładkami. „Teraz”: paski okna 5 h i tygodnia ze znacznikiem, ile czasu okna minęło, tempo
  i prognoza, czy limit skończy się przed resetem, dzienny budżet do końca tygodnia, limity
  pojedynczych modeli (Fable) z oceną Anthropic i resety do `/limit-reset`. „Sesje”: model,
  koszt (cennik API, nie rachunek), cache i szacowany udział każdej sesji w oknie 5 h; klik
  w sesję przenosi na jej kafelek. „Historia”: ostatnie 24 h okna 5 h i tydzień dzień po dniu.
  W Opcjach (Statystyki AI) wybierasz zakładki albo wszystko naraz oraz to, czy udział liczyć
  z kosztu sesji desk, czy z transkryptów Claude Code (lokalnie, bez wysyłania czegokolwiek).
- **Licznik ostrzega też o tym, czego nie pokazuje.** Kolor bierze się z najgorszego limitu
  konta: z oceny Anthropic, z limitu modelu i z tempa, przy którym 100% przyjdzie przed
  resetem. Kropka po tekście znaczy, że powód jest poza nim; podpowiedź go nazywa.
- **Kropka stanu w zwiniętym kafelku nie wchodzi w napis.** Stoi w odstępie od pionowej nazwy
  i na jej osi.

## 0.1.35 (2026-11-14)

- **Zwinięta sesja obok innych nie zabiera im miejsca.** W karcie ułożonej „obok siebie” zwinięcie
  jednej sesji (⌘J) zostawiało na ekranie tylko jej nagłówek na całą szerokość, a pozostałe
  sesje znikały. Teraz zwinięta sesja jest wąskim pionowym paskiem z nazwą, jak w zwiniętej
  kolumnie, a resztę miejsca dzielą rozwinięte; klik w pasek ją rozwija. Gdy zwinięte są
  wszystkie sesje karty, ich nagłówki układają się jeden pod drugim.

## 0.1.34 (2026-11-13)

- **Sam decydujesz, co robi klik w link.** Kliknięcie w terminal, żeby wrócić do karty, trafiało
  czasem w link i od razu otwierało panel albo przeglądarkę. W Opcjach (Terminal i linki) jest
  teraz „Klik w link otwiera”: w desk (jak dotąd), w przeglądarce albo nic nie robi. ⌥-klik
  otwiera w tym drugim miejscu, a w trybie „nic nie robi” ⌘-klik otwiera panel desk, ⌥-klik
  przeglądarkę (poza macOS Ctrl-klik i Alt-klik).
- **Opcje z paskiem bocznym i szukajką.** Zamiast długiego zwoju w zakładce „Ogólne” jest osiem
  grup po lewej: Ogólne, Wygląd, Okno i układ, Terminal i linki, Projekty, Claude i agenci,
  Zasilanie, Skróty. Pole szukania u góry zostawia tylko pasujące opcje ze wszystkich grup
  i pokazuje liczbę trafień przy każdej; wielkość liter i polskie znaki nie mają znaczenia
  („przegladarka” znajduje „Przeglądarka”). Esc najpierw czyści szukanie, potem zamyka Opcje.
  Wskaźnik temperatury w górnym pasku otwiera Opcje od razu na „Zasilanie”.
- **Hiperłącza wysyłane przez program słuchają tego samego ustawienia.** Linki, które program
  sam oznacza w terminalu (OSC 8), otwierają się tak jak pozostałe, i tylko jako adresy http
  albo https.
- **Podpowiedzi zawsze pokazują Twoje klawisze.** Kilka komunikatów pokazywało skrót z macOS
  także na Windows i Linuksie albo po zmianie skrótu w Opcjach (np. „⌘Q zamyka kafelek” po
  nieudanym podłączeniu sesji). Teraz każdy tekst nazywa klawisze tak, jak je masz.

## 0.1.33 (2026-11-13)

- **Ctrl+G / ⌘G układa zadanie według stałego szablonu.** Poprawiony prompt zgłoszenia błędu albo
  nowej funkcji zaczyna się od „Cel:” i „Kontekst:”, a Twoje zgody i zakazy są zapisane wprost:
  „Tak, możesz zmienić …”, „Zostaw … w spokoju.”, a zakaz („nigdy nie zmieniaj cen”) staje się
  prośbą o zgodę z powodem: „Zapytaj mnie, zanim zmienisz ceny: …”. Na końcu są dwa stałe akapity:
  agent ma skończyć całą pracę bez proponowania kontynuacji i zakończyć podsumowaniem dla kogoś,
  kto nie widział pracy. Dalszy ciąg rozmowy, pytania i pomysły do rozważenia są poprawiane jak
  dotąd, bez szablonu.

## 0.1.32 (2026-11-13)

- **Jedyna sesja projektu zwija się zawsze.** ⌘J nic nie robiło z jedyną sesją projektu, którego
  karta miała wcześniej kilka sesji w zakładkach: tryb „zakładki” zostawał zapisany, a karta
  w zakładkach zawsze trzyma jedną sesję rozwiniętą. Teraz karta z jedną sesją układa ją jak
  zwykły kafelek, więc zwija się (także do wąskiego paska), a zakładki wracają, gdy projekt
  dostanie drugą sesję.

## 0.1.31 (2026-11-13)

- **Od razu widać, w którym kafelku piszesz.** Przy kilku kolumnach aktywny kafelek różnił się
  od reszty tylko cienką ramką. Teraz treść terminali, w których nie piszesz, jest przygaszona,
  a nagłówki, zakładki i przyciski zostają czytelne. Stopka zaczyna się od małej plakietki
  z aktywną sesją w kolorze projektu.
- **Sesja, która czeka, nie udaje aktywnej.** Zamiast żółtej ramki ma żółty nagłówek z kreską
  u góry, a jej treść jest przygaszona słabiej, żeby było widać, o co pyta. Zakładka czekającej
  sesji w karcie ma żółtą obwódkę.
- **Zwinięta kolumna to wąski pasek.** Gdy wszystkie sesje w kolumnie są zwinięte (⌘J), kolumna
  zwęża się do paska z etykietą czytaną z góry na dół, a jej miejsce dostają pozostałe. Klik
  w etykietę albo ⌘J rozwija ją do poprzedniej szerokości; ostatnia linia wyjścia jest w dymku
  po najechaniu.

## 0.1.30 (2026-11-10)

- **Sesje w tle widać i można je zabić.** ⌘Q zamyka kafelek, ale sesja działa dalej i zużywa
  zasoby, a dotąd nie było widać, które to sesje. Gdy takie są, górny pasek pokazuje „N w tle”.
  ⌘Y albo klik w licznik otwiera listę z projektem, agentem i stanem: ↵ otwiera sesję w kafelku,
  ⌘⌫ albo ✕ ją zabija, „Zabij wszystkie” (dwa kliknięcia) kończy resztę. Okno zamykania desk (⏻)
  wypisuje sesje, które zostaną, i ma przycisk „Zabij wszystkie i zamknij”; kafelki wrócą przy
  następnym starcie z nowymi sesjami.

## 0.1.29 (2026-11-10)

- **Option+klik w link nie przywołuje już historii.** Option+klik w link nad promptem otwierał go
  w przeglądarce, ale do pola wpisywania trafiał ostatni wpis z historii (w Claude Code
  „History 100/100”), bo terminal przy takim kliknięciu wysyłał do programu strzałki w górę.
  Teraz Option+klik tylko otwiera link poza desk.

## 0.1.28 (2026-11-09)

- **Temperatura procesora na górnym pasku.** desk co 5 s odczytuje najgorętszy czujnik procesora
  i pokazuje go obok kawy: na żółto 10°C przed progiem, na czerwono od progu. Gdy przez 15 s
  temperatura trzyma się na progu albo wyżej (domyślnie 75°C), desk zwalnia programy w swoich
  sesjach: testy, buildy i agenci działają dalej, tylko wolniej, a przy temperaturze pojawia się ↓.
  Pełna moc wraca 7°C niżej, po wyłączeniu w Opcjach i przy zamknięciu desk. Innych programów
  (przeglądarka, Docker) desk nie rusza. Próg ustawisz albo wyłączysz w Opcje → Ogólne →
  Temperatura, a klik w temperaturę otwiera Opcje. Działa na macOS (bez hasła administratora),
  Windows i Linuksie (zwalnianie przez systemd).

## 0.1.27 (2026-11-09)

- **Dwa konta Claude.** W Opcjach (⌘O) można dodać drugie konto Claude Code, z własnym
  logowaniem, rozmowami i limitami planu. Kafelek z Claude pokazuje w nagłówku swoje konto
  (etykieta i lewa krawędź w kolorze konta). Klik w etykietę albo ⌘⇧A przełącza kafelek na inne
  konto, ⌘D pyta, na którym koncie zacząć nową sesję (projekt pamięta ostatnie), a ⌘S pokazuje
  rozmowy ze wszystkich kont. Górny pasek pokazuje limity 5h/7d każdego konta. Z jednym kontem
  nic się nie zmienia.
- **⌘F i ⌘W otwierają folder aktywnego projektu.** Po przejściu do kafelka innego projektu panel
  boczny pokazywał dalej kartę folderu albo plik poprzedniego projektu, a „Terminal tutaj”
  i „Pokaż w Finderze” działały na tamtym folderze. Teraz ⌘F i ⌘W otwierają panel na projekcie
  aktywnego kafelka. Otwarty plik tego samego projektu i strona WWW zostają.
- **Kolory w plikach `.env`.** `.env`, `.env.local`, `.env.docker` i podobne mają w edytorze
  panelu kolorowane klucze, wartości, komentarze i odwołania `${ZMIENNA}`.

## 0.1.26 (2026-11-07)

- **⌘G poprawia prompt w Claude.** W kafelku z Claude ⌘G (Ctrl+G) wysyła wpisany prompt do
  firmowego modelu językowego i wstawia z powrotem lepszą wersję: z poprawioną pisownią, a przy
  zgłoszeniu błędu, nowej funkcji albo pomyśle także z celem, oczekiwanym efektem, makietą do
  akceptacji i tym, po czym agent pozna, że skończył. Pytania i polecenia dalszego ciągu rozmowy
  zostają, jak były, tylko poprawione językowo. Włącza się w Opcjach (⌘O), gdzie wpisuje się adres
  serwera zgodnego z OpenAI i nazwę modelu. Gdy funkcja jest wyłączona, Ctrl+G otwiera Twój edytor jak dotąd.
- **Własny tunel VPN do serwera modelu.** W Opcjach można wkleić konfigurację WireGuard (`.conf`).
  Gdy serwer nie odpowiada bezpośrednio, desk łączy się z nim przez własny tunel tylko na czas
  jednej poprawki, bez włączania systemowego VPN i bez uprawnień administratora.

## 0.1.25 (2026-11-03)

- **Drzewko plików pokazuje wszystko.** Plików z `.gitignore`, takich jak `.env` czy `.env.docker`,
  wcześniej w drzewku nie było. Teraz są, razem z innymi ignorowanymi i ukrytymi plikami,
  i otwierają się w panelu jak każdy plik tekstowy. Duże foldery (`node_modules`, `target`,
  `.venv`, `dist`) też są widoczne, a ich zawartość wczytuje się dopiero po rozwinięciu.
  Pominięty zostaje tylko `.git`.

## 0.1.24 (2026-11-02)

- **Zapisane rozmowy w projekcie.** Nazwa nadana kafelkowi z Claude (✎) zapisuje jego rozmowę.
  W ⌘S zapisane rozmowy stoją na górze, zawsze wszystkie i pod Twoją nazwą, a wybrana wraca
  w nowym kafelku z tą samą nazwą, także po zamknięciu kafelka i restarcie. Wcześniej rozmowa
  była w ⌘S tylko pod tytułem od Claude i znikała z listy po 40 nowszych. ⌘↵ albo ✎ w ⌘S nazywa
  rozmowę, ⌘⌫ albo × usuwa ją z zapisanych. Po `/clear` nazwa zostaje przy starej rozmowie,
  a nazwane już kafelki zapiszą swoje rozmowy same przy pierwszym starcie.

## 0.1.23 (2026-11-02)

- **Sesje wracają po restarcie komputera.** Po aktualizacji systemu i restarcie desk pokazywał
  tylko kilka kafelków, a w tych, które wróciły, był pusty Claude. Przy zamykaniu systemu tmux
  kończy wszystkie sesje naraz, a desk brał to za zwykłe zakończenie sesji i usuwał kafelki z układu.
  Teraz sesje, które kończą się razem, zostają w układzie i wracają przy następnym starcie,
  a Claude w każdym kafelku wraca do swojej ostatniej rozmowy (`--resume`).

## 0.1.22 (2026-11-01)

- **Bez martwego paska w rogu terminala.** W prawym dolnym rogu kafelka wisiała mała kreska,
  która wyglądała jak kciuk paska przewijania przy ogromnej rozmowie, ale nie dawała się kliknąć.
  To był zbędny natywny pasek przeglądarki pod terminalem. Już go nie ma, a przewijanie działa
  jak dotąd.

## 0.1.21 (2026-11-01)

- **Kolumny, ramki i kafelki wypełniają całe miejsce.** Kolumna, która została sama po zamknięciu
  sąsiedniej, zajmowała tylko część okna (np. 3/4, reszta była pusta), a pojedynczy kafelek
  w ramce potrafił zostawić pusty dół. Działo się tak, gdy przeciągnięte rozmiary sumowały się do
  mniej niż jednej „całości”. Teraz liczą się tylko proporcje, więc miejsce jest zawsze wypełnione,
  także w już zapisanym układzie.

## 0.1.20 (2026-11-01)

- **Terminal zawsze wypełnia swój kafelek.** Gdy kafelek zmienił rozmiar w chwili podpinania się
  do tmux (start desk, druga sesja dzieląca kolumnę), tmux zostawał przy starym rozmiarze i dolna
  część kafelka była pusta aż do następnej zmiany układu. Teraz rozmiar jest dosyłany zaraz po
  podpięciu.

## 0.1.19 (2026-10-31)

- **⌘` nie gubi się po otwarciu podglądu.** Gdy w panelu bocznym był otwarty link albo plik, desk
  przestawał widzieć własne okno: ⌘` nic nie robił, blokada nie zasłaniała ekranu, a miejsce okna
  się nie zapisywało, aż do restartu. Teraz wszystko działa także z otwartym podglądem.
- **Ramki stoją tam, gdzie je postawisz.** Przeciągnięta ramka projektu nie wraca już na stare
  miejsce przy następnym odświeżeniu, a druga sesja (⌘D) ani zmiana rozmiaru okna nie przenoszą
  ramek do innych kolumn. Nowy projekt trafia w wolne miejsce: do własnej kolumny, gdy się mieści,
  inaczej do najluźniejszej. Upuszczenie ramki przy lewym albo prawym brzegu kolumny tworzy nową
  kolumnę.
- **Rozmiary zmieniasz myszą.** Linie między kolumnami, ramkami i sesjami da się przeciągać,
  a dwuklik dzieli miejsce po równo. desk pamięta te rozmiary. Terminal i polecenie z ⌘U startują
  mniejsze niż agent, a nowa sesja bierze miejsce tylko ze swojej ramki.
- **Sesje projektu pod sobą, obok siebie albo w zakładkach.** Trzy ikony w nagłówku ramki zmieniają
  układ. Za niska ramka sama pokazuje sesje jako zakładki („za ciasno”). Przeciągnięty nagłówek
  sesji zmienia jej miejsce w ramce, a ⌘1–9 idą za nową kolejnością.
- **⌘L układa wszystko od nowa**, jednorazowo, według okna i liczby sesji (Opcje → Skróty). Opcja
  „Układ automatyczny” nazywa się teraz „Nowe projekty w wolne miejsce”. Bez niej liczba kolumn
  jest stała, jak dotąd. Nagłówki „LANE 1” zniknęły.
- **⌘S: ostatnie rozmowy Claude w projekcie.** Lista rozmów z folderu aktywnego kafelka, od
  najnowszej: tytuł (z `/rename` albo nadany przez Claude Code), kiedy i na jakim branchu. Wybrana
  rozmowa wraca w nowym kafelku (`claude --resume`), więc zamknięta karta albo sesja zgubiona przez
  desk nie przepada. Rozmowa, która jest już w kafelku, ma dopisek „otwarta” i tylko dostaje fokus.
  W edytorze w podglądzie ⌘S dalej zapisuje plik.
- **⌘⇧T przywraca zamknięty kafelek.** Kafelek zamknięty przez ⌘Q albo ✕ wraca, a kolejne ⌘⇧T
  przywracają wcześniejsze. Sesja, która dalej działa w tmux, podpina się jak
  przed zamknięciem, a ta, która się skończyła, startuje od nowa (Claude z tą samą rozmową). Sesje
  zabite przez ⌘⇧Q nie wracają. Skrót zmienisz w Opcje → Skróty.
- **⏻ zamyka desk.** Przycisk na końcu górnego paska w dropdownie pyta, czy zamknąć desk, i mówi, co stanie się
  z sesjami. Do tej pory desk zamykał się tylko z menu, którego nie ma w dropdownie, a ⌘Q zamyka
  kafelek. Skrót do zamykania przypiszesz w Opcje → Skróty („zamknij desk”); domyślnie go nie ma.

## 0.1.18 (2026-10-29)

- **Dropdown na właściwym ekranie przy Retinie obok zwykłego monitora.** ⌘` wysuwa go na ekranie
  pod myszą, na całą szerokość, zamiast okrakiem między ekranami. Animacja nie skacze w połowie,
  a „▭ okno” wraca dokładnie tam, gdzie okno było.
- **Strona wypełnia okno od startu, także przy dwóch ekranach.** Gdy desk ruszał na monitorze bez
  Retiny, a zapamiętane okno leżało na Retinie (albo odwrotnie), strona zajmowała połowę okna
  (albo wychodziła poza nie) aż do pierwszej zmiany rozmiaru.
- **Kłódka w stopce trzyma dropdown na ekranie.** Za licznikami sesji jest mała kłódka: zamknięta
  zostawia dropdown, gdy klikniesz inną aplikację, otwarta chowa go jak dotąd. To ta sama opcja co
  „Chowaj, gdy klikniesz inną aplikację” w Opcje → Dropdown. Kłódka jest tylko przy włączonym
  dropdownie.
- **Przeciągnięty plik trafia do sesji.** Obrazek albo plik upuszczony na kafelek wpisuje się jako
  ścieżka (jak w Terminalu i iTermie), więc Claude Code bierze obrazek jako załącznik. Wcześniej
  upuszczony plik zastępował całe okno desk i trzeba było zabić aplikację; upuszczenie poza
  kafelkiem nic teraz nie robi.

## 0.1.17 (2026-10-28)

- **desk po angielsku.** Opcje → Ogólne → Język przełącza interfejs między polskim a angielskim od
  razu, łącznie z podpowiedziami, skrótami i komunikatami błędów. Pierwsze uruchomienie bierze język
  systemu (polski albo, przy każdym innym, angielski). Dotychczasowe ustawienia zostają po polsku.
- **Klon z GitHuba w „Nowym projekcie”.** Wpisujesz nazwę, a pod polem pojawiają się pasujące repo, do
  których masz dostęp przez `gh` (twoje, współdzielone i z organizacji). Wybór strzałkami i ↵ albo
  kliknięciem zamienia „git init” na „Sklonuj i otwórz”; nazwę folderu można zmienić. Tekst wpisany
  w ⌘P przed „+ Nowy projekt…” trafia od razu do pola nazwy.
- **Repo z GitHuba w ⌘P.** Pod lokalnymi wynikami pojawiają się pasujące repo, których nie masz
  lokalnie (pusta kropka, znacznik „GitHub”, obok folder docelowy). ↵ klonuje je do folderu projektów
  i od razu otwiera kafelek z wybranym agentem.
- **„Nowy projekt” proponuje folder, który istnieje.** Zamiast na sztywno `~/Documents/projects`
  desk bierze pierwszy istniejący z typowych miejsc (`~/Projects`, `~/Developer`, `~/Code`, …,
  pisany tak jak na dysku), a gdy żadnego nie ma, folder domowy. Po pierwszym projekcie dalej
  pamięta ostatnio wybrany folder.

## 0.1.16 (2026-10-28)

- **Wyjście z dropdownu jednym kliknięciem.** W miejscu świateł okna jest „▭ okno”: desk wraca do
  zwykłego okna tam, gdzie było przed pierwszym ⌘`. Skrót zostaje włączony, więc kolejne ⌘` znowu
  wysuwa dropdown.
- **Dropdown trzyma się górnej krawędzi.** Nie da się go przeciągnąć. Wysokość zmienia się dolną
  krawędzią, a przeciągnięcie górnej albo bocznej też zostawia go na górze, na całą szerokość.

## 0.1.15 (2026-10-27)

- **Zakładki nad kafelkiem na pełnym ekranie (⌘E).** Wąski pasek pokazuje otwarte sesje w kolejności
  ⌘1–9: kropka stanu, projekt, rodzaj sesji i skrót. Bieżąca ma kolor projektu, a klik w inną
  przełącza na nią. Przy jednej sesji paska nie ma.
- **Zamknięcie sesji na pełnym ekranie nie wychodzi z niego.** Po ⌘Q (albo ⌘⇧Q, albo gdy sesja się
  skończy) ekran dostaje sąsiednia sesja, jak po zamknięciu zakładki.
- **Dropdown z góry ekranu (⌘`), jak w iTerm.** Skrót działa w każdej aplikacji: desk zjeżdża
  z animacją z góry ekranu, na którym jest kursor, na całą szerokość pod paskiem menu i nad
  innymi oknami, na każdym biurku (Space). Drugie ⌘` chowa go w górę i oddaje fokus poprzedniej
  aplikacji. Chowa się też sam po kliknięciu innej aplikacji. Pasek menu zostaje od aplikacji,
  w której pracujesz, a okno nie ma świateł (zamknij, zwiń, powiększ): w ich miejscu jest
  podpowiedź, który skrót chowa desk. Na czas trybu dropdown
  desk znika z Docka i z ⌘Tab.
- **Opcje mają trzy zakładki:** Ogólne (dotychczasowe ustawienia), Dropdown i Skróty.
- **Każdy skrót desk można zmienić** w Opcje → Skróty: kliknij skrót i naciśnij nowy, ↺ wraca do
  domyślnego. Zajęty skrót (inna akcja, ⌘C / ⌘V, ⌘Z...) desk odrzuca z komunikatem. Nowe skróty
  widać od razu w dolnym pasku i podpowiedziach. Stałe zostają ⌘1–9, kopiuj / wklej, klawisze
  palety i ⌘S w edytorze.
- W Opcje → Dropdown: wysokość, czas animacji (0 bez animacji), chowanie przy utracie fokusu
  i wyłączenie, które przywraca zwykłe okno. Skrót dropdownu zmienisz w Opcje → Skróty. Wysokość
  ustawiona przeciągnięciem dolnej krawędzi zostaje na następne razy. Na Windows i Linuksie
  domyślny skrót to Ctrl+` i jest wyłączony. W czasie blokady skrót nic nie robi.
- Esc zamyka Opcje także wtedy, gdy fokus jest w terminalu.
- Dolny pasek: skróty, które się nie mieszczą, znikają w całości, a liczniki sesji zostają.
- README z nowymi zrzutami: podgląd, dropdown, pełny ekran z zakładkami, skróty i motywy.
- **Prawy klik w terminalu nie otwiera już menu.** Wyskakiwały dwa naraz: menu tmuxa (podział,
  zamiana, zamknięcie panelu) i systemowe (Wytnij, Pisownia, Mowa). Kafelki układa desk, więc
  oba zniknęły. Programy, które obsługują mysz (vim, htop), dalej dostają prawy klik. Działające
  sesje dostają nowe ustawienie przy starcie desk. Menu tmuxa można włączyć z powrotem w Opcje →
  Ogólne („Menu tmuxa pod prawym klikiem w terminalu”). Włączone zostaje otwarte po puszczeniu
  przycisku i przy ruchu myszy, a pozycję wybiera się kliknięciem.

## 0.1.13 (2026-10-27)

- **Zamykanie kafelka to ⌘Q, a zabijanie sesji ⌘⇧Q** (Ctrl⇧Q i Ctrl⇧⌫ na Windows i Linux).
  ⌘Z znów cofa w polach tekstowych. ⌘Q nie zamyka już desk: do tego służy menu desk › Quit desk.
  desk przechwytuje ⌘⇧Q, zanim zrobi to macOS, więc skrót nie wylogowuje z systemu.
- **Okno pamięta swoje miejsce.** Otwiera się na tym samym monitorze, w tym samym miejscu
  i rozmiarze. Gdy tego monitora nie ma, okno otwiera się domyślnie.

## 0.1.12 (2026-10-27)

- **Blokada zasłania też Dock i pasek menu na drugim monitorze.** Zasłona leżała pod nimi, więc
  dało się kliknąć Dock albo pasek menu i uruchomić inną aplikację. Teraz leży nad nimi i nad
  menu, ale pod oknem Touch ID, więc to okno widać na każdym monitorze. Zasłony nie znikają też
  na czas odblokowania.

## 0.1.11 (2026-10-27)

- **Klikalne ścieżki względne i dokumenty.** Ścieżka taka jak `docs/superpowers/plans/plan.md`,
  którą agent wypisze w terminalu, otwiera się w panelu jako plik projektu kafelka. Do stron,
  obrazków i PDF doszły `.md`, `.mmd`, `.json`, `.csv`, `.tsv` i `.txt`. Sama nazwa bez folderu
  (`README.md`) zostaje zwykłym tekstem.

## 0.1.10 (2026-10-27)

- **Nazwy kafelków.** ✎ w nagłówku albo prawy klik na tytule pozwala nadać kafelkowi własną
  nazwę, np. „logi API”. Jest widoczna w nagłówku i na mini kartach, a desk ją pamięta. Pusta
  nazwa przywraca domyślną.
- **Zwijanie kafelka (⌘J albo – w nagłówku).** Zostaje sam nagłówek z ostatnią linią wyjścia, na
  przykład terminal, który tylko wypisuje logi. Sesja działa dalej. ⌘J, klik w nagłówek, ⌘1–9
  albo ekran pełny go rozwijają. Desk pamięta zwinięte kafelki.
- **Logowanie z Bitwardenem.** Przeglądarka w panelu nie obsługuje rozszerzeń, więc gdy strona
  ma pole hasła, na pasku panelu pojawia się „🔑 Zaloguj w Brave (Bitwarden)”. Jedno kliknięcie
  otwiera ją w Brave albo Chrome, gdzie działa menedżer haseł.

## 0.1.9 (2026-10-27)

- **tmux przychodzi z desk.** Na macOS i Linuksie bez tmux każda sesja kończyła się błędem
  „tmux: No such file or directory”. Teraz tmux jest w aplikacji na macOS i w AppImage, a paczka
  `.deb` instaluje go z repozytorium systemu. Własny tmux w PATH ma pierwszeństwo. Gdyby nie było
  żadnego, desk sam trzyma sesje (jak na Windows) i mówi o tym przy starcie.
- **Agenci instalują się sami.** Kafelek z agentem, którego nie ma (Claude Code, Codex, Cursor,
  opencode, Gemini, aider), uruchamia jego oficjalny instalator na widoku, a potem agenta.
  W palecie taki agent ma znak ↓.
- **Cursor** (`cursor-agent`) jest na liście agentów.

## 0.1.8 (2026-10-27)

- **Blokada zasłania wszystkie monitory.** Do tej pory przykrywała tylko ekran z oknem desk, a na
  drugim monitorze można było normalnie pracować. Teraz każdy inny ekran przykrywa ciemne okno,
  zawsze na wierzchu. Przyjmuje kliknięcia, ale nigdy nie dostaje fokusu. Monitor podłączony
  w trakcie blokady też dostaje zasłonę (w ciągu sekundy).

## 0.1.7 (2026-10-26)

- Cmd+Z i Cmd+Shift+Z znowu zamykają i zabijają sesję, gdy fokus jest w terminalu. Wyjątek
  dla pól tekstowych z 0.1.3 łapał też ukryte pole xterm. Edytor plików dalej cofa i ponawia.

## 0.1.6 (2026-10-26)

- **Kopiowanie i wklejanie w terminalach** przez systemowy schowek: Cmd+C / Cmd+V
  (Ctrl+Shift+C / V na Windows i Linux) oraz zaznaczenie myszą w tmux (OSC 52).
- **Rozmiar czcionki terminala**: Cmd+= / Cmd+- / Cmd+0 (Ctrl+Shift na Windows i Linux) i w Opcjach,
  zapisywany w układzie.
- Programy w terminalu mogą ustawić schowek tylko do 3 s po Twoim kliknięciu lub klawiszu
  w tym kafelku, do 1 MB, zawsze z powiadomieniem. Zablokowane próby też są pokazane. Liczą się
  tylko prawdziwe kliknięcia i klawisze, nie odpowiedzi, które terminal wysyła sam. Programy nie
  mogą czytać schowka.

## 0.1.5 (2026-10-26)

- Limity Claude są pobierane z konta co 5 minut (to samo, co `/usage`, bez modelu), więc
  bezczynny desk nie pokazuje już starych liczb. Token idzie do curl przez stdin i nigdzie nie
  jest zapisywany.
- Z kilku sesji wygrywa najświeższy odczyt limitów, a nie najnowszy plik. Okno 5h nie znika.

## 0.1.4 (2026-10-25)

- Ścieżki plików łamane na kilka wierszy terminala są klikalne w całości.

## 0.1.3 (2026-10-25)

- **Edytor w panelu z kolorowaniem składni** (CodeMirror, kolory z motywu). Pliki kodu otwierają
  się od razu do edycji. Markdown, diagramy i tabele startują jako podgląd.
- Rozmowy z Cmd+R mają własną ramkę, jak nowy projekt.
- Aktualizacja pobiera paczkę do nowego, prywatnego folderu i usuwa ją po instalacji.

## 0.1.2 (2026-10-25)

- **Powiadomienie o aktualizacji i instalacja** z górnego paska (sprawdzane raz dziennie lub
  z Opcji).
- Przycisk przeglądarki w górnym pasku. Strony WWW otwierają się w Brave, a bez niego w Chrome.
- **Drzewo plików projektu w panelu (⌘F)**: filtr nazw, `?tekst` szuka w treści plików,
  „dodaj do sesji” wkleja `@ścieżka` do aktywnego Claude.
- Zmienne ze skryptów pnpm/npm nie trafiają już do sesji (pnpm odmawiał wersji projektu).

## 0.1.1 (2026-10-25)

- **Blokada i kawa na Windows i Linux**: Windows Hello (PIN, odcisk palca, twarz) i hasło konta
  przez PAM. Na Windows kawa przy zamkniętej klapie i ochrona baterii.
- **16 motywów**, ciemnych i jasnych, w Opcjach.
- **Panel boczny (⌘W)**: podgląd linków i plików, Markdown, Mermaid, przeglądarka. Edycja plików
  tekstowych (✎, ⌘S), a ↗ otwiera plik w domyślnej aplikacji. Przy otwartym panelu aktywna sesja
  jest na środku, a reszta to mini karty z lewej.
- Kolumny dopasowują się do liczby projektów, sesji i rozmiaru okna.
- desk uruchomiony z terminala w Claude Code nie przekazuje sesjom zmiennych sesji nadrzędnej.
- Sesje Claude z folderu tymczasowego systemu nie pojawiają się na liście projektów.

## 0.1.0 (2026-10-25)

Pierwsze wydanie: siatka terminali w tmux, po jednej sesji agenta na projekt, stan z hooków
Claude Code, wykrywanie projektów, kolory projektów, kawa, blokada (Cmd+B) z Touch ID, limity planu
w górnym pasku, ramki projektów z kilkoma sesjami (⌘D, ⌘T), nowy projekt (⌘N), rozmowa (⌘R),
przełączanie brancha, uruchamianie komend projektu (⌘U), sesje natywne na Windows (ConPTY).
