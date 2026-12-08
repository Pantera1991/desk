# Worktree State and Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The ⌘P palette shows what each git worktree holds (branch, changes, merged or not, size), folds merged ones into one row, and removes worktrees with ⌘⌫ without ever losing work.

**Architecture:** A new Rust module `worktrees.rs` reads state with the `git` binary (read-only) and removes a worktree with `git worktree remove` (never `--force`). Three Tauri commands expose it. On the page, `worktrees.ts` keeps the states for the app's lifetime and owns the texts and the removal flow; `projects.ts` folds rows; `palette.ts` renders and handles keys.

**Tech Stack:** Tauri 2 (Rust), vanilla TS + vitest, system `git`.

**Spec:** `docs/superpowers/specs/2026-12-08-worktree-cleanup-design.md` (Polish, binding)

## Global Constraints

- Never `--force`, in any git call. A worktree with changed or untracked files cannot be removed from desk.
- Branches named `main`, `master`, `develop` are never deleted. Remote branches are never touched. No `git fetch`, no `gh`.
- Every removal goes through a confirmation dialog first.
- Base refs: every existing `refs/heads/{main,master,develop}` and `refs/remotes/<remote>/{main,master,develop}`, minus the worktree's own local branch ref.
- Merged = for some base, `git merge-base --is-ancestor HEAD <base>` succeeds, or `git cherry <base> HEAD` succeeds with no line starting with `+`.
- Folded = merged, `dirty == 0`, no open tile and no running session of any agent in that path, and `lastActiveMs` older than 24 h (`FOLD_QUIET_MS = 86_400_000`).
- A worktree is a path whose git dir is `<main>/.git/worktrees/<x>` (what `Project.worktreeOf` reports today). The main repo and anything else is refused before any git process starts.
- git calls: binary from `crate::agents::which("git")`, through `crate::proc::run_status`, with `--no-optional-locks -c core.fsmonitor=false`, every argument passed separately (no shell). Timeout 3 s for reads, 30 s for `worktree remove`.
- All user-facing text in both `src/locales/pl.ts` and `src/locales/en.ts`; Rust errors through `tr!(pl, en)`.
- Rust is not rustfmt-formatted: match the surrounding style by hand, do not run `cargo fmt`.
- `pnpm` may be off PATH: use `~/.nvm/versions/node/v24.15.0/bin/pnpm` or `./node_modules/.bin/vitest`. A new worktree needs `pnpm install` once.
- `grep::tests::case_word_and_regex_options` fails on this Mac on a clean tree; it is not caused by this work.
- Commits: English subject, Polish body, no tool or assistant attribution.

## Review Focus

1. A worktree whose folder was deleted by hand (git still lists it): `state` gives `None`, `remove` gives an error, nothing panics. Test in Task 1 and Task 2.
2. A repository with no `main`/`master`/`develop` ref anywhere (default branch `trunk`): `merged == false`, `base == None`, so it is never folded or group-removed. Test in Task 1.
3. A merged worktree checked out on `develop` itself: the folder goes, the branch stays. Test in Task 2.
4. A worktree path with a space and a non-ASCII letter (`wt zażółć`): state and removal work. Test in Task 2.
5. States arrive after the user moved the selection: the selection stays on the same project path, not on the same index. Test in Task 6.

---

### Task 1: Worktree state in Rust

**Files:**
- Create: `src-tauri/src/worktrees.rs`
- Modify: `src-tauri/src/git.rs` (add `main_repo_of`), `src-tauri/src/discovery.rs:154-169` (use it), `src-tauri/src/lib.rs` (`pub mod worktrees;`)

