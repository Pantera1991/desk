import { describe, expect, it } from "vitest";
import type { ChangedFile } from "./api";
import { fileRows, fileTree, initiallyClosed, OPEN_ALL_UP_TO } from "./push-tree";

function files(...paths: string[]): ChangedFile[] {
  return paths.map((path) => ({ path, status: "modified" }));
}

describe("fileTree", () => {
  it("compacts single-dir chains", () => {
    const tree = fileTree(files("src/ApiPlatform/Product/Infra/P.php", "src/ApiPlatform/Product/Infra/Q.php"));
    expect(tree).toHaveLength(1);
    const top = tree[0];
    expect(top.kind).toBe("dir");
    expect(top.label).toBe("src/ApiPlatform/Product/Infra");
    expect(top.path).toBe("src/ApiPlatform/Product/Infra");
    if (top.kind === "dir") expect(top.count).toBe(2);
  });

  it("merges chains inside nested dirs too", () => {
    const tree = fileTree(
      files("modules/mm_api/src/A/P.php", "modules/mm_api/tests/B/T.php", "src/MmBundle/Service/Product/F.php", "src/MmBundle/Tools/C.php"),
    );
    expect(tree.map((n) => n.label)).toEqual(["modules/mm_api", "src/MmBundle"]);
    expect(tree.map((n) => (n.kind === "dir" ? n.count : -1))).toEqual([2, 2]);
    const first = tree[0];
    if (first.kind !== "dir") throw new Error("dir expected");
    expect(first.children.map((n) => n.label)).toEqual(["src/A", "tests/B"]);
  });

  it("does not merge a dir that holds one file", () => {
    const tree = fileTree(files("a/x.txt"));
    expect(tree).toHaveLength(1);
    expect(tree[0].label).toBe("a");
    if (tree[0].kind === "dir") expect(tree[0].children.map((n) => n.label)).toEqual(["x.txt"]);
  });

  it("lists dirs before files, alphabetically", () => {
    const tree = fileTree(files("b.txt", "a/x.txt", "c/y.txt"));
    expect(tree.map((n) => n.label)).toEqual(["a", "c", "b.txt"]);
  });

  it("takes more files in one folder than a call takes arguments", () => {
    const names = Array.from({ length: 200_000 }, (_, i) => `f${String(i).padStart(6, "0")}.txt`);
    const paths = names.concat(names.map((n) => `d/${n}`));
    const tree = fileTree(paths.map((path): ChangedFile => ({ path, status: "added" })));
    expect(tree).toHaveLength(names.length + 1);
    const dir = tree[0];
    if (dir.kind !== "dir") throw new Error("dir expected");
    expect(dir.count).toBe(names.length);
  });

  it("keeps the status on file nodes", () => {
    const tree = fileTree([{ path: "n.txt", status: "added" }]);
    expect(tree[0]).toEqual({ kind: "file", path: "n.txt", label: "n.txt", status: "added" });
  });
});

describe("fileRows", () => {
  const tree = fileTree(files("a/b/x.txt", "a/b/y.txt", "a/z.txt", "a/c/w.txt"));

  it("gives depth-first rows with depths", () => {
    const rows = fileRows(tree, new Set());
    expect(rows.map((r) => [r.node.label, r.depth, r.open])).toEqual([
      ["a", 0, true],
      ["b", 1, true],
      ["x.txt", 2, true],
      ["y.txt", 2, true],
      ["c", 1, true],
      ["w.txt", 2, true],
      ["z.txt", 1, true],
    ]);
  });

  it("hides the children of a closed dir", () => {
    const rows = fileRows(tree, new Set(["a/b"]));
    expect(rows.map((r) => r.node.label)).toEqual(["a", "b", "c", "w.txt", "z.txt"]);
    expect(rows[1].open).toBe(false);
  });
});

describe("initiallyClosed", () => {
  it("is empty up to the limit", () => {
    const paths = Array.from({ length: OPEN_ALL_UP_TO }, (_, i) => `a/b/f${i}.txt`);
    expect(initiallyClosed(fileTree(files(...paths)), paths.length).size).toBe(0);
  });

  it("closes every dir below the top level above the limit", () => {
    const paths = [
      ...Array.from({ length: 200 }, (_, i) => `a/b/f${i}.txt`),
      ...Array.from({ length: 101 }, (_, i) => `a/g${i}.txt`),
      ...Array.from({ length: 1 }, (_, i) => `c/d/e${i}.txt`),
    ];
    const tree = fileTree(files(...paths));
    expect([...initiallyClosed(tree, paths.length)].sort()).toEqual(["a/b"]);
  });
});
