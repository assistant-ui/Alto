// node scripts/checks/input-keys.mjs [ref]: onKeyDown handlers on text fields (<input>, <textarea>, TextField, Textarea, Input,
// TagField, DocEditable, what has contentEditable) must guard Escape with escapes() and Enter with composing() and commitFirst() from alto-ui/keys, so IME and macOS
// inline predictions don't submit or close the field mid-word.
import { parseSync } from "vite";
import { filesAt, readSources } from "./commit-files.mjs";

const FIELD_TAGS = new Set(["input", "textarea", "TextField", "Textarea", "Input", "TagField", "DocEditable"]);
/** An <input> of these types has no words in it. */
const NO_TEXT = new Set(["button", "checkbox", "color", "date", "datetime-local", "file", "month", "radio", "range", "reset", "submit", "time", "week"]);
const [ref = "HEAD"] = process.argv.slice(2);
const maxBuffer = 256 << 20;

const files = filesAt(ref, ["apps", "packages/ui/src", "workers/dashboard"], maxBuffer);
const targets = [...files.keys()].filter((f) => f.endsWith(".tsx"));

function walk(node, visit, parent = null) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit, parent);
    return;
  }
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === "start" || key === "end" || key === "type") continue;
    walk(node[key], visit, node);
  }
}

function tagName(opening) {
  const n = opening?.name;
  return n?.type === "JSXIdentifier" ? n.name : undefined;
}

function isKeyProp(node) {
  return node?.type === "MemberExpression" && !node.computed && node.property?.name === "key";
}

function keyCompare(node) {
  if (node?.type !== "BinaryExpression" || (node.operator !== "===" && node.operator !== "!==")) return;
  const check = (a, b) => (isKeyProp(a) && b?.type === "Literal" && (b.value === "Escape" || b.value === "Enter") ? b.value : undefined);
  return check(node.left, node.right) ?? check(node.right, node.left);
}

/** Whether an && chain goes on only for a held key's repeats: a plain e.repeat is one of its parts (!e.repeat is the first press). */
function onlyRepeats(node) {
  if (node?.type === "LogicalExpression" && node.operator === "&&") return onlyRepeats(node.left) || onlyRepeats(node.right);
  return node?.type === "MemberExpression" && !node.computed && node.property?.name === "repeat";
}

/** Whether an element has contentEditable, other than {false}. */
const editable = (opening) => opening.attributes.some((a) => a.name?.name === "contentEditable" && a.value?.expression?.value !== false);

function lineOf(source, pos) {
  let line = 1;
  for (let i = 0; i < pos; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

/** Collect local names bound to escapes/composing/commitFirst from alto-ui/keys (or ../input/keys). */
function keyHelpers(ast) {
  const names = { escapes: new Set(["escapes"]), composing: new Set(["composing"]), commitFirst: new Set(["commitFirst"]) };
  for (const stmt of ast.body ?? []) {
    if (stmt.type !== "ImportDeclaration") continue;
    const src = stmt.source?.value;
    if (src !== "alto-ui/keys" && !/(?:^|\/)keys(?:\.[cm]?[jt]s)?$/.test(src ?? "")) continue;
    for (const spec of stmt.specifiers ?? []) {
      if (spec.type !== "ImportSpecifier") continue;
      const imported = spec.imported?.name;
      if (imported && imported in names && spec.local?.name) names[imported].add(spec.local.name);
    }
  }
  return names;
}

function checkHandler(fnNode, file, source, helpers, errors) {
  let rawEscapePos = -1;
  let rawEnterPos = -1;
  let hasEscapes = false;
  let hasComposing = false;
  let hasCommitFirst = false;

  const parents = new Map();
  walk(fnNode, (n, p) => {
    parents.set(n, p);
    if (n.type === "CallExpression" && n.callee?.type === "Identifier") {
      if (helpers.escapes.has(n.callee.name)) hasEscapes = true;
      else if (helpers.composing.has(n.callee.name)) hasComposing = true;
      else if (helpers.commitFirst.has(n.callee.name)) hasCommitFirst = true;
    }
    if (n.type === "SwitchStatement" && isKeyProp(n.discriminant)) {
      for (const c of n.cases ?? []) {
        if (c.test?.type === "Literal" && c.test.value === "Escape" && rawEscapePos < 0) rawEscapePos = c.test.start;
        if (c.test?.type === "Literal" && c.test.value === "Enter" && rawEnterPos < 0) rawEnterPos = c.test.start;
      }
    }
    const cmp = keyCompare(n);
    if (cmp === "Escape" && rawEscapePos < 0) rawEscapePos = n.start;
    if (cmp === "Enter") {
      // Allow repeat-only guards like `if (e.key === "Enter" && e.repeat ...) e.preventDefault()`
      let topAnd = n;
      while (parents.get(topAnd)?.type === "LogicalExpression" && parents.get(topAnd).operator === "&&") topAnd = parents.get(topAnd);
      if ((n.operator !== "===" || !onlyRepeats(topAnd)) && rawEnterPos < 0) rawEnterPos = n.start;
    }
  });

  if (rawEscapePos >= 0 && !hasEscapes) {
    errors.push(`${file}:${lineOf(source, rawEscapePos)}: raw Escape check on a text field; use escapes(e) from alto-ui/keys`);
  }
  if (rawEnterPos >= 0 && (!hasComposing || !hasCommitFirst)) {
    const missing = [!hasComposing && "composing(e)", !hasCommitFirst && "commitFirst(e)"].filter(Boolean).join(" and ");
    errors.push(`${file}:${lineOf(source, rawEnterPos)}: raw Enter check on a text field is missing ${missing} from alto-ui/keys`);
  }
}

const errors = [];
for (const [file, source] of readSources(files, targets, maxBuffer)) {
  if (!source.includes("onKeyDown")) continue;
  const ast = parseSync(file, source).program;
  const helpers = keyHelpers(ast);
  // Collect local named functions/arrow functions in this file for `onKeyDown={fn}` references.
  const localFns = new Map();
  walk(ast, (n) => {
    if (n.type === "FunctionDeclaration" && n.id?.name) localFns.set(n.id.name, n);
    if (n.type === "VariableDeclarator" && n.id?.type === "Identifier" && (n.init?.type === "ArrowFunctionExpression" || n.init?.type === "FunctionExpression")) {
      localFns.set(n.id.name, n.init);
    }
  });

  const checked = new Set();
  walk(ast, (n) => {
    if (n.type !== "JSXOpeningElement") return;
    if (!FIELD_TAGS.has(tagName(n)) && !editable(n)) return;
    if (n.attributes.some((a) => a.name?.name === "type" && NO_TEXT.has(a.value?.value))) return;
    for (const attr of n.attributes ?? []) {
      if (attr.type !== "JSXAttribute" || attr.name?.name !== "onKeyDown") continue;
      const expr = attr.value?.expression;
      if (!expr) continue;
      let target = null;
      if (expr.type === "ArrowFunctionExpression" || expr.type === "FunctionExpression") target = expr;
      else if (expr.type === "Identifier") target = localFns.get(expr.name) ?? null;
      if (target && !checked.has(target)) {
        checked.add(target);
        checkHandler(target, file, source, helpers, errors);
      }
    }
  });
}

if (errors.length) {
  console.error("pre-push: text field key handlers must guard Escape/Enter with alto-ui/keys:");
  for (const e of errors) console.error(e);
  process.exit(1);
}