**Interfaces:**
- Produces:
  - `git::main_repo_of(work_tree: &Path) -> Option<PathBuf>`: canonical main repo path when `work_tree` is a linked worktree, else `None` (the logic now inline in `discovery::add_project`).
  - `worktrees::WorktreeState` (serde camelCase): `path: String`, `branch: Option<String>` (as `git::branch`), `detached: bool`, `dirty: usize`, `merged: bool`, `ahead: usize`, `base: Option<String>` (short name, e.g. `upstream/main`), `ignored: Vec<String>`.
  - `worktrees::state(work_tree: &Path) -> Option<WorktreeState>`; `None` when not a linked worktree, git missing, an error or a timeout.
  - `worktrees::states(paths: &[PathBuf]) -> Vec<Option<WorktreeState>>`: same order as `paths`, computed on up to 8 threads.
  - `worktrees::PROTECTED: [&str; 3] = ["main", "master", "develop"]`.

Rules the tests do not fully pin:
- One `git status --porcelain --ignored` call gives both numbers: lines starting with `!! ` are ignored entries, every other non-empty line counts as dirty.
- `ignored`: first path segment of each ignored entry, with a trailing `/` when the entry is a directory; unique, sorted.
- `ahead` and `base`: the base with the smallest `git rev-list --count <base>..HEAD`; ties go to the first in ref order. `ahead` is that count.
- `detached`: `HEAD` file does not start with `ref:`.

- [ ] **Step 1: Write the failing tests** in `worktrees.rs` (`#[cfg(test)] mod tests`). Helper `repo() -> (TempDir, PathBuf)`: `git init -q -b main`, one commit; every test git call uses `-c user.name=t -c user.email=t@t -c commit.gpgsign=false`. Helper `add_wt(main, name, branch) -> PathBuf` runs `git worktree add -q -b <branch> <tmp>/<name>`.

```rust
#[test] fn merged_by_merge_commit()      // branch with 1 commit, `git merge --no-ff` into main
    // state.merged == true, ahead == 0, base == Some("main"), dirty == 0, detached == false
#[test] fn merged_by_rebase_is_seen_through_cherry() // same change cherry-picked onto main
    // merged == true
#[test] fn unmerged_counts_commits()     // 2 commits only on the branch
    // merged == false, ahead == 2, branch == Some("feat/x")
#[test] fn detached_head()               // `git worktree add --detach`
    // detached == true, branch is the 7-char hash
#[test] fn base_on_second_remote_only()  // bare remotes `origin` (old main) and `upstream` (main with the merge), local main stale
    // merged == true, base == Some("upstream/main")
#[test] fn dirty_and_ignored_are_separate() // .gitignore: target/ and .env; files target/a, .env, new.txt, edit of a tracked file
    // dirty == 2, ignored == vec![".env", "target/"]
#[test] fn no_base_ref_means_unmerged()  // `git init -b trunk`
    // merged == false, base == None, ahead == 0
#[test] fn main_repo_and_plain_folder_have_no_state() // state(main) == None, state(tempdir) == None
#[test] fn missing_folder_has_no_state() // remove_dir_all(wt) then state(wt) == None
#[test] fn states_keep_order()           // states(&[wt_b, main, wt_a]) -> [Some(b), None, Some(a)]
```

In `git.rs` tests: `main_repo_of` returns the main path for the linked worktree built in `reads_repo_and_worktree`, `None` for the main repo.

- [ ] **Step 2: Run** `cd src-tauri && cargo test worktrees:: git::` — expected: compile errors for the missing items.
- [ ] **Step 3: Implement** `main_repo_of` in `git.rs`, replace the inline block in `discovery::add_project` with it, then `worktrees.rs` as specified.
- [ ] **Step 4: Run** `cd src-tauri && cargo test worktrees:: git:: discovery::` — expected: all pass.
- [ ] **Step 5: Commit** `feat(worktrees): read branch, changes and merged state of a worktree`.

### Task 2: Removal and folder size in Rust

**Files:**
- Modify: `src-tauri/src/worktrees.rs`

**Interfaces:**
- Consumes: `state`, `PROTECTED`, `git::main_repo_of` (Task 1).
- Produces:
  - `worktrees::remove(work_tree: &Path, expect_merged: bool) -> Result<(), String>`
  - `worktrees::dir_size(path: &Path, limit: Duration) -> Option<u64>`: sum of file lengths, symlinks not followed, `None` past `limit` or when `path` is not a directory.

