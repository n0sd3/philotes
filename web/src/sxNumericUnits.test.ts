import ts from "typescript";
import { describe, expect, it } from "vitest";
import { lineOf, sourceFiles } from "./test/sourceFiles";

// In sx a bare number is not always pixels: padding/margin/gap multiply theme.spacing (8px), borderRadius
// multiplies shape.borderRadius, a width or height in (0, 1] becomes a percentage, and border/boxShadow numbers
// mean something else. Write "12px" or px(12) where pixels are meant.
const SPACING = new Set(
  "margin marginTop marginRight marginBottom marginLeft marginX marginY marginInline marginBlock m mt mr mb ml mx my padding paddingTop paddingRight paddingBottom paddingLeft paddingX paddingY paddingInline paddingBlock p pt pr pb pl px py gap rowGap columnGap".split(
    " ",
  ),
);
const SIZING = new Set("width height minWidth maxWidth minHeight maxHeight flexBasis".split(" "));
const BORDER = new Set("border borderTop borderRight borderBottom borderLeft outline boxShadow borderRadius".split(" "));
const BREAKPOINTS = new Set(["xs", "sm", "md", "lg", "xl"]);
// The space scale ends at 64px (8 steps): a larger bare spacing number is almost surely pixels written by mistake.
const MAX_SPACING_STEPS = 8;
const LOGICAL = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

const isWrong = (key: string, n: number) =>
  n !== 0 &&
  (BORDER.has(key) || (SIZING.has(key) && Math.abs(n) <= 1) || (SPACING.has(key) && Math.abs(n) > MAX_SPACING_STEPS));

function numberOf(node: ts.Expression): number | null {
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const inner = numberOf(node.operand);
    return inner === null ? null : -inner;
  }
  return null;
}

const keyName = (name: ts.PropertyName) => (ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null);

/** Walks an sx value (object, array, theme callback, conditional...) and reports bare numbers in the wrong place. */
function scan(node: ts.Node, report: (node: ts.Node, text: string) => void, parentKey: string | null = null): void {
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return scan(node.expression, report, parentKey);
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    if (ts.isBlock(node.body)) {
      node.body.statements.forEach((s) => ts.isReturnStatement(s) && s.expression && scan(s.expression, report, parentKey));
    } else scan(node.body, report, parentKey);
    return;
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.forEach((e) => scan(e, report, parentKey));
  if (ts.isConditionalExpression(node)) {
    scan(node.whenTrue, report, parentKey);
    return scan(node.whenFalse, report, parentKey);
  }
  if (ts.isBinaryExpression(node) && LOGICAL.has(node.operatorToken.kind)) return scan(node.right, report, parentKey);
  if (!ts.isObjectLiteralExpression(node)) {
    const n = parentKey === null ? null : numberOf(node as ts.Expression);
    if (n !== null && parentKey !== null && isWrong(parentKey, n)) report(node, `${parentKey}: ${n}`);
    return;
  }
  for (const prop of node.properties) {
    if (ts.isSpreadAssignment(prop)) scan(prop.expression, report, null);
    else if (ts.isPropertyAssignment(prop)) {
      const key = keyName(prop.name);
      scan(prop.initializer, report, key !== null && BREAKPOINTS.has(key) ? parentKey : key);
    }
  }
}

/** sx values: the `sx` JSX attribute, any `sx:` property (slotProps) and constants named *Sx or *Styles. */
function sxRoots(ast: ts.SourceFile): ts.Node[] {
  const roots: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText() === "sx" && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
      roots.push(node.initializer.expression);
    } else if (ts.isPropertyAssignment(node) && keyName(node.name) === "sx") {
      roots.push(node.initializer);
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /(Sx|[sS]tyles)$/.test(node.name.text) && node.initializer) {
      roots.push(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return roots;
}

describe("units in sx", () => {
  it("has no bare number that sx would not read as intended", () => {
    const problems: string[] = [];
    for (const file of sourceFiles()) {
      for (const root of sxRoots(file.ast)) scan(root, (node, text) => problems.push(`${file.path}:${lineOf(node)} ${text}`));
    }
    expect(problems).toEqual([]);
  });

  it("catches the mistakes it is meant to catch", () => {
    const ast = ts.createSourceFile(
      "x.tsx",
      `const a = <B sx={{ borderRadius: 1, width: 1, pr: 13, p: 2, height: 96, border: 0, md: 1 }} />;
       const cardSx = (t) => ({ boxShadow: 2, [t.breakpoints.up("md")]: { gap: { xs: 16 } } });`,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const found: string[] = [];
    sxRoots(ast).forEach((root) => scan(root, (_, text) => found.push(text)));
    expect(found).toEqual(["borderRadius: 1", "width: 1", "pr: 13", "boxShadow: 2", "gap: 16"]);
  });
});
