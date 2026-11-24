# Okno gita

## Po co

Użytkownik chce pracować na branchach bez przechodzenia do PhpStorma: zobaczyć historię z grafem
jak w PhpStormie (Git → Log) i pod prawym przyciskiem przełączyć branch, zrobić merge, założyć
nowy branch od bieżącego i wypchnąć go. Wzorem jest widok Git Log w PhpStormie: po lewej drzewo
branchy (HEAD, Local, Remote → origin, …), po prawej lista commitów z grafem torów, opisem,
etykietami branchy, autorem i datą.

## Cele

- Osobne okno systemowe „desk — git” (wybór użytkownika), które można trzymać na drugim monitorze.
  Zapamiętuje miejsce i rozmiar.
- Pokazuje repozytorium projektu aktywnego kafelka głównego okna i idzie za nim, tak jak okno
  plików. W nagłówku okna: nazwa projektu i bieżący branch.
- **Lewa kolumna, drzewo branchy:**
  - „HEAD (bieżący branch)”,
  - „Lokalne”: lokalne branche; bieżący oznaczony ikoną etykiety, `main`/`master` gwiazdką,
  - „Zdalne”: folder na każdy remote (`origin`, …), w nim jego branche (bez `origin/HEAD`).
  - Nazwy z `/` (np. `feat/x`) płasko, bez zagnieżdżania folderów (decyzja: Claude).
- **Prawa kolumna, lista commitów** (wszystkie branche i tagi, najnowsze na górze):
  - graf: kropka commitu i linie do rodziców, każdy tor w swoim kolorze, merge jako kropka
    z obwódką, jak w PhpStormie,
  - opis (pierwsza linia); commity merge przygaszone (szare), jak na zrzucie,
  - etykiety refów przy commicie: lokalne branche, zdalne (`origin/dev`), tagi; bieżący
    branch wyróżniony; kilka refów na tym samym commicie w jednej etykiecie („origin & master”),
  - autor, data w formacie `19.11.2026, 21:16` (strefa systemu).
- **Menu pod prawym przyciskiem na branchu w drzewie** (lokalnym albo zdalnym):
  - **Przełącz** (`git switch`, jak dziś w kafelku; zdalny branch bez lokalnego tworzy lokalny,
    który go śledzi). Dla bieżącego branchu niedostępne.
  - **Merge 'X' into 'bieżący'**: `git merge X` do bieżącego branchu. Dla bieżącego niedostępne.
  - **Nowy branch od 'bieżący'…**: pyta o nazwę, `git switch -c nazwa`. Dostępne na bieżącym
    branchu (i na „HEAD”).
  - **Push**: wypycha bieżący branch. Dostępne tylko na bieżącym lokalnym branchu.
- Podwójne kliknięcie branchu w drzewie = Przełącz (jak w PhpStormie). Pojedyncze kliknięcie
  przewija listę do commitu, na który wskazuje branch, i go zaznacza (decyzja: Claude).
- Przyciski na górze okna: **Fetch** (`git fetch --all --prune`, żeby zdalne branche były świeże
  przed merge; decyzja: Claude) i **⟳** (odśwież).
- Akcje idą w tle, bez terminala. Wynik: krótki komunikat w oknie („gotowe” albo treść błędu
  gita) i od razu odświeżona lista. W trakcie akcji przyciski i menu są zablokowane, a przy
  przycisku jest kręciołek.

## Czego nie robimy

- Klik w commit nic nie otwiera: bez podglądu zmian commitu, bez listy plików (osobna, większa
  rzecz na później).
- Bez force pusha, bez usuwania branchy, bez rebase, cherry-picka, resetu, revertu, tagowania,
  pulla (Fetch + Merge 'origin/x' robi to samo jawnie).
- Bez rozwiązywania konfliktów w oknie.
- Bez filtrów i wyszukiwania w logu.
- Bez kilku okien gita naraz.
- Okno nie odpytuje gita w tle co kilka sekund.

## Czego nie wolno zepsuć

- Dzisiejsze przełączanie branchu z nagłówka kafelka działa jak dziś.
- Nic nie ginie: przełączanie i merge polegają na tym, że git sam odmawia, gdy lokalne zmiany
  zostałyby nadpisane; okno pokazuje wtedy jego komunikat. Żadnych `--force`, `--hard`,
  `stash` po cichu.
- Gdy na tym projekcie pracuje agent (kafelek w stanie `working`), przełączenie i merge pytają
  o potwierdzenie, jak dziś `switchBranch` (`app.busyBranch`).
- Push nigdy nie wisi: w tle nikt nie wpisze hasła. Git i ssh nie mogą pytać (bez promptu
  terminala, ssh w trybie bez pytań), a całość ma limit czasu (np. 60 s). Gdy push padnie przez
  uwierzytelnienie albo limit czasu, okno pokazuje błąd i przycisk **„Push w terminalu”**, który
  otwiera w głównym oknie kafelek shell w folderze projektu z tą samą komendą `git push`.
