# Stan worktree i sprzątanie z palety

## Po co

desk pokazuje worktree pod repo głównym, ale nic o nich nie wie i nie umie ich usunąć. Efekt
z 2026-12-08: `desk-dropdown` ma 19 worktree, z czego 17 jest czystych i w całości w
`upstream/main`; zajmują 130 GB (prawie wszystko to `src-tauri/target`). W całym `~/Projects`
jest 102 worktree w 13 repo, ok. 197 GB. Paleta bez zapytania jest zalana wierszami sprzed
tygodni, a nazwa folderu bywa myląca (`notifications` trzyma `chore/release-0.2.0`).

Cel: w palecie widać, które worktree są jeszcze potrzebne, a niepotrzebne da się usunąć
jednym skrótem, bez ryzyka utraty pracy.

## Cele, nie-cele, anty-cele

- **Cele:** stan każdego worktree (gałąź, zmiany, scalony czy nie, rozmiar); scalone i czyste
  zwinięte w jeden wiersz; usuwanie pojedynczego worktree i wszystkich scalonych danego repo.
- **Nie-cele:** tworzenie worktree z desk, wspólny `CARGO_TARGET_DIR`, czyszczenie samego
  `target`, usuwanie gałęzi zdalnych, `git fetch` z desk, pytanie GitHuba (`gh`) o stan PR,
  automatyczne sprzątanie w tle, powiadomienia „worktree do usunięcia”, worktree, których
  paleta dziś nie pokazuje (`<repo>/.claude/worktrees/`, repo główne poza skanem), szukanie
  procesów spoza desk działających w worktree.
- **Anty-cele:** utrata niezacommitowanej albo niescalonej pracy; usunięcie czegokolwiek bez
  potwierdzenia; `--force` w jakiejkolwiek postaci; ruszenie gałęzi `main`, `master`, `develop`.

## Sposoby (wybrany: B)

- A. Samo zwijanie w palecie worktree starszych niż N dni. Tanie, ale maskuje problem: dysk
  i martwe worktree zostają, a próg wieku to zgadywanie. Odrzucony.
- **B. Stan worktree i sprzątanie z palety (wybrany przez użytkownika).** Zwijanie opiera się
  na fakcie (scalony i czysty), a nie na wieku; usuwa przyczynę we wszystkich repo.
- C. Wspólny katalog budowania dla sesji w worktree. Pomaga tylko projektom Rust, nie zmienia
  listy, równoległe buildy blokują się nawzajem. Odrzucony.

## Jak działa

### Stan worktree (Rust, tylko odczyt)

Nowe polecenie `worktree_states(paths: Vec<String>) -> Vec<WorktreeState>`, asynchroniczne,
worktree sprawdzane równolegle; dla każdej ścieżki z `Project.worktreeOf != null`:

- `branch`: jak dziś `git::branch` (nazwa gałęzi albo 7 znaków przy detached HEAD).
- `dirty`: liczba wierszy `git status --porcelain` (jak `git::summary`, limit 3 s).
- `merged`: prawda, gdy HEAD jest w całości w gałęzi bazowej. Gałęzie bazowe to wszystkie
  istniejące refy `main`, `master`, `develop`: lokalne i każdego remote (`upstream/main`,
  `origin/main`…). Scalony = dla którejś z nich `git merge-base --is-ancestor HEAD <baza>`
  albo `git cherry <baza> HEAD` nie zwraca żadnego wiersza `+` (te same zmiany po rebase).
  Squash wielu commitów nie zostanie rozpoznany: taki worktree jest „niescalony” (bezpieczna
  strona), da się go usunąć pojedynczo.
- `ignored`: nazwy ignorowanych plików i katalogów najwyższego poziomu
  (`git status --porcelain --ignored`, katalogi zwinięte przez gita: `target/`, `.env`).