`remove`, in this order:
1. `main_repo_of(work_tree)`; `None` → `Err(tr!("to nie jest worktree", "not a worktree"))`, no git process.
2. Fresh `state(work_tree)`; `None` → `Err(tr!("nie udało się odczytać stanu worktree", "could not read the worktree's state"))`. `expect_merged && !merged` → `Err(tr!("stan się zmienił: worktree nie jest już scalony", "the state changed: the worktree is no longer merged"))`, nothing removed.
3. `git -C <main> worktree remove <path>`; a failure returns git's stderr.
4. When the state was merged, not detached and the branch is not in `PROTECTED`: `git -C <main> branch -D -- <branch>`. Its failure is ignored (git itself refuses a branch checked out elsewhere).
5. `git -C <main> worktree prune`; failure ignored.

- [ ] **Step 1: Write the failing tests**

```rust
#[test] fn removes_merged_worktree_and_its_branch()  // remove(wt, true) is Ok; !wt.exists(); `git branch --list feat/x` is empty
#[test] fn unmerged_keeps_the_branch()               // remove(wt, false) is Ok; folder gone; branch still listed
#[test] fn expect_merged_refuses_unmerged()          // remove(wt, true) is Err; wt.exists(); branch listed
#[test] fn refuses_dirty_worktree()                  // untracked file: Err; wt.exists(). Same with an edited tracked file
#[test] fn ignored_files_do_not_block()              // only an ignored .env: Ok; folder gone
#[test] fn refuses_main_repo_and_plain_folder()      // Err for both, both folders still exist
#[test] fn keeps_protected_branch()                  // worktree on `develop`, merged into main: Ok; `develop` still listed
#[test] fn path_with_space_and_unicode()             // worktree folder "wt zażółć": state is Some, remove is Ok
#[test] fn missing_folder_is_an_error_not_a_panic()  // remove_dir_all(wt) then remove(wt, false) is Err
#[test] fn prunes_stale_entries()                    // second worktree deleted by hand; after remove(first), `git worktree list` has 1 line
#[test] fn dir_size_sums_files()                     // files of 3 and 5 bytes in nested folders -> Some(8)
#[cfg(unix)] #[test] fn dir_size_skips_symlinks()    // a symlink to the parent folder: returns, and counts only the real files
#[test] fn dir_size_of_a_file_is_none()
```

- [ ] **Step 2: Run** `cd src-tauri && cargo test worktrees::` — expected: the new tests fail to compile.
- [ ] **Step 3: Implement** `remove` and `dir_size`.
- [ ] **Step 4: Run** `cd src-tauri && cargo test worktrees::` — expected: all pass.
- [ ] **Step 5: Commit** `feat(worktrees): remove a worktree without force and measure its folder`.

### Task 3: Commands and API

**Files:**
- Modify: `src-tauri/src/lib.rs` (commands next to `git_switch`, `generate_handler!`), `src-tauri/build.rs` (`COMMANDS`), `src-tauri/capabilities/default.json`, `src/api.ts`
- Create (generated by the build, committed): `src-tauri/permissions/autogenerated/worktree_states.toml`, `worktree_size.toml`, `worktree_remove.toml`

**Interfaces:**
- Produces (Rust, all `#[tauri::command(async)]`):
  - `worktree_states(paths: Vec<String>) -> Vec<Option<worktrees::WorktreeState>>`
  - `worktree_size(path: String) -> Option<u64>`: `None` unless `git::main_repo_of(path)` is `Some`; limit 20 s.
  - `worktree_remove(path: String, expect_merged: bool) -> Result<(), String>`
- Produces (`src/api.ts`):
  - `interface WorktreeState { path: string; branch: string | null; detached: boolean; dirty: number; merged: boolean; ahead: number; base: string | null; ignored: string[] }`
  - `api.worktreeStates(paths: string[]): Promise<(WorktreeState | null)[]>`
  - `api.worktreeSize(path: string): Promise<number | null>`
  - `api.worktreeRemove(path: string, expectMerged: boolean): Promise<void>`
- The files window capability (`capabilities/files.json`) does not get these commands.