- Blokada desk: okno gita jest wtedy schowane i nie da się go pokazać do odblokowania, tak jak
  okno plików (pilnuje Rust).
- Okno gita dostaje tylko swoje komendy (osobna capability dla jego etykiety), nie `pty_write`,
  `quit_desk` ani `save_layout`.
- Repo w trakcie operacji, którą zostawił ktoś inny (terminal, agent), też jest pokazywane poprawnie.
  Komendy do odczytu nie biorą `index.lock` (`--no-optional-locks`, jak `summary`).

## Sposoby

### Gdzie widok (wybrany: osobne okno)

1. **Osobne okno „desk — git” (wybrany przez użytkownika).** Pełna szerokość jak w PhpStormie,
   można je trzymać na drugim monitorze. Ten sam wzór co okno plików (`files_window.rs`,
   `files.html`, `capabilities/files.json`).
2. Panel z boku jak pliki: za wąski na graf + opis + autora + datę. Odrzucony.
3. Duży dymek spod górnego paska jak Docker: znika przy kliknięciu obok. Odrzucony.

### Jak wykonywać akcje (wybrany: w tle)

1. **W tle, wynik w oknie (wybrany przez użytkownika).** Jak w PhpStormie: klik i od razu wynik.
   Gdy push potrzebuje hasła, przycisk „Push w terminalu”.
2. Każda akcja w kafelku terminala: widać hasła i konflikty, ale każdy klik zostawia kafelek do
   zamknięcia. Odrzucony.

### Graf (jedna sensowna droga)

Własny układ torów w TS z listy commitów i ich rodziców, rysowany w SVG w każdym wierszu.
`git log --graph` daje ASCII, którego nie da się ładnie przerysować; biblioteki (gitgraph.js)
mają własny wygląd i nie biorą gotowego logu.

## Jak działa

### Okno

- Etykieta `git`, strona `git.html` z własnym `git-main.ts` (wpis w `vite.config.ts` obok
  `files`), tytuł „desk — git”, tło jak główne okno, minimum ok. 600×300.
- Tworzy je Rust na żądanie, nie przy starcie. Zamknięcie tylko chowa (jak okno plików).
- Miejsce i rozmiar: `window_place.rs`, osobny plik obok tego od okna plików.
- Otwieranie: nowy przycisk w górnym pasku z ikoną brancha (obok folderu i wieloryba),
  wciśnięty, gdy okno jest widoczne. Drugi klik chowa okno (decyzja: Claude).
- Aktywny projekt: okno czyta go przy starcie i dostaje zdarzeniem przy każdej zmianie aktywnego
  kafelka; wtedy ładuje log nowego repo. Gdy aktywny kafelek nie jest w repo gita (albo to
  rozmowa bez projektu): napis „To nie jest repozytorium gita” zamiast drzewa i listy.
- Język, motyw i rozmiar interfejsu: jak w oknie plików, z bootstrapu i zdarzeń.

### Dane (Rust, `git.rs`)

- **Refy:** `git for-each-ref` dla `refs/heads`, `refs/remotes`, `refs/tags` z nazwą, hashem
  commitu i (dla lokalnych) upstreamem; do tego bieżący branch (albo odłączony HEAD).
- **Log:** `git log --all --topo-order` (kolejność, w której rodzic jest zawsze niżej od
  dziecka, potrzebna do torów) z hashem, rodzicami, autorem, datą autora i pierwszą linią
  opisu, w formacie z separatorami, których nie ma w opisach (np. `%x1f` / `%x1e`). Pierwsza
  porcja 500 commitów; kolejne po przewinięciu na dół (`--skip`).
- Wszystkie komendy przez istniejący `git()` (bez fsmonitora z konfiguracji repo).
- **Stan repo:** czy trwa merge (`MERGE_HEAD`), żeby pokazać pasek „Trwa merge z konfliktami:
  rozwiąż je w terminalu albo `git merge --abort`”.

### Akcje (Rust)

Każda sprawdza dane wejściowe jak dziś `switch`: nazwa nie zaczyna się od `-`, branch istnieje
(dla merge i switch), argumenty po `--end-of-options`.

- **Switch:** istniejące `git::switch`.
- **Merge:** `git merge --no-edit <ref>` (`ref` z listy refów, lokalny albo zdalny). Gdy git
  zgłosi konflikt, repo zostaje w stanie merge, okno pokazuje komunikat i pasek „Trwa merge”.
  Desk niczego nie przerywa.
- **Nowy branch:** nazwa sprawdzona `git check-ref-format --branch`, potem
  `git switch -c <nazwa>`. Istniejąca nazwa: błąd gita.
- **Push:** remote = upstream bieżącego branchu; bez upstreamu `origin`, a bez `origin` jedyny
  remote; inaczej błąd „brak remote”. Bez upstreamu `git push -u <remote> <branch>`, z nim
  `git push`. Środowisko: `GIT_TERMINAL_PROMPT=0`, a gdy użytkownik nie ma własnego
  `GIT_SSH_COMMAND`, `ssh -o BatchMode=yes`; limit czasu procesu. Odrzucony push
  (non-fast-forward): komunikat gita, bez force.