- `ahead`: liczba commitów z HEAD spoza najbliższej bazy (do tekstu potwierdzenia).
- `sizeBytes`: rozmiar katalogu, liczony w Rust (bez `du`, działa też na Windows), nie
  podąża za dowiązaniami. Rozmiar przychodzi osobno i później niż reszta (osobne polecenie
  albo kanał), bo 40 GB `target` liczy się sekundami; brak rozmiaru niczego nie blokuje.
- Błąd, brak `git`, przekroczony czas: stan `null`, worktree traktowany jak niescalony.

Wynik trzymany w pamięci aplikacji. Pierwsze otwarcie palety po starcie pokazuje listę jak
dziś i przebudowuje ją raz, gdy stan dojdzie; kolejne otwarcia startują z pamięci i odświeżają
stan w tle. desk nie robi `git fetch`: nieaktualne refy zdalne dają co najwyżej „niescalony”.

### Paleta

Bez zapytania, pod repo głównym:

```
● desk-dropdown                          ~/Projects/desk-dropdown    otwarty  now
  ↳ mutant · chore/mutant-build          26 zmian · 4,6 GB                    38d
  ↳ test-bundle · 7da6c2f                7 zmian · 2 commity · 7,9 GB         23d
  ↳ 17 scalonych worktree · 118 GB                                            7d
```

- Wiersz worktree: nazwa folderu, po kropce gałąź (pomijana, gdy kończy się nazwą folderu),
  potem zmiany, commity poza bazą i rozmiar. Znika dzisiejsze „· worktree desk-dropdown”
  (rodzic jest wiersz wyżej); przy zapytaniu etykieta rodzica zostaje jak dziś.
- **Zwinięte** są worktree scalone, czyste, bez otwartego kafelka, bez działającej sesji
  dowolnego agenta i bez aktywności (`lastActiveMs`) w ostatnich 24 h. Próg 24 h chroni
  świeżo założony worktree bez własnych commitów (HEAD równy bazie wygląda jak scalony)
  i sesje agentów uruchomione poza desk. Taki worktree jest zwykłym wierszem z tagiem
  „scalony” i da się go usunąć tylko pojedynczo. Jeden worktree w tej grupie też jest zwijany. Wiek wiersza: najświeższy
  z grupy. Enter na wierszu zwija/rozwija grupę (rozwinięte wiersze mają tag „scalony”);
  rozwinięcie żyje do zamknięcia palety.
- Z zapytaniem nic się nie zwija: pasujące worktree są osobnymi wierszami z tagiem „scalony”.
- Stopka: `⌘⌫` opisane jako „zabij sesję / usuń worktree”.

### Usuwanie

`⌘⌫` (Ctrl+⌫ poza macOS):

- na wierszu z działającą sesją: zabija sesję, jak dziś (nic więcej);
- na wierszu worktree bez sesji: usuwa ten worktree;
- na wierszu „N scalonych worktree”: usuwa wszystkie z grupy;
- na repo głównym i innych wierszach bez sesji: nic, jak dziś.

Zawsze potwierdzenie (`confirmBox`), z rozmiarem, gdy znany:

- scalony: „Usunąć worktree `fan-steps` (6,5 GB)? Gałąź `feat/fan-steps` jest w całości
  w main i też zostanie usunięta.”
- niescalony: „Usunąć worktree `x`? Gałąź `feat/x` ma 3 commity poza main; gałąź zostaje,
  znika tylko folder.”
- grupa: „Usunąć 17 scalonych worktree desk-dropdown (118 GB)?” z listą nazw.
- w każdym potwierdzeniu wiersz „Znikną też pliki ignorowane: `target/`, `node_modules/`,
  `.env`” (`git worktree remove` usuwa je bez pytania); w grupie suma nazw bez powtórzeń.

Rust: `worktree_remove(path, expect_merged: bool) -> Result<(), String>`:

1. Ścieżka musi być worktree wykrytym przez desk (linked, nie repo główne); inaczej błąd
   bez uruchamiania gita.
