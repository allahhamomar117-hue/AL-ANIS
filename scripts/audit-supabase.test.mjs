// Run from the project root with node --test scripts/audit-supabase.test.mjs.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";

const migrations = "supabase/migrations";
const sql = readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()
  .map(name => readFileSync(join(migrations, name), "utf8")).join("\n").replace(/--[^\n]*/g, "");
const tables = new Map();
for (const [, name, body] of sql.matchAll(/CREATE TABLE IF NOT EXISTS (?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/gi)) {
  tables.set(name, new Set([...body.matchAll(/(?:^|,)\s*(\w+)\s+(?:integer|text|date|timestamptz|boolean|uuid|numeric|jsonb)\b/gi)].map(m => m[1])));
}
tables.get("users").add("auth_user_id");
const signatures = new Map();
for (const [, name, args] of sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(rpc_\w+)\s*\(([^)]*)\)/gi)) {
  signatures.set(name, args.split(",").map(arg => arg.trim().split(/\s/)[0]).sort());
}

function projection(table, fields) {
  assert.ok(tables.has(table), table);
  const stack = [table];
  for (const [, token, delimiter] of fields.matchAll(/([\w:!*]+|\))([(,]?)/g)) {
    const name = token.split(":").at(-1).split("!")[0];
    if (name === ")") stack.pop();
    else if (delimiter === "(") {
      assert.ok(tables.has(name), name);
      stack.push(name);
    } else if (name !== "*" && name !== "count") {
      assert.ok(tables.get(stack.at(-1)).has(name), stack.at(-1) + "." + name);
    }
  }
  assert.deepEqual(stack, [table]);
}

test("RPC named arguments and literal PostgREST projections match migrations", () => {
  let calls = 0;
  let selects = 0;
  for (const file of readdirSync("src", { recursive: true }).filter(path => /\.tsx?$/.test(path))) {
    const source = ts.createSourceFile(file, readFileSync(join("src", file), "utf8"), ts.ScriptTarget.Latest, true);
    const literals = new Map();
    function visit(node) {
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isStringLiteral(node.initializer))
        literals.set(node.name.getText(source), node.initializer.text);
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const { name, expression } = node.expression;
        const [first, second] = node.arguments;
        if (name.text === "rpc") {
          const keys = second.properties.map(p => p.name.getText(source)).sort();
          assert.deepEqual(keys, signatures.get(first.text), first.text);
          calls++;
        }
        if (name.text === "select" && first) {
          const table = expression.getText(source).match(/\.from\("([a-z_]+)"\)/)?.[1];
          const fields = ts.isStringLiteral(first) ? first.text : literals.get(first.getText(source));
          if (table && fields) {
            projection(table, fields);
            selects++;
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  assert.ok(calls > 0 && selects > 0);
  console.log({ calls, selects });
});
