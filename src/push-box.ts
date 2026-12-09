// The "Push Commits" dialog: what a push sends (commits and their files) and whether tags go with it.
import type { ChangedFile, PushPreview, PushTags } from "./api";
import { t, tn } from "./i18n";
import { fileRows, fileTree, initiallyClosed } from "./push-tree";
import { escapeHtml } from "./notices"; // not tile.ts's copy: that pulls the terminal into tests

/** "dev → origin : dev" (the "new" badge is drawn separately). */
export function pushTarget(p: PushPreview): string {
  return `${p.branch} → ${p.remote} : ${p.remoteBranch}`;
}

/** Files of the selected left row: the branch row shows all of them. */
export function filesFor(p: PushPreview, sel: "branch" | number): ChangedFile[] {
  return sel === "branch" ? p.files : (p.commits[sel]?.files ?? []);
}

export function chosenTags(checked: boolean, choice: "all" | "follow"): PushTags {
  return checked ? choice : "none";
}

/** Push needs something to send: commits, a branch the remote lacks, or tags. */
export function canSubmit(p: PushPreview, tags: PushTags): boolean {
  return p.commits.length > 0 || p.newBranch || tags !== "none";
}

/** The left column: the branch row (with "new" when the remote lacks it) and the commits, or "nothing to push". */
export function listRows(p: PushPreview): string {
  if (p.commits.length === 0 && !p.newBranch) return `<div class="push-row empty">${escapeHtml(t("gitWin.pushNothing"))}</div>`;
  const badge = p.newBranch ? ` <span class="push-new">${escapeHtml(t("gitWin.pushNew"))}</span>` : "";
  const more = p.total > p.commits.length ? `<div class="push-row more">${escapeHtml(tn("gitWin.pushMore", p.total - p.commits.length))}</div>` : "";
  return (
    `<div class="push-row sel" data-sel="branch">${escapeHtml(pushTarget(p))}${badge}</div>` +
    p.commits.map((c, i) => `<div class="push-row" data-sel="${i}">${escapeHtml(c.subject)}</div>`).join("") +
    more
  );
}

/** Resolves the tags to push with, or null on Cancel / Esc / a click outside. */
export function pushBox(project: string, p: PushPreview): Promise<PushTags | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "overlay";
    const list = listRows(p);
    overlay.innerHTML = `
      <div class="dialog push">
        <div class="push-title">${escapeHtml(t("gitWin.pushTitle", { project }))}</div>
        <div class="push-cols">
          <div class="push-list" tabindex="0">${list}</div>
          <div class="push-files"></div>
        </div>
        <div class="push-foot">
          <label><input type="checkbox" class="push-tags" /> ${escapeHtml(t("gitWin.pushTags"))}</label>
          <select class="push-tagsel" disabled>
            <option value="all">${escapeHtml(t("gitWin.pushTagsAll"))}</option>
            <option value="follow">${escapeHtml(t("gitWin.pushTagsFollow"))}</option>
          </select>
          <span class="push-gap"></span>
          <div class="buttons"><button data-v="">${t("common.cancel")} <kbd>esc</kbd></button><button data-v="ok" class="push-ok">${escapeHtml(t("gitWin.push"))} <kbd>↵</kbd></button></div>
        </div>
      </div>`;
    const listEl = overlay.querySelector<HTMLElement>(".push-list")!;
    const filesEl = overlay.querySelector<HTMLElement>(".push-files")!;
    const checkbox = overlay.querySelector<HTMLInputElement>(".push-tags")!;
    const select = overlay.querySelector<HTMLSelectElement>(".push-tagsel")!;
    const ok = overlay.querySelector<HTMLButtonElement>(".push-ok")!;

    let sel: "branch" | number = "branch";
    let closed = new Set<string>();
    let nodes = fileTree([]);
    const tags = (): PushTags => chosenTags(checkbox.checked, select.value as "all" | "follow");

    const drawFiles = () => {
      const files = filesFor(p, sel);
      const rows = fileRows(nodes, closed)
        .map(({ node, depth, open }) => {
          const pad = `style="padding-left:calc(${depth + 1} * 14px * var(--ui-scale))"`;
          if (node.kind === "dir") {
            return `<div class="push-node dir" data-path="${escapeHtml(node.path)}" ${pad}><span class="caret">${open ? "▾" : "▸"}</span>${escapeHtml(node.label)} <span class="count">${node.count}</span></div>`;
          }
          return `<div class="push-node file st-${node.status}" ${pad}>${escapeHtml(node.label)}</div>`;
        })
        .join("");
      filesEl.innerHTML = `<div class="push-node root">${escapeHtml(tn("gitWin.pushFiles", files.length))}</div>${rows}`;
    };
    const select_ = (next: "branch" | number) => {
      sel = next;
      for (const row of listEl.querySelectorAll<HTMLElement>("[data-sel]")) row.classList.toggle("sel", row.dataset.sel === String(sel));
      const files = filesFor(p, sel);
      nodes = fileTree(files);
      closed = initiallyClosed(nodes, files.length);
      drawFiles();
      listEl.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
    };
    const refresh = () => {
      select.disabled = !checkbox.checked;
      ok.disabled = !canSubmit(p, tags());
    };

    const done = (result: PushTags | null) => {
      window.removeEventListener("keydown", onKey, true);
      overlay.remove();
      resolve(result);
    };
    const submit = () => {
      if (canSubmit(p, tags())) done(tags());
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        done(null);
      } else if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        submit();
      } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.target === listEl && p.commits.length) {
        e.preventDefault();
        const at = sel === "branch" ? 0 : sel + 1;
        const next = Math.min(p.commits.length, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
        select_(next === 0 ? "branch" : next - 1);
      }
    };

    overlay.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const button = target.closest("button");
      if (button) return button.dataset.v === "ok" ? submit() : done(null);
      if (target === overlay) return done(null);
      const row = target.closest<HTMLElement>("[data-sel]");
      if (row) {
        select_(row.dataset.sel === "branch" ? "branch" : Number(row.dataset.sel));
        listEl.focus();
        return;
      }
      const dir = target.closest<HTMLElement>(".push-node.dir");
      if (dir?.dataset.path !== undefined) {
        const path = dir.dataset.path;
        if (!closed.delete(path)) closed.add(path);
        drawFiles();
      }
    });
    checkbox.addEventListener("change", refresh);
    select.addEventListener("change", refresh);

    window.addEventListener("keydown", onKey, true);
    document.body.appendChild(overlay);
    select_("branch");
    refresh();
    listEl.focus();
  });
}
