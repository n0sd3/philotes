import ts from "typescript";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./test/sourceFiles";

// No dividing lines: areas separate by fill and spacing. Every line drawn by hand fails here unless listed below
// with its reason (docs/DESIGN.md, "Approved lines"): a border in the divider colour, a neutral hairline, any
// border with a width and a style (a token, a theme or a literal colour; sx, style props and styled() templates
// alike, since the whole text is scanned), and a `divider`/`dividers` prop (List items, DialogContent).
// Control edges (outlined buttons, toggles, chips, fields) only set `borderColor` and are not lines.
const ALLOWED: Array<[file: string, line: string, reason: string]> = [
  ["features/dates/CalendarGrid.tsx", "borderTop: (theme) => `1px solid ${theme.palette.divider}`", "month grid: the lines are its structure"],
  ["features/dates/CalendarGrid.tsx", 'borderLeft: (theme) => (d === 0 ? "none"', "month grid: the lines are its structure"],
  ["theme/createTheme.ts", "borderBottom: `1px solid ${t.border.default}`", "table rows keep their row lines"],
  ["theme/createTheme.ts", "borderTop: `1px solid ${t.border.default}`", "top edge of the action bar of a full-screen dialog"],
  ["theme/createTheme.ts", "border: `1px solid ${t.border.default}`", "outline of popovers and menus, which float over any surface"],
  ["theme/createTheme.ts", 'border: isLight ? "none" : `1px solid ${t.border.default}`', "outline of dark-mode dialogs: shadows barely show on dark"],
  ["theme/createTheme.ts", '".MuiSwitch-track": { border: "1px solid CanvasText" }', "forced-colors mode: fills disappear, the edge must stay"],
  ["theme/createTheme.ts", '.MuiPaper-root": { border: "1px solid CanvasText" }', "forced-colors mode: chips, alerts and papers keep an edge"],
];

const DIVIDER_BORDER = /border(Top|Bottom|Left|Right)?(Color)?:[^,\n]*divider|borderColor: "divider"/g;
// 1–2px borders in a translucent black or white (3–12 %) look like the divider too.
const NEUTRAL_HAIRLINE =
  /border(?:Top|Bottom|Left|Right)?:\s*[`"']\d+px solid\s*(?=\$\{|rgba)(?:(?!border)[\s\S]){0,90}?rgba\((?:0,\s?0,\s?0|255,\s?255,\s?255),\s?0\.(?:0[3-9]|1[0-2])\)/g;
// Any border shorthand with a width and a style, camelCase (objects) or kebab-case (styled() templates).
const DRAWN_LINE = /\bborder(?:-?(?:[Tt]op|[Bb]ottom|[Ll]eft|[Rr]ight))?\s*:[^,;\n]*?\b\d+(?:\.\d+)?px\s+(?:solid|dashed|dotted|double)\b/g;

/** Line numbers (1-based) that draw a line; one line counts once even when several patterns match it. */
function linesWithLines(text: string, ast: ts.SourceFile): Set<number> {
  const lines = new Set<number>();
  const lineAt = (pos: number) => ast.getLineAndCharacterOfPosition(pos).line + 1;
  for (const pattern of [DIVIDER_BORDER, NEUTRAL_HAIRLINE, DRAWN_LINE]) {
    for (const match of text.matchAll(pattern)) lines.add(lineAt(match.index));
  }
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && ["divider", "dividers"].includes(node.name.getText())) {
      const init = node.initializer;
      const off = init && ts.isJsxExpression(init) && init.expression?.kind === ts.SyntaxKind.FalseKeyword;
      if (!off) lines.add(lineAt(node.getStart()));
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return lines;
}

const parse = (text: string) => ts.createSourceFile("x.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

describe("no dividing lines", () => {
  it("draws lines only where listed, each listed line once", () => {
    const hits: Array<{ file: string; text: string }> = [];
    for (const file of sourceFiles()) {
      const lines = file.text.split("\n");
      for (const n of linesWithLines(file.text, file.ast)) hits.push({ file: file.path, text: lines[n - 1]!.trim() });
    }
    const matches = (hit: { file: string; text: string }, [file, line]: (typeof ALLOWED)[number]) => hit.file === file && hit.text.includes(line);
    const unlisted = hits.filter((hit) => !ALLOWED.some((entry) => matches(hit, entry))).map((hit) => `${hit.file}: ${hit.text}`);
    const notOnce = ALLOWED.filter((entry) => hits.filter((hit) => matches(hit, entry)).length !== 1).map(([file, line]) => `${file}: ${line}`);
    expect({ unlisted, notOnce }).toEqual({ unlisted: [], notOnce: [] });
  });

  it("recognises the patterns", () => {
    const text = [
      "<ListItem divider /><DialogContent dividers={true} /><ListItem divider={false} />",
      'const a = { borderBottom: 1, borderColor: "divider" };',
      'const b = { border: `1px solid ${"x"} rgba(0, 0, 0, 0.12)` };',
      'const c = { border: "1px solid #ddd" };',
      "const d = { borderBottom: `1px solid ${t.border.default}` };",
      'const Row = styled("div")`',
      "  border-top: 2px dashed red;",
      "`;",
      '<div style={{ borderLeft: "1px dotted blue" }} />',
      'const e = { border: "none", borderColor: t.border.strong, outline: "2px solid Highlight" };',
    ].join("\n");
    expect([...linesWithLines(text, parse(text))].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 7, 9]);
  });
});
