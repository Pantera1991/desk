# Usuwanie worktree z niezapisanymi zmianami

Data: 2026-12-09. Zmienia decyzję 4 z `2026-12-08-worktree-cleanup-design.md` („worktree z niezacommitowanymi
zmianami jest nieusuwalny z desk”) i anty-cel „`--force` w jakiejkolwiek postaci”, na prośbę użytkownika.

## Po co

`⌘⌫` na worktree ze zmianami pyta zwykłym „Usunąć worktree…?”, bez słowa o zmianach. Po „Usuń” git odmawia
(`fatal: '…' contains modified or untracked files, use --force to delete it`), a desk pokazuje ten komunikat
w toaście i nic więcej nie da się zrobić. Użytkownik: „niech aplikacja pozwoli coś z tym zrobić”.

## Cele, nie-cele, anty-cele

- **Cele:** okno potwierdzenia wie o zmianach i je wymienia; do wyboru odłożenie zmian do `git stash` i usunięcie
  albo usunięcie razem ze zmianami; gdy git odmówi, bo zmiany pojawiły się po pytaniu, zamiast surowego błędu jest
  zrozumiały toast z drogą do tego samego okna.
- **Nie-cele:** przywracanie zmian ze stasha z poziomu desk, commit „WIP” na gałęzi, usuwanie zablokowanych
  (`locked`) worktree, zmiany w usuwaniu grupowym scalonych (grupa zawiera tylko czyste).
- **Anty-cele:** utrata zmian bez wyraźnego kliknięcia „Usuń razem ze zmianami”; okno, które samo wyskakuje w tle
  i łapie Enter wpisywany gdzie indziej; utrata zmian przez Enter.

## Sposoby (wybrany: C)

- A. Tylko „usuń mimo to” (`--force`). Najprostsze, ale jedyne wyjście kasuje pracę.
- B. Tylko odłożenie do stasha. Bezpieczne, ale śmieci w stashu, gdy zmiany są naprawdę do wyrzucenia.
- **C. Oba przyciski w jednym oknie (wybrany przez użytkownika).** Enter wybiera bezpieczne odłożenie, kasowanie
  tylko kliknięciem.

## Jak to działa

Okno przy `⌘⌫` na pojedynczym worktree. Przed pytaniem stan tego worktree jest czytany na nowo (stan z palety
bywa sprzed minut). Gdy ma zmiany:

```
Usunąć worktree ai-proposal-collapse (1.2 GB)? Gałąź … zostaje, znika tylko folder. Ma niezapisane zmiany: 3.
  M src/proposal.tsx
  ?? notes.md
  ?? tmp/
[Anuluj esc]  [Usuń razem ze zmianami]  [Odłóż zmiany i usuń ↵]
```

- Lista: pierwsze 10 wierszy `git status --porcelain` bez ignorowanych, potem „… i jeszcze N”.
- **Odłóż zmiany i usuń** (Enter): `git stash push --include-untracked -m "desk: worktree <nazwa> (<gałąź>)"`
  w worktree, potem zwykłe `git worktree remove`. `refs/stash` jest wspólny dla repo, więc zmiany zostają
  w `git stash list` projektu głównego. Toast po usunięciu mówi, gdzie są.
- **Usuń razem ze zmianami** (tylko kliknięcie, czerwony): `git worktree remove --force`.
- Czysty worktree: okno jak dziś, jeden przycisk „Usuń”.
- Pliki ignorowane znikają jak dziś (ostrzeżenie w oknie bez zmian).
- Gałąź: zasady usuwania bez zmian. Stash trzyma commit HEAD, więc usunięcie scalonej gałęzi nic nie gubi.

Gdy git mimo to odmówi (zmiana pojawiła się po pytaniu, także w usuwaniu grupowym): Rust czyta stan jeszcze raz
i zwraca go razem z komunikatem. Toast: „Worktree X ma niezapisane zmiany: N” z przyciskiem „Pokaż zmiany”, który
otwiera to samo okno. Okno nie wyskakuje samo, bo usuwanie idzie w tle.

## Interfejs

Rust `worktrees.rs`:
- `WorktreeState.changes: Vec<String>`: pierwsze 10 zmienionych ścieżek jak w `git status --porcelain`
  („M src/a.ts”, „?? notes.md”); ich liczba jak dotąd w `dirty`.
- `enum Changes { Refuse, Stash, Discard }` (serde: `"refuse" | "stash" | "discard"`).
- `WorktreeState.changes_id`: skrót wszystkich zmienionych wierszy.
- `remove(work_tree, expect_merged, changes, shown) -> Result<bool, RemoveFailure>`: `true`, gdy zmiany odłożono;
  `shown` to `changes_id` stanu z okna.
- `RemoveFailure { message, changed: Option<WorktreeState>, stashed }`: `changed` ustawione, gdy odmowa jest
  z powodu zmian; `stashed`, gdy zmiany trafiły do stasha, a usunięcie i tak padło.

Frontend: `api.worktreeRemove(path, expectMerged, changes, shown)`, w `worktrees.ts` `confirmRemoval` wspólne dla
palety i toastu, kolejka przekazuje wybór i odróżnia odmowę ze zmianami.

## Poprawki po przeglądzie kodu

- Zablokowany worktree (`git worktree lock`) jest odrzucany od razu, zanim stash zabierze zmiany z folderu.
- Stash i usuwanie ze zmianami odmawiają, gdy worktree ma submoduły (ich klony leżą w jego folderze gita)
  albo osobne repozytoria wśród nieśledzonych folderów (np. `.claude/worktrees/agent/`): stash ich nie zapisze,
  a `--force` skasowałby ich commity. Komunikat je wymienia i odsyła do terminala.
- „Usuń razem ze zmianami” kasuje tylko te zmiany, które okno pokazało: `WorktreeState.changesId` (skrót wszystkich
  wierszy `git status`) wraca jako `shown`; gdy zmiany są już inne, odmowa i toast „Pokaż zmiany”. `--force` tylko
  przy zmianach. Gdy stanu przed pytaniem nie da się odczytać, okno nie korzysta ze starego.
- Stan liczy nieśledzone pliki także przy `status.showUntrackedFiles=no` (`--untracked-files=normal`).
- Gdy usunięcie padnie po udanym stashu, toast mówi, że zmiany są już w git stash (`RemoveFailure.stashed`).
- Okno nie pojawia się, gdy paleta zamknęła się w czasie sprawdzania stanu (nie złapie cudzego Entera).

Odłożone (drobne): `git stash push` kończy się kodem 0 także bez zapisu („No local changes to save”), więc przy
wyścigu toast może błędnie mówić o stashu; duże nieśledzone foldery (np. `.venv/`) trafiają do stasha w całości
i zostają w obiektach repo głównego.

## Odłączony HEAD z commitami spoza gałęzi

Do tej pory desk odmawiał usunięcia worktree z odłączonym HEAD, którego commity nie leżą na żadnej gałęzi
(„utwórz gałąź albo usuń go w terminalu”), zanim w ogóle doszło do wyboru, co zrobić ze zmianami. Teraz tuż przed
`git worktree remove` (po wszystkich innych sprawdzeniach i po stashu) zakłada gałąź `desk/<folder>` na tym commicie;
gdy nazwa jest zajęta, `desk/<folder>-<sha7>`. Okno uprzedza o tym, a toast mówi, na której gałęzi są commity.
Odmowa z innego powodu nie zostawia takiej gałęzi.
