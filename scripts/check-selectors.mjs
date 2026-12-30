// Source-level guard for short-circuited predicates. TypeScript is dev-only.
// Analyze files supplied by the developer; never execute query source.
import ts from "typescript";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const callbacks = new Set(["where", "and", "or", "having"]);
const logic = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
]);
export function checkSelectors(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const errors = [];
  function check(fn) {
    if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return;
    const parameter = fn.parameters[0]?.name;
    if (!parameter) return;
    function usesColumn(node) {
      if (
        ts.isIdentifier(parameter) &&
        ts.isIdentifier(node) &&
        node.text === parameter.text
      )
        return true;
      return ts.forEachChild(node, usesColumn);
    }
    function visit(node) {
      if (ts.isFunctionLike(node)) return;
      const binary =
        ts.isBinaryExpression(node) && logic.has(node.operatorToken.kind);
      const negate =
        ts.isPrefixUnaryExpression(node) &&
        node.operator === ts.SyntaxKind.ExclamationToken;
      if (
        (binary || negate) &&
        (!ts.isIdentifier(parameter) || usesColumn(node))
      ) {
        const pos = file.getLineAndCharacterOfPosition(node.getStart(file));
        errors.push(
          path +
            ":" +
            (pos.line + 1) +
            ":" +
            (pos.character + 1) +
            " use and(), or(), not() for query predicates",
        );
      }
      ts.forEachChild(node, visit);
    }
    visit(fn.body);
  }
  function walk(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      callbacks.has(node.expression.name.text) &&
      node.arguments.length
    )
      check(node.arguments[0]);
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      node.type &&
      ts.isTypeReferenceNode(node.type) &&
      node.type.typeName.getText(file) === "Condition"
    )
      check(node.initializer);
    ts.forEachChild(node, walk);
  }
  walk(file);
  return errors;
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const paths = process.argv.slice(2);
  if (!paths.length) throw new Error("Pass one or more JS or TS source paths");
  for (const path of paths)
    for (const error of checkSelectors(path, readFileSync(path, "utf8"))) {
      console.error(error);
      process.exitCode = 1;
    }
}
