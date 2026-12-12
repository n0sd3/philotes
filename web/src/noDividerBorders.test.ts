import ts from "typescript";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./test/sourceFiles";

// No dividing lines: areas separate by fill and spacing. A border in the divider colour, a neutral hairline
// that imitates it, or a `divider`/`dividers` prop (List items, DialogContent) fails here unless listed below
// with its reason.
const ALLOWED: Record<string, [count: number, reason: string]> = {
  "features/dates/CalendarGrid.tsx": [2, "grid lines of the month view: they are the structure of the grid"],
};

const DIVIDER_BORDER = /border(Top|Bottom|Left|Right)?(Color)?:[^,\n]*divider|borderColor: "divider"/g;
// 1–2px borders in a translucent black or white (3–12 %) look like the divider too.
const NEUTRAL_HAIRLINE =
  /border(?:Top|Bottom|Left|Right)?:\s*[`"']\d+px solid\s*(?=\$\{|rgba)(?:(?!border)[\s\S]){0,90}?rgba\((?:0,\s?0,\s?0|255,\s?255,\s?255),\s?0\.(?:0[3-9]|1[0-2])\)/g;

function dividerProps(ast: ts.SourceFile): number {
  let count = 0;
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && ["divider", "dividers"].includes(node.name.getText())) {
      const init = node.initializer;
      const off = init && ts.isJsxExpression(init) && init.expression?.kind === ts.SyntaxKind.FalseKeyword;
      if (!off) count++;
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return count;
}

describe("no dividing lines", () => {
  it("draws divider-coloured lines only where listed, as many as listed", () => {
    const found: Record<string, number> = {};
    for (const file of sourceFiles()) {
      const count =
        (file.text.match(DIVIDER_BORDER) ?? []).length + (file.text.match(NEUTRAL_HAIRLINE) ?? []).length + dividerProps(file.ast);
      if (count) found[file.path] = count;
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(ALLOWED).map(([file, [count]]) => [file, count])));
  });

  it("recognises the patterns", () => {
    const text = `<ListItem divider /><DialogContent dividers={true} /><ListItem divider={false} />
      const a = { borderBottom: 1, borderColor: "divider" }; const b = { border: \`1px solid \${"x"} rgba(0, 0, 0, 0.12)\` };`;
    const ast = ts.createSourceFile("x.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    expect(dividerProps(ast)).toBe(2);
    expect(text.match(DIVIDER_BORDER)).toHaveLength(1);
    expect(text.match(NEUTRAL_HAIRLINE)).toHaveLength(1);
  });
});
