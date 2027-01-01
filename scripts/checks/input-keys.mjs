// node scripts/checks/input-keys.mjs [ref]: onKeyDown handlers on text fields (<input>, <textarea>, TextField, Textarea, Input,
// TagField, DocEditable, what has contentEditable) must guard Escape with escapes() and Enter with composing() and commitFirst() from alto-ui/keys, so IME and macOS
// inline predictions don't submit or close the field mid-word.
import { posix } from "node:path";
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

const isFunction = (node) => /^(ArrowFunctionExpression|Function(Expression|Declaration))$/.test(node?.type);

/** Finds a function of the file by its name: the nearest around its use, else the last of that name anywhere (a hook's, called as hook.fn). */
function localFunctions(ast) {
  const all = [];
  walk(ast, (n) => {
    const init = n.type === "VariableDeclarator" ? n.init : n;
    // useCallback(fn) is its fn.
    const fn = isFunction(init) ? init : init?.type === "CallExpression" && n !== init && isFunction(init.arguments[0]) ? init.arguments[0] : undefined;
    if (fn && n.id?.name) all.push({ name: n.id.name, fn });
  });
  const around = [];
  walk(ast, (n) => isFunction(n) && around.push(n));
  const size = (n) => n.end - n.start;
  const holds = (n, at) => n.start <= at.start && n.end >= at.end;
  for (const one of all) one.scope = around.filter((n) => n !== one.fn && holds(n, one.fn)).sort((a, b) => size(a) - size(b))[0] ?? ast;
  return (name, use) => {
    const named = all.filter((one) => one.name === name);
    const near = named.filter((one) => use && holds(one.scope, use)).sort((a, b) => size(a.scope) - size(b.scope))[0];
    return (near ?? named.at(-1))?.fn;
  };
}

/** The name a call or a reference goes by: fn, calls.fn, and fn of fn(block)(e). */
function calledName(node) {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && !node.computed) return node.property.name;
  return node.type === "CallExpression" ? calledName(node.callee) : undefined;
}

/** The functions an onKeyDown of `here` may be, each with its file: both sides of a condition. `undefined`: one that can't be told. */
function handlersOf(node, here) {
  if (isFunction(node)) return [{ fn: node, from: here }];
  if (node.type === "ConditionalExpression") return [node.consequent, node.alternate].flatMap((side) => handlersOf(side, here));
  if (node.type === "LogicalExpression") return (node.operator === "&&" ? [node.right] : [node.left, node.right]).flatMap((side) => handlersOf(side, here));
  if (node.type === "Literal" || (node.type === "Identifier" && node.name === "undefined")) return [];
  const name = calledName(node);
  for (const from of name ? [here, ...imported(here)] : []) {
    const fn = from.find(name, from === here ? node : undefined);
    if (fn) return [{ fn, from }];
  }
  return [undefined];
}

/** A handler and the file's own functions it hands its event to, and they on. */
function withCalled(handler, find) {
  const all = new Set([handler]);
  for (const fn of all) {
    const event = new Set();
    walk(fn, (n) => isFunction(n) && n.params.length && n.params.at(-1).type === "Identifier" && event.add(n.params.at(-1).name));
    for (const p of fn.params) if (p.type === "Identifier") event.add(p.name);
    walk(fn, (n) => {
      if (n.type !== "CallExpression" || !n.arguments.some((a) => a.type === "Identifier" && event.has(a.name))) return;
      const name = calledName(n.callee);
      const to = name && find(name, n);
      if (to) all.add(to);
    });
  }
  return [...all];
}

function checkHandler(fns, file, source, helpers, errors) {
  let rawEscapePos = -1;
  let rawEnterPos = -1;
  let hasEscapes = false;
  let hasComposing = false;
  let hasCommitFirst = false;

  const parents = new Map();
  walk(fns, (n, p) => {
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

const sources = new Map(readSources(files, targets, maxBuffer));
const parsed = new Map();
function parse(file) {
  if (!parsed.has(file)) {
    const ast = parseSync(file, sources.get(file)).program;
    parsed.set(file, { file, source: sources.get(file), ast, helpers: keyHelpers(ast), find: localFunctions(ast) });
  }
  return parsed.get(file);
}
/** The files next to this one that it imports (./mentions), where a hook's handler may be. */
const imported = ({ file, ast }) =>
  ast.body.flatMap((n) => (n.type === "ImportDeclaration" && n.source.value.startsWith(".") ? [`${posix.join(posix.dirname(file), n.source.value)}.tsx`] : [])).filter((f) => sources.has(f)).map(parse);

const errors = [];
const checked = new Set();
for (const [file, source] of sources) {
  if (!source.includes("onKeyDown")) continue;
  const here = parse(file);
  walk(here.ast, (n) => {
    if (n.type !== "JSXOpeningElement") return;
    if (!FIELD_TAGS.has(tagName(n)) && !editable(n)) return;
    if (n.attributes.some((a) => a.name?.name === "type" && NO_TEXT.has(a.value?.value))) return;
    for (const attr of n.attributes) {
      const expr = attr.name?.name === "onKeyDown" && attr.value?.expression;
      for (const handler of expr ? handlersOf(expr, here) : []) {
        if (!handler) errors.push(`${file}:${lineOf(source, attr.start)}: can't tell what this onKeyDown is; write it in this file or one it imports from beside it`);
        else if (!checked.has(handler.fn)) {
          checked.add(handler.fn);
          const { fn, from } = handler;
          checkHandler(withCalled(fn, from.find), from.file, from.source, from.helpers, errors);
        }
      }
    }
  });
}

if (errors.length) {
  console.error("pre-push: text field key handlers must guard Escape/Enter with alto-ui/keys:");
  for (const e of errors) console.error(e);
  process.exit(1);
}