- [ ] **Step 1:** Add the three commands, register them in `generate_handler!`, `COMMANDS` and `default.json`; add the `api.ts` wrappers and type.
- [ ] **Step 2: Run** `cd src-tauri && cargo test` — expected: pass (the existing tests in `lib.rs` compare `generate_handler!` with `COMMANDS` and the capability; the known `grep` failure aside). Then `pnpm typecheck` — expected: no errors.
- [ ] **Step 3: Commit** `feat(worktrees): expose worktree state, size and removal to the page`, including the generated permission files.

### Task 4: Store, texts and removal flow on the page

**Files:**
- Create: `src/worktrees.ts`, `src/worktrees.test.ts`
- Modify: `src/locales/pl.ts`, `src/locales/en.ts`

**Interfaces:**
- Consumes: `WorktreeState` (Task 3), `formatSize` from `src/upload-view.ts`, `t` from `src/i18n.ts`.
- Produces:

```ts
export const SIZE_FRESH_MS = 600_000; // a size younger than this is not measured again

export class WorktreeStore {
  constructor(io: { states(paths: string[]): Promise<(WorktreeState | null)[]>; size(path: string): Promise<number | null> });
  state(path: string): WorktreeState | undefined;
  size(path: string): number | undefined;
  /** States first (one call), then sizes, 4 at a time. `changed` runs once after the states and once after each size.
   *  Entries for paths not in `paths` are dropped. A failed call leaves the old values. */
  refresh(paths: string[], changed: () => void): Promise<void>;
  forget(path: string): void;
}

/** "notifications · chore/release-0.2.0"; just the name when the branch ends with it or there is no state. */
export function worktreeLabel(name: string, state?: WorktreeState): string;
/** Parts joined with " · ": changes when dirty > 0, commits when !merged && ahead > 0, size when known. "" when none. */
export function worktreeMeta(state?: WorktreeState, sizeBytes?: number): string;

export interface RemoveItem { path: string; name: string; state?: WorktreeState; sizeBytes?: number }
/** Text of the confirmation: `details` lists names for a group, `warning` names ignored files. */
export function removeQuestion(items: RemoveItem[], parentName: string): { message: string; details?: string[]; warning?: string };
/** Asks, removes one after another, shows one toast. Returns the removed paths ([] when cancelled). */
export function removeWorktrees(
  items: RemoveItem[],
  parentName: string,
  io: { ask(q: ReturnType<typeof removeQuestion>): Promise<boolean>; remove(path: string, expectMerged: boolean): Promise<void>; toast(message: string, error: boolean): void },
): Promise<string[]>;
```

- `expectMerged` passed to `io.remove` is `item.state?.merged === true`.
- A group is `items.length > 1` or a call made from the fold row; `removeWorktrees` takes a fifth optional argument `group = items.length > 1` for that.

Locale keys (pl / en); `{size}` is `" (6,5 GB)"` or `""`:

| key | pl | en |
|---|---|---|
| `palette.kill` (changed) | zabij sesję / usuń worktree | kill session / remove worktree |
| `palette.tagMerged` | scalony | merged |
| `palette.wtChanges` | zmiany: {n} | changes: {n} |
| `palette.wtCommits` | commity: {n} | commits: {n} |
| `palette.wtFold` | scalone worktree: {n} | merged worktrees: {n} |
| `palette.wtRemoveOk` | Usuń | Remove |
| `palette.wtRemoveMerged` | Usunąć worktree {name}{size}? Gałąź {branch} jest w całości w {base} i też zostanie usunięta. | Remove the worktree {name}{size}? The branch {branch} is fully in {base} and will be deleted too. |
| `palette.wtRemoveMergedNoBranch` | Usunąć worktree {name}{size}? Jego commity są w całości w {base}. | Remove the worktree {name}{size}? Its commits are fully in {base}. |
| `palette.wtRemoveUnmerged` | Usunąć worktree {name}{size}? Gałąź {branch} ma commity poza {base}: {n}. Gałąź zostaje, znika tylko folder. | Remove the worktree {name}{size}? The branch {branch} has commits outside {base}: {n}. The branch stays, only the folder goes. |
| `palette.wtRemoveUnknown` | Usunąć worktree {name}{size}? Nie udało się sprawdzić, czy jest scalony. Gałąź zostaje, znika tylko folder. | Remove the worktree {name}{size}? Could not check whether it is merged. The branch stays, only the folder goes. |
| `palette.wtRemoveGroup` | Usunąć scalone worktree projektu {parent}: {n}{size}? | Remove the merged worktrees of {parent}: {n}{size}? |
| `palette.wtIgnored` | Znikną też pliki ignorowane: {list} | Ignored files will go too: {list} |
| `palette.wtRemoved` | Usunięto worktree {name} | Removed the worktree {name} |
| `palette.wtRemovedMany` | Usunięto worktree: {n} | Removed worktrees: {n} |
| `palette.wtRemovedSome` | Usunięto: {n}, pominięte: {skipped} | Removed: {n}, skipped: {skipped} |
| `palette.wtBusy` | Najpierw zamknij sesje w tym worktree | Close the sessions in this worktree first |