2. Stan liczony na nowo tuż przed usunięciem (nie z pamięci). Gdy `expect_merged` jest
   prawdą, a worktree nie jest już scalony: błąd „stan się zmienił”, nic nie jest usuwane
   (w grupie: pominięty i wymieniony w podsumowaniu), lista odświeża się.
3. `git worktree remove <path>` z repo głównego, bez `--force`: git sam odmawia przy
   zmienionych albo nieśledzonych plikach; komunikat gita idzie do toastu.
4. Gałąź znika razem z worktree tylko wtedy, gdy użytkownik był o tym uprzedzony
   (`expect_merged`), HEAD jest przodkiem bazy (same „te same zmiany” z `git cherry` nie
   wystarczą), gałąź nie jest `main`/`master`/`develop`, nie używa jej inny worktree
   i nadal wskazuje sprawdzony commit (`git update-ref -d <ref> <sha>`). W każdym innym
   przypadku gałęzi nie ruszamy.
5. Bez `git worktree prune`: usunąłby dane worktree, których folder jest chwilowo
   niedostępny (odmontowany dysk). `git worktree remove` sam czyści wpis usuwanego.

Poprawki po recenzji kodu: `git cherry` pomija commity merge, więc gałąź z własnym commitem
merge poza bazą nigdy nie jest „scalona”; worktree z odłączonym HEAD, którego commity nie
są na żadnej gałęzi ani w bazie, jest nieusuwalny z desk.

Frontend odmawia przed wywołaniem, gdy w worktree jest otwarty kafelek albo działa sesja.
Po usunięciu: wpisy tej ścieżki znikają z autostartu i kolorów w układzie, lista odświeża
się, toast z wynikiem. W grupie usuwanie idzie po kolei; błąd jednego nie przerywa reszty,
toast podsumowuje („usunięto 16, 1 pominięty: …”).

Uprawnienia jak przy innych poleceniach: `build.rs` COMMANDS, `capabilities/default.json`,
plik autogenerated. Teksty w obu językach (`src/locales`).

## Decyzje autora projektu (do sprawdzenia)

1. Usunięcie scalonego worktree usuwa też jego lokalną gałąź.
2. `⌘⌫` ma dwa znaczenia: sesja działa → zabij; nie działa → usuń worktree.
3. „Scalony” liczony lokalnie z refów, bez `gh` i bez `git fetch`.
4. Worktree z niezacommitowanymi zmianami jest nieusuwalny z desk.
5. Niescalony, czysty worktree można usunąć pojedynczo; gałąź zostaje.
6. Worktree aktywny w ostatnich 24 h nie jest zwijany ani usuwany grupowo.
7. „Sesja działa” znaczy: kafelek albo sesja desk; procesów spoza desk nie szukamy.
8. Pliki ignorowane (`.env`, lokalne bazy) znikają razem z worktree; potwierdzenie je
   wymienia, ale ich nie blokuje.

## Zostaje dla budującego

Kształt pamięci stanu i sposób dostarczenia rozmiaru (polecenie czy kanał), limit czasu
liczenia rozmiaru, liczba wątków, formatowanie GB/MB, klasy CSS wierszy, podział na moduły.

## Testy

- Rust, na repo tworzonych w katalogu tymczasowym: scalony przez merge, przez rebase
  (`cherry`), niescalony, detached, baza tylko na drugim remote; usuwanie odmawia przy
  brudnym worktree, przy repo głównym i przy ścieżce spoza listy; gałąź usuwana tylko dla
  scalonego; `main`/`develop` nigdy; `expect_merged` przy niescalonym nic nie usuwa.
- TS: grupowanie i zwijanie w `projects.test.ts` (scalone zwinięte, otwarte, brudne i aktywne
  w ostatnich 24 h nie,
  zapytanie rozwija), tekst wiersza, teksty potwierdzeń, `⌘⌫` z sesją zabija i nie usuwa,
  anulowanie nic nie wywołuje, podsumowanie przy częściowym błędzie.
- Na żywo usuwanie tylko na worktree wskazanym przez użytkownika.
