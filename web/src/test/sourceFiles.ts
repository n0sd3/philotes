import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

export const SRC_DIR = join(import.meta.dirname, "..");

/** Every non-test .ts/.tsx file under web/src, parsed: what the contract tests scan. */
export function sourceFiles(): Array<{ path: string; text: string; ast: ts.SourceFile }> {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return walk(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
    });
  return walk(SRC_DIR).map((file) => {
    const text = readFileSync(file, "utf8");
    const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    return { path: relative(SRC_DIR, file), text, ast: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind) };
  });
}

export const lineOf = (node: ts.Node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