`wtRemoveMergedNoBranch` is for a merged worktree that is detached or on a `main`/`master`/`develop` branch. `wtRemoveUnknown` is for no state or `base === null`. `{skipped}` is `name: reason` joined with `; `. A single failed removal toasts the reason itself as an error.

- [ ] **Step 1: Write the failing tests** in `src/worktrees.test.ts` (Polish locale, as other tests set it):

```ts
it("label hides a branch that ends with the folder name")   // ("fan-steps", {branch:"feat/fan-steps"}) -> "fan-steps"
it("label shows a different branch")                         // ("notifications", {branch:"chore/release-0.2.0"}) -> "notifications · chore/release-0.2.0"
it("meta lists changes, commits and size")                   // ({dirty:7, merged:false, ahead:2}, 7.9e9) contains "zmiany: 7", "commity: 2" and formatSize(7.9e9), in that order
it("meta of a clean merged worktree is its size only")       // ({dirty:0, merged:true, ahead:0}, 1024) === formatSize(1024); without size ""
it("question for a merged worktree names the branch and the base") // contains "feat/fan-steps", "upstream/main", "też zostanie usunięta"
it("question for a merged detached worktree does not promise a branch removal") // no "też zostanie usunięta"
it("question for an unmerged worktree says the branch stays")       // contains "commity poza upstream/main: 3", "Gałąź zostaje"
it("question without a state says it could not check")
it("group question lists the names and sums the sizes")      // details === ["a","b"]; message contains formatSize(size_a + size_b) and "2"
it("warning unites ignored files without repeats")           // a: ["target/", ".env"], b: [".env"] -> warning ends with "target/, .env"; no ignored files -> warning undefined
it("cancel removes nothing")                                 // ask -> false: io.remove not called, returns []
it("removes in order with the expected flag")                // remove called ("/a", true) then ("/b", false)
it("one failure does not stop the rest")                     // /a rejects "x": returns ["/b"]; one toast containing "1" and "a: x", error === true
it("store keeps states, drops paths that left, calls changed") // refresh(["/a","/b"]) then refresh(["/a"]): state("/b") undefined
it("store measures at most 4 sizes at once and skips fresh ones") // 6 paths: peak concurrency 4; second refresh within SIZE_FRESH_MS calls io.size 0 times
it("store survives a rejected states call")                  // old state still returned, no throw
```

- [ ] **Step 2: Run** `./node_modules/.bin/vitest run src/worktrees.test.ts` — expected: fails, module not found.
- [ ] **Step 3: Implement** `src/worktrees.ts` and the locale keys.
- [ ] **Step 4: Run** `./node_modules/.bin/vitest run src/worktrees.test.ts src/i18n.test.ts` — expected: pass (`i18n.test.ts` checks both locales have the same keys).
- [ ] **Step 5: Commit** `feat(worktrees): texts, state store and removal flow for worktrees`.

### Task 5: Folding rows

**Files:**
- Modify: `src/projects.ts`, `src/projects.test.ts`

