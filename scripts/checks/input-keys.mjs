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

/** Finds a function of the file by its name: the nearest one in scope at `use`, else, for a handler that is `elsewhere` (a hook's, as hook.fn), the last of that name. */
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
  return (name, use, elsewhere = false) => {
    const named = all.filter((one) => one.name === name);
    const near = named.filter((one) => holds(one.scope, use)).sort((a, b) => size(a.scope) - size(b.scope))[0];
    return (near ?? (elsewhere ? named.at(-1) : undefined))?.fn;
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
  if (isFunction(node)) {
    // One that only hands its event on is the function it calls, where that is found.
    const only = node.body.type === "BlockStatement" ? node.body.body.length === 1 && (node.body.body[0].expression ?? node.body.body[0].argument) : node.body;
    const on = only?.type === "CallExpression" && handsOn(only, node.params) ? handlersOf(only, here) : [];
    return on[0] ? on : [{ fn: node, from: here }];
  }
  if (node.type === "ConditionalExpression") return [node.consequent, node.alternate].flatMap((side) => handlersOf(side, here));
  if (node.type === "LogicalExpression") return (node.operator === "&&" ? [node.right] : [node.left, node.right]).flatMap((side) => handlersOf(side, here));
  if (node.type === "Literal" || (node.type === "Identifier" && node.name === "undefined")) return [];
  const name = calledName(node);
  for (const from of name ? [here, ...imported(here)] : []) {
    const fn = from.find(name, from === here ? node : from.ast, true);
    if (fn) return [{ fn, from }];
  }
  return [undefined];
}

const handsOn = (call, params) => call.arguments.some((a) => a.type === "Identifier" && params.some((p) => p.name === a.name));

/** Each guard and where it runs in the caller, including through a helper that only asks guards (Sheets' composes). */
function guardsOf(fn, { helpers, find }, deep = true) {
  const asked = [];
  walk(fn, (n) => {
    if (n.type !== "CallExpression" || n.callee.type !== "Identifier") return;
    const guard = Object.keys(helpers).find((name) => helpers[name].has(n.callee.name));
    if (guard) asked.push([guard, n.start]);
    const helper = deep && !guard && find(n.callee.name, n);
    if (helper && onlyAsks(helper, helpers)) for (const [one] of guardsOf(helper, { helpers, find }, false)) asked.push([one, n.start]);
  });
  return asked;
}
/** Whether all a function calls is alto-ui/keys, or the event's own (e.key.startsWith). */
function onlyAsks(fn, helpers) {
  let only = true;
  walk(fn, (n) => {
    if (n.type !== "CallExpression") return;
    let root = n.callee;
    while (root.type === "MemberExpression") root = root.object;
    const known = n.callee.type === "Identifier" ? Object.values(helpers).some((names) => names.has(root.name)) : fn.params.some((p) => p.name === root.name);
    if (!known) only = false;
  });
  return only;
}

/** Checks a handler by what it asks, then the file's functions it hands its event to: by what they ask and what was asked before them, never the other way round. */
function checkWithCalled(fn, from, before, errors, above = []) {
  if (above.includes(fn)) return;
  const guards = guardsOf(fn, from);
  const askedBefore = (pos) => new Set([...before, ...guards.filter(([, start]) => start < pos).map(([name]) => name)]);
  checkHandler(fn, from, askedBefore(fn.end), errors);
  const params = [];
  walk(fn, (n) => isFunction(n) && params.push(...n.params));
  walk(fn, (n) => {
    if (n.type !== "CallExpression" || n.callee.type === "MemberExpression" || !handsOn(n, params)) return;
    const called = from.find(calledName(n.callee), n);
    if (called) checkWithCalled(called, from, askedBefore(n.start), errors, [...above, fn]);
  });
}

function checkHandler(fn, { file, source }, asked, errors) {
  let rawEscapePos = -1;
  let rawEnterPos = -1;

  const parents = new Map();
  walk(fn, (n, p) => {
    parents.set(n, p);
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

  if (rawEscapePos >= 0 && !asked.has("escapes")) {
    errors.add(`${file}:${lineOf(source, rawEscapePos)}: raw Escape check on a text field; use escapes(e) from alto-ui/keys`);
  }
  if (rawEnterPos >= 0 && (!asked.has("composing") || !asked.has("commitFirst"))) {
    const missing = ["composing", "commitFirst"].filter((guard) => !asked.has(guard)).map((guard) => `${guard}(e)`).join(" and ");
    errors.add(`${file}:${lineOf(source, rawEnterPos)}: raw Enter check on a text field is missing ${missing} from alto-ui/keys`);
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

const errors = new Set();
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
        if (!handler) errors.add(`${file}:${lineOf(source, attr.start)}: can't tell what this onKeyDown is; write it in this file or one it imports from beside it`);
        else if (!checked.has(handler.fn)) {
          checked.add(handler.fn);
          checkWithCalled(handler.fn, handler.from, [], errors);
        }
      }
    }
  });
}

if (errors.size) {
  console.error("pre-push: text field key handlers must guard Escape/Enter with alto-ui/keys:");
  for (const e of errors) console.error(e);
  process.exit(1);
}