- **Fetch:** `git fetch --all --prune` z tym samym środowiskiem i limitem co push.
- Po każdej akcji główne okno dostaje znać, żeby odświeżyć branch w nagłówkach kafelków
  (dziś robi to `poll()`).

### Graf (TS, czysta funkcja z testami)

- Wejście: commity w kolejności z logu (hash, rodzice). Wyjście dla każdego wiersza: tor kropki,
  linie wchodzące z góry i wychodzące w dół (z toru do toru), kolor toru.
- Zasady jak w zwykłych grafach gita: pierwszy rodzic dziedziczy tor dziecka; kolejni rodzice
  merge dostają wolny tor; tor zwalnia się, gdy jego linia dochodzi do commitu; kolory przypisane
  do toru, z palety motywu.
- Porcje: dociągnięcie kolejnych 500 commitów liczy tory dalej od stanu po poprzedniej porcji.

## Testy

- **Rust:** na tymczasowych repo, tak jak testy w `git.rs`: refy (lokalne, zdalne, tagi, bieżący,
  odłączony HEAD); parsowanie logu (opis z dziwnymi znakami, merge z dwoma rodzicami); merge
  czysty, merge z konfliktem (stan merge widoczny), merge odmówiony przez lokalne zmiany; nowy
  branch (zła nazwa, istniejąca nazwa); push do lokalnego „gołego” repo jako remote (z upstreamem
  i bez); odrzucenie argumentów zaczynających się od `-`; capability okna `git` ma swoje komendy
  i nie ma `pty_write`, `quit_desk`, `save_layout`.
- **TS:** układ torów (prosta linia, branch i merge, kilka równoległych torów, porcje); budowa
  drzewa branchy z refów; które pozycje menu są dostępne na którym branchu; format daty.
- **Ręcznie:** otwarcie z paska, zmiana aktywnego kafelka, przełączenie, merge `dev` → `master`,
  merge z konfliktem, nowy branch, push nowego branchu, push z kluczem SSH na hasło bez agenta
  (przycisk „Push w terminalu”), Fetch, blokada desk, drugi monitor, restart desk.

## Decyzje po przeglądzie budującego (decyzje: Claude)

- **Przełącz na zdalnym branchu** (np. `origin/dev`), jak „Checkout” w PhpStormie. Akcja dostaje
  pełną nazwę refa, a nie nazwę bez remote, więc nie da się nią zrobić dzisiejszego `git::switch`;
  potrzebny jest nowy wariant:
  - bez lokalnego `dev`: `git switch --track origin/dev` (działa też, gdy `dev` jest na kilku
    remote'ach);
  - lokalny `dev` jest, a `origin/dev` jest tylko przed nim: przełącza na `dev` i przewija go
    (`git merge --ff-only origin/dev`); komunikat „przełączono i zaktualizowano”;
  - lokalny `dev` jest i jest równy albo przed `origin/dev`: tylko przełącza;
  - lokalny `dev` rozjechał się z `origin/dev`: przełącza na `dev` i mówi wprost, że lokalny
    `dev` różni się od `origin/dev` (ile commitów do przodu / do tyłu); niczego nie scala.
- **Okna logowania przy push i fetch są dozwolone.** Okna, które użytkownik sam ustawił (Git
  Credential Manager, pęk kluczy macOS, `GIT_ASKPASS` / `SSH_ASKPASS`), pokazują się normalnie.
  Zablokowane jest tylko pytanie w terminalu (`GIT_TERMINAL_PROMPT=0`). Limit czasu to 2 min,
  żeby zdążyć się zalogować w takim oknie. Przycisk „Push w terminalu” pojawia się przy błędzie
  uwierzytelnienia albo po przekroczeniu limitu.
- **Ustawień ssh użytkownika nie ruszamy.** `ssh -o BatchMode=yes` desk ustawia tylko wtedy, gdy
  nie ma `GIT_SSH_COMMAND`, `GIT_SSH`, `core.sshCommand` (konfiguracja repo albo globalna) ani
  `SSH_ASKPASS`. W przeciwnym razie zostaje to, co ustawił użytkownik, a pilnuje limit czasu.

## Zostawione budującemu

- Nazwy komend, zdarzeń i plików TS; jak okno gita i główne okno rozmawiają (wzór: okno plików).
- Czy okno ma własny CSS, czy `styles.css` z klasą na `body`.
- Dokładny wygląd SVG grafu (grubości, promienie) w granicach „jak PhpStorm”.
- Wybór listy przewijanej (zwykła lista DOM wystarczy dla kilku tysięcy wierszy; wirtualizacja
  tylko gdy będzie wolno).
- Teksty pl/en w `locales` i `tr!`.
