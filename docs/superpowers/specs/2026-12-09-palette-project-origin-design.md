# Skąd jest projekt i ile zajmuje: paleta ⌘P

## Po co

Paleta pokazuje projekt jako nazwę folderu i ścieżkę. Nie widać, czy folder jest klonem repo,
czy pustym projektem z `git init`: 2026-12-08 projekt założony jako pusty folder zamiast klonu
wyglądał w palecie dokładnie tak samo jak klon. Nazwa folderu bywa myląca (folder nazwany
inaczej niż repo, np. drugi klon albo repo przemianowane), więc paleta podsuwa też „sklonuj”
repo, które już jest na dysku pod inną nazwą. Do tego projekty są duże (jeden z nich: folder
70.9 GB + 26 worktree 65.9 GB), a rozmiar widać tylko przy worktree.

Cel: w wierszu projektu widać, z jakiego repo pochodzi (albo że z żadnego) i ile zajmuje
na dysku razem ze swoimi worktree; wpisanie nazwy repo znajduje projekt.

## Cele, nie-cele, anty-cele

- **Cele:** oznaczenie pochodzenia w wierszu projektu (repo / tylko lokalnie / bez gita) ze
  szczegółami po najechaniu; łączny rozmiar projektu (folder + jego worktree) z podziałem po
  najechaniu; szukanie po nazwie repo; brak podpowiedzi „sklonuj” dla repo, które już jest.
- **Nie-cele:** otwieranie repo w przeglądarce kliknięciem; pytanie GitHuba o cokolwiek nowego;
  `git fetch`; zmiany w wierszach worktree i w zwiniętym wierszu scalonych; zmiany w oknie ⌘N;
  sprzątanie czegokolwiek.
- **Anty-cele:** wolniejsze otwieranie palety; zablokowane okno przy liczeniu dużych folderów;
  hasła i tokeny z adresu remote na ekranie; liczenie tego samego worktree dwa razy.

## Sposoby (wybrany: A)

- **A. Odczyt `config` repo w Rust przy wykrywaniu projektów (wybrany).** Plik czytany wprost,
  bez procesu `git`, jak dziś `.git/HEAD`; kilkadziesiąt małych plików, czas pomijalny.
- B. `git remote -v` na każdy projekt. Proces na projekt przy każdym ⌘P: wolniej, bez zysku.
- C. Dopasowanie do listy z GitHuba (`gh`). Działa tylko z zalogowanym `gh`, nie rozpozna
  repo spoza listy i nie odróżni „tylko lokalnie” od „nie wiem”.

Makieta zaakceptowana przez użytkownika 2026-12-09 (oznaczenie repo, rozmiar przy projekcie,
szukanie po repo: trzy razy „tak”).

## Jak działa

### Pochodzenie (Rust → `Project.remotes`)

`discovery::Project` dostaje `remotes: Vec<Remote>` (`{ name, url }`), w kolejności z pliku,
`origin` pierwszy. Plik: `<gitdir>/config`; w linked worktree `<commondir>/config` (ten sam co
w repo głównym). Parser rozumie `[remote "nazwa"]` i stare `[remote.nazwa]`, klucz `url`
(wielkość liter bez znaczenia), wartość w cudzysłowie i komentarz `#`/`;` po wartości; pierwszy
`url` danego remote. `include`, `insteadOf` i `config.worktree` są pomijane. Brak pliku albo
błąd: pusta lista.

### Wiersz projektu (frontend)

Nowy `<span class="origin">` między ścieżką a etykietami, tylko w wierszach bez wiersza-rodzica
(projekt główny albo worktree, którego repo nie ma na liście):

- remote `origin` (albo pierwszy) rozpoznany jako `host/właściciel/repo`: dla `github.com`
  `○ właściciel/repo` (puste kółko jak przy repo do sklonowania), dla innych hostów
  `host/właściciel/repo` bez kółka; nierozpoznany (np. ścieżka lokalna): adres bez hasła;
- `isGit` bez remote: „tylko lokalnie” (żółtawe);
- bez gita: „bez gita” (szare).

Najechanie (`title`): każdy remote w wierszu `nazwa  host/właściciel/repo`. Z adresów
`https://user:token@…` login i hasło są wycinane przed pokazaniem. Repo zajmuje najwyżej 45%
szerokości wiersza, potem „…”; ścieżka skraca się pierwsza.

### Rozmiar projektu

- Nowe polecenie `project_size(path, skip) -> Option<u64>` (async), liczy jak `dir_size`, ale
  pomija foldery ze `skip` (worktree leżące wewnątrz folderu projektu, liczone osobno). Limit
  5 minut (folder 70.9 GB liczy się ok. 51 s); po limicie `None`.
- Frontend: `ProjectSizes` mierzy po jednym folderze naraz, w kolejności wierszy, tylko
  rozmiary starsze niż godzina; wynik trzymany w pamięci i w `localStorage`, więc po restarcie
  aplikacji rozmiary są od razu. Nowe otwarcie palety podmienia kolejkę, nie zaczyna drugiego
  liczenia. Paleta zamknięta: liczenie trwa dalej. Bez paska postępu.
- Wiersz projektu: `nazwa · 136.8 GB` (folder + znane rozmiary jego worktree), dopiero gdy
  rozmiar folderu jest znany. Najechanie: „folder projektu”, „worktree (n)”, „w tym scalone
  (n)” (scalony = `merged` i bez zmian, jak etykieta „scalony”). Worktree bez wiersza-rodzica
  pokazuje własny rozmiar ze `WorktreeStore`.

### Szukanie i podpowiedzi klonowania

- `rank()` dopasowuje też `właściciel/repo` każdego remote (z karą jak dopasowanie rodzica),
  więc nazwa repo znajduje folder nazwany inaczej.
- Enter bez ruszania strzałek: dokładna nazwa folderu albo dokładna nazwa repo projektu
  lokalnego wygrywa z repo z GitHuba.
- Repo z GitHuba nie jest podpowiadane do sklonowania, gdy któryś projekt ma je jako remote
  (porównanie `właściciel/repo` bez wielkości liter) albo, jak dziś, folder ma jego nazwę.

## Testy

Rust: parser configu (cudzysłowy, komentarze, stara składnia, kilka remote), `discover` z
remote w repo i w worktree, `dir_size` z pominięciem. TS: parsowanie adresów (https, scp,
ssh z portem, podgrupy, ścieżki, wycinanie hasła), `rank` po repo, filtr podpowiedzi
klonowania, `ProjectSizes` (kolejka, świeżość, zapis), wiersz palety (oznaczenia, rozmiar,
podpowiedź). Wizualnie: prawdziwa paleta zbudowana Vite z danymi z `mockIPC`, zrzut z Chrome.

## Decyzje zostawione wykonawcy

Nazwy kluczy tłumaczeń i klas CSS; dokładny tekst podpowiedzi po najechaniu w języku
angielskim.