**Interfaces:**
- Consumes: `WorktreeState` (Task 3).
- Produces:

```ts
export const FOLD_QUIET_MS = 86_400_000;

export interface Row {
  project: Project;
  parent?: Project;
  score: number;
  /** Known state of a worktree row. */
  state?: WorktreeState;
  /** A group row: the foldable worktrees of `parent`, newest first; `project` is the newest of them. */
  fold?: Project[];
  /** The group is expanded: its worktrees follow as ordinary rows. */
  expanded?: boolean;
}

export interface FoldOptions {
  state: (path: string) => WorktreeState | undefined;
  /** An open tile or a running session of any agent in this path. */
  busy: (path: string) => boolean;
  /** Parent paths whose group is expanded. */
  expanded: Set<string>;
  now: number;
}

export function foldable(p: Project, o: FoldOptions): boolean;
export function rows(projects: Project[], query: string, fold?: FoldOptions): Row[];
```

- Without `fold`, `rows` behaves exactly as today (the existing tests stay untouched).
- Without a query: under each parent first its non-foldable worktrees (today's order), then one group row when at least one worktree is foldable, then, when expanded, the group's worktrees.
- With a query: no group rows; each worktree row carries `state`.

- [ ] **Step 1: Write the failing tests** in `src/projects.test.ts`:

```ts
it("folds merged, clean, quiet worktrees into one row after the others")
  // parent + wtDirty + wtMerged1 (2d old) + wtMerged2 (3d old): rows are [parent, wtDirty, group]; group.fold has wtMerged1, wtMerged2 in that order; group.project === wtMerged1
it("folds a single merged worktree too")
it("does not fold a busy worktree")                 // busy -> ordinary row with state.merged === true
it("does not fold a worktree active in the last 24 h") // lastActiveMs = now - FOLD_QUIET_MS + 1 -> ordinary row; exactly FOLD_QUIET_MS old -> folded
it("does not fold dirty, unmerged or stateless worktrees")
it("expanded group is followed by its worktrees")   // [parent, group(expanded: true), wtMerged1, wtMerged2]
it("a query never folds")                           // query "merged": no row has fold; matching rows carry state
it("rows without fold options are unchanged")       // equals the result before this change for the same input
```

- [ ] **Step 2: Run** `./node_modules/.bin/vitest run src/projects.test.ts` — expected: the new tests fail.
- [ ] **Step 3: Implement** `foldable` and the third parameter of `rows`.
- [ ] **Step 4: Run** `./node_modules/.bin/vitest run src/projects.test.ts` — expected: pass.
- [ ] **Step 5: Commit** `feat(palette): fold merged worktrees into one row`.

### Task 6: Palette, keys and wiring

**Files:**
- Modify: `src/palette.ts`, `src/app.ts` (the `new Palette({...})` block near line 310), `src/styles.css` (near `.palette .wt`), `README.md` (the „Projekty” row of the feature table)
- Create: `src/palette.test.ts` (DOM tests in the style of `src/docker-panel.test.ts`)

**Interfaces:**
- Consumes: `WorktreeStore`, `worktreeLabel`, `worktreeMeta`, `removeWorktrees`, `RemoveItem` (Task 4); `rows`, `FoldOptions`, `Row` (Task 5); `api.worktree*` (Task 3); `choiceBox`, `toast` from `src/ui.ts`.
- Produces, added to `PaletteContext`:

```ts
/** Lives as long as the app, so a second ⌘P starts from the last known states. */
worktrees: WorktreeStore;
/** An open tile or a running session of any agent in this path. */
isBusy: (path: string) => boolean;
removeWorktree: (path: string, expectMerged: boolean) => Promise<void>;
/** After a removal: drop the path from autostart and colours, save the layout. */
forgetProject: (path: string) => void;
```

Behaviour:
- `show()`: after the projects load, render at once with what the store has, then `worktrees.refresh(paths of projects with worktreeOf, () => this.refresh())`.
- `refresh()` keeps the selection on the same row identity: the project path, or the parent path for a group row. Only when that row is gone does it fall back to the index.
- Worktree row without a query: `↳ ` + `worktreeLabel`, then `worktreeMeta` in the dim span where „· worktree <parent>” is today. With a query: today's „· worktree <parent>” stays, followed by the meta.
- A worktree row whose state is merged and that is not inside a fold gets the tag `palette.tagMerged`; so do the rows of an expanded group.
- Group row: `↳ ` + `palette.wtFold` with the count, then the summed known sizes; age of `row.project`; class `row child fold`.
- Enter or click on a group row toggles its parent path in the expanded set and keeps the palette open; the set is cleared in `close()`.
- ⌘⌫ / Ctrl+⌫, first match wins:
  1. group row → `removeWorktrees(all of row.fold, parent.name, io, true)`;
  2. the project's session of the picked agent is running → `ctx.kill`, as today;
  3. worktree row (`row.parent` set) and `ctx.isBusy(path)` → toast `palette.wtBusy` (warn);
  4. worktree row → `removeWorktrees([that one], parent.name, io)`;
  5. anything else → nothing.
- `io.ask` is `choiceBox(message, t("palette.wtRemoveOk"), { details, warning })` resolved to `=== "ok"`; `io.toast` maps to `toast(message, { kind: error ? "error" : "info" })`.
- After `removeWorktrees` returns paths: `ctx.forgetProject` and `worktrees.forget` for each, reload `ctx.projects()`, refresh. The palette stays open throughout.
- While the confirmation is open the palette ignores its own keys.

`app.ts`: one `WorktreeStore` field built with `api.worktreeStates` / `api.worktreeSize`; `isBusy` checks every key in `this.tiles` and `this.running` for that path (`parseKey` from `src/sessions.ts`; any agent, any instance); `forgetProject` filters `layout.autostart`, deletes `layout.colors[path]` and calls `this.changed()`.

- [ ] **Step 1: Write the failing tests** in `src/palette.test.ts` with a fake `PaletteContext` (store built over fake `io`):

```ts
it("shows branch and meta on a worktree row and no parent label without a query")
it("keeps the parent label with a query")
it("renders one group row for merged worktrees with their count")
it("Enter on the group row expands it and keeps the palette open; Enter again folds it")
it("⌘⌫ on a running session kills it and removes nothing")      // kill called once, removeWorktree not called
it("⌘⌫ on an idle worktree asks, then removes with the merged flag") // confirm accepted -> removeWorktree("/wt", true), forgetProject("/wt"), projects() called again
it("⌘⌫ cancelled removes nothing")
it("⌘⌫ on a busy worktree only warns")                           // open tile of another agent: no dialog, removeWorktree not called
it("⌘⌫ on the group row removes every worktree of the group with expectMerged true")
it("⌘⌫ on a main repo without a session does nothing")
it("selection stays on the same project when states arrive")     // select row 3 (path /x), resolve states so a group forms above: selected row is still /x
it("states arriving after close do not throw")
```

- [ ] **Step 2: Run** `./node_modules/.bin/vitest run src/palette.test.ts` — expected: fails.
- [ ] **Step 3: Implement** the palette changes, the `app.ts` wiring, the styles and the README sentence („Worktree są pod repo głównym: scalone zwinięte w jeden wiersz, `⌘⌫` usuwa niepotrzebne.”).
- [ ] **Step 4: Run** `~/.nvm/versions/node/v24.15.0/bin/pnpm check` — expected: typecheck, lint, vitest, clippy and cargo test pass (the known `grep` test aside).
- [ ] **Step 5: See it work** in an isolated desk (`DESK_SUPPORT_DIR=<tmp> DESK_NATIVE_SESSIONS=1`, extra folder pointing at a throwaway repo with three worktrees: merged, unmerged, dirty). Check: the group row, expand and fold, removing the merged one deletes folder and branch, the dirty one is refused with git's message, the unmerged one keeps its branch. Do not remove any worktree of a real project; that happens only on one the user names.
- [ ] **Step 6: Commit** `feat(palette): show worktree state and remove worktrees with ⌘⌫`.
