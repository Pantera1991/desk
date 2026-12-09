# Usuwanie worktree z niezapisanymi zmianami: plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `⌘⌫` na worktree ze zmianami pozwala odłożyć je do `git stash` i usunąć worktree albo usunąć go razem ze zmianami.

**Architecture:** Rust dostaje tryb usuwania (`refuse | stash | discard`) i zwraca odmowę ze świeżym stanem, gdy powodem są zmiany. Frontend ma jedną funkcję pytania (`askToRemove` w `worktrees.ts`), używaną przez paletę i przez przycisk w toaście.

**Tech Stack:** Tauri 2 (Rust), TypeScript, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-worktree-remove-with-changes-design.md`

## Global Constraints

- Enter nigdy nie kasuje zmian: Enter = „Odłóż zmiany i usuń”, kasowanie tylko kliknięciem (`altLabel` w `choiceBox`).
- Okno nie wyskakuje samo z kolejki w tle; po odmowie jest toast z przyciskiem „Pokaż zmiany”.
- Teksty w `src/locales/pl.ts` i `en.ts`; komunikaty Rust przez `tr!`.
- Bez `cargo fmt`; styl Rust ręcznie jak w pliku.
- Uprawnienia bez zmian (to samo polecenie `worktree_remove`, nowy argument).

## Review Focus

1. Zmiana pojawia się między pytaniem a `git worktree remove`: odmowa ze stanem, nie surowy błąd gita, nic nie znika.
2. Stash w worktree jest widoczny w `git stash list` repo głównego po usunięciu worktree, z plikami nieśledzonymi.
3. Usunięcie scalonego worktree z odłożeniem zmian: gałąź znika, stash zostaje z tymi zmianami.
4. Ponad 10 zmian: lista ucięta, „… i jeszcze N” liczone z `dirty`.
5. Odmowa w usuwaniu grupowym: reszta grupy idzie dalej, podsumowanie wymienia pominięty.

---

### Task 1: Rust: lista zmian, tryb usuwania, odmowa ze stanem

**Files:**
- Modify: `src-tauri/src/worktrees.rs` (`WorktreeState`, `state`, `remove`, testy)
- Modify: `src-tauri/src/lib.rs` (`worktree_remove`)

**Interfaces:**
- Produces: `WorktreeState.changes: Vec<String>` (≤ `CHANGES_KEPT = 10`, wiersze porcelain bez spacji z przodu); `pub enum Changes { Refuse, Stash, Discard }` (`Deserialize`, lowercase); `pub struct RemoveFailure { message: String, changed: Option<WorktreeState> }` (`Serialize`, camelCase, `From<String>`); `pub fn remove(work_tree: &Path, expect_merged: bool, changes: Changes) -> Result<bool, RemoveFailure>`; polecenie `worktree_remove(path, expect_merged, changes) -> Result<bool, RemoveFailure>`.

- [ ] **Step 1: Testy (najpierw czerwone)** w `worktrees.rs`:
  - `state_lists_the_changes`: 12 nowych plików + zmieniony `a.txt` → `dirty == 13`, `changes.len() == 10`, zawiera `"M a.txt"`.
  - `refuses_dirty_worktree` (istniejący) z `Changes::Refuse`: `Err(f)` z `f.changed.unwrap().dirty == 1`, plik zostaje.
  - `stash_keeps_the_changes_in_the_main_repo`: scalony worktree, zmieniony `a.txt` + nowy `new.txt`, `remove(&wt, true, Stash) == Ok(true)`; folderu nie ma, gałęzi nie ma; `git -C main stash list` zawiera `desk: worktree wt (feat/x)`; `git show stash@{0}:a.txt == "changed\n"`, `git show stash@{0}^3:new.txt == "x"`.
  - `discard_removes_the_changes`: `remove(&wt, false, Discard) == Ok(false)`, folderu nie ma, `stash list` pusty.
  - `stash_of_a_clean_worktree_makes_none`: `remove(&wt, true, Stash) == Ok(false)`, `stash list` pusty.
  - Pozostałe testy `remove` dostają `Changes::Refuse` i `Ok(false)`.
- [ ] **Step 2:** `cargo test --lib worktrees` → FAIL (kompilacja/asercje).
- [ ] **Step 3:** Implementacja wg spec; w `remove`: przy `dirty > 0` i `Refuse` odmowa ze stanem; `Stash` → `stash push --include-untracked -m …` (limit `REMOVE_LIMIT`), błąd stasha = odmowa bez usuwania; `Discard` → `--force`. Gdy `git worktree remove` odmówi przy `Refuse`/`Stash`, stan czytany na nowo; `dirty > 0` → odmowa ze stanem.
- [ ] **Step 4:** `cargo test --lib worktrees` → PASS; `cargo clippy` bez nowych ostrzeżeń.

### Task 2: Frontend: okno z dwoma przyciskami, toast po odmowie

**Files:**
- Modify: `src/api.ts`, `src/worktrees.ts`, `src/worktrees.test.ts`, `src/palette.ts`, `src/app.ts`, `src/locales/pl.ts`, `src/locales/en.ts`, testy fikstur z `WorktreeState` (pole `changes`)

**Interfaces:**
- Consumes: polecenie z Task 1.
- Produces: `type RemoveChanges = "refuse" | "stash" | "discard"`; `interface RemoveFailure { message: string; changed: WorktreeState | null }`; `api.worktreeRemove(path, expectMerged, changes): Promise<boolean>`; `RemoveItem.changes?: RemoveChanges`; `RemoveQuestion.okLabel`, `RemoveQuestion.altLabel?`; `WorktreeStore.recheck(paths): Promise<void>`; `askToRemove(ctx: AskContext, list: {path; name}[], parentName, group): Promise<void>`; `RemovalIo.remove(path, expectMerged, changes): Promise<boolean>`; `RemovalIo.toast(message, error, retry?: RemoveItem)`.

- [ ] **Step 1: Testy (najpierw czerwone)** w `worktrees.test.ts`:
  - `removeQuestion` z `dirty: 3, changes: [...]` → `okLabel` „Odłóż zmiany i usuń”, `altLabel` „Usuń razem ze zmianami”, `details` = zmiany, wiadomość z „niezapisane zmiany: 3”; `dirty: 13` z 10 zmianami → ostatni wiersz „… i jeszcze 3”; czysty → bez `altLabel`, `okLabel` „Usuń”.
  - `askToRemove`: odpowiedź `ok` przy zmianach → kolejka dostaje `changes: "stash"`; `alt` → `"discard"`; czysty `ok` → `"refuse"`; `null` → nic; pojedynczy czyta stan na nowo przed pytaniem (pytanie widzi zmiany, których nie było w pamięci).
  - `RemovalQueue`: odmowa `{message, changed}` jednego → toast z `retry` = ten element; `remove` zwraca `true` → toast „zmiany odłożone”; zwykły błąd → bez `retry`; w grupie odmowa jednego nie zatrzymuje reszty.
- [ ] **Step 2:** `vitest run src/worktrees.test.ts` → FAIL.
- [ ] **Step 3:** Implementacja; paleta woła `askToRemove`, `app.ts` przekazuje `changes` i zamienia `retry` w akcję toastu „Pokaż zmiany”, która woła `askToRemove([retry], "", false)`.
- [ ] **Step 4:** cały vitest, `tsc --noEmit`, eslint → zielone.
