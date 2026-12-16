// node --test workers/sandbox/src/inject.test.ts
// The agent goes first in every page and runs under the app's own Content-Security-Policy (inject.ts withAgent): the
// policy gets the agent's nonce where the browser checks a script element, and the place is the document's real head.
// agent-csp.browser.test.ts runs the same pages in Chromium and WebKit.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentPlace, allowNonce, injectIntoHtml, withAgent } from "./inject.ts";

const N = "'nonce-abc'";

test("allowNonce: the directive a script element is checked against gets the nonce", () => {
  assert.equal(allowNonce("script-src 'self'", "abc"), ` script-src 'self' ${N}`);
  assert.equal(allowNonce("default-src 'self'", "abc"), ` default-src 'self' ${N}`);
  // default-src is only the fallback.
  assert.equal(allowNonce("default-src 'self'; script-src 'self'", "abc"), `default-src 'self'; script-src 'self' ${N}`);
  // script-src-elem wins for elements; script-src too, for browsers that don't know script-src-elem.
  assert.equal(allowNonce("script-src-elem 'self'; script-src 'self'", "abc"), ` script-src-elem 'self' ${N}; script-src 'self' ${N}`);
  assert.equal(allowNonce("script-src-elem 'self'; default-src 'none'", "abc"), ` script-src-elem 'self' ${N}; default-src 'none'`);
  // Names are case-insensitive; a repeated directive counts the first time.
  assert.equal(allowNonce("Script-Src 'self'; script-src 'none'", "abc"), ` Script-Src 'self' ${N}; script-src 'none'`);
});

test("allowNonce: nonces, hashes, 'strict-dynamic' and 'none'", () => {
  assert.equal(allowNonce("script-src 'nonce-app' 'strict-dynamic'", "abc"), ` script-src 'nonce-app' 'strict-dynamic' ${N}`);
  assert.equal(allowNonce("script-src 'sha256-AAAA'", "abc"), ` script-src 'sha256-AAAA' ${N}`);
  assert.equal(allowNonce("script-src 'none'", "abc"), ` script-src ${N}`);
  assert.equal(allowNonce("default-src 'none'", "abc"), ` default-src ${N}`);
  // 'strict-dynamic' (and a nonce or hash) already turn 'unsafe-inline' off: the nonce is needed.
  assert.equal(allowNonce("script-src 'unsafe-inline' 'strict-dynamic' https:", "abc"), ` script-src 'unsafe-inline' 'strict-dynamic' https: ${N}`);
  assert.equal(allowNonce("script-src 'unsafe-inline' 'nonce-app'", "abc"), ` script-src 'unsafe-inline' 'nonce-app' ${N}`);
});

test("allowNonce: a list that runs inline scripts already is left alone, or a nonce would stop the app's", () => {
  assert.equal(allowNonce("script-src 'self' 'unsafe-inline'", "abc"), "script-src 'self' 'unsafe-inline'");
  assert.equal(allowNonce("default-src * 'unsafe-inline'", "abc"), "default-src * 'unsafe-inline'");
  // No script or default directive: scripts aren't restricted.
  assert.equal(allowNonce("img-src 'self'; frame-ancestors 'none'", "abc"), "img-src 'self'; frame-ancestors 'none'");
});

test("allowNonce: each policy of a header sent twice (comma-joined)", () => {
  assert.equal(allowNonce("script-src 'self', default-src 'none'; img-src *", "abc"), ` script-src 'self' ${N}, default-src ${N}; img-src *`);
});

test("withAgent: every Content-Security-Policy header, the script's nonce and mark, no Content-Length", () => {
  const page = withAgent(
    "<!doctype html><html><head><title>t</title></head></html>",
    "text/html",
    { "Content-Type": "text/html", "content-security-policy": "script-src 'self'", "Content-Security-Policy-Report-Only": "default-src 'none'", "Content-Length": "10" },
    { source: "void 0" },
    "abc",
  );
  assert.deepEqual(page.headers, {
    "Content-Type": "text/html",
    "content-security-policy": ` script-src 'self' ${N}`,
    "Content-Security-Policy-Report-Only": ` default-src ${N}`,
  });
  assert.equal(page.html, `<!doctype html><html><head><script nonce="abc" data-appos-agent="">void 0</script><title>t</title></head></html>`);
  // A fresh nonce each response.
  const a = withAgent("<head>", "text/html", { "content-security-policy": "script-src 'self'" }, { source: "" });
  const b = withAgent("<head>", "text/html", { "content-security-policy": "script-src 'self'" }, { source: "" });
  assert.notEqual(a.headers["content-security-policy"], b.headers["content-security-policy"]);
  assert.match(a.html, /^<head><script nonce="[A-Za-z0-9+/=]{24}" data-appos-agent="">/);
});

test("withAgent: XHTML keeps the source in CDATA; the relay is a src, unmarked", () => {
  const xml = withAgent(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body/></html>`, "application/xhtml+xml", {}, { source: "a<b" }, "abc");
  assert.equal(xml.html, `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><script nonce="abc" data-appos-agent="">//<![CDATA[\na<b\n//]]></script><body/></html>`);
  const relay = withAgent("<head>", "text/html", {}, { src: "/__appos/relay.js" }, "abc");
  assert.equal(relay.html, `<head><script src="/__appos/relay.js" nonce="abc"></script>`);
});

const at = (html: string, xml = false) => injectIntoHtml(html, "@", xml);

test("agentPlace: right after the real <head>", () => {
  assert.equal(at("<!DOCTYPE html><html lang=en><head><meta charset=utf-8>"), "<!DOCTYPE html><html lang=en><head>@<meta charset=utf-8>");
  assert.equal(at("﻿<!doctype html>\n<HTML>\n  <HEAD data-x='a>b'>x"), "﻿<!doctype html>\n<HTML>\n  <HEAD data-x='a>b'>@x");
  assert.equal(at(`<html data-a="<head>"><head>`), `<html data-a="<head>"><head>@`);
  assert.equal(at("<!doctype html><!-- <head> --><html><!--x--><head>"), "<!doctype html><!-- <head> --><html><!--x--><head>@");
  assert.equal(at("<!--><head>"), "<!--><head>@");
  assert.equal(at("<!---><head>"), "<!---><head>@");
  assert.equal(at("<!-- a --!><head>"), "<!-- a --!><head>@");
  // In HTML, <?...> is a bogus comment to the first ">": the rest is text, and the head opens before it.
  assert.equal(at("<?bogus ?><head>"), "<?bogus ?><head>@");
  assert.equal(at("<?bogus <head> ?><head>"), "<?bogus <head> @?><head>");
  assert.equal(at("<head/>x"), "<head/>@x");
});

test("agentPlace: before anything else, where the parser opens the head itself", () => {
  // A <meta> CSP before <head> applies to what follows it: the agent goes before it.
  assert.equal(
    at(`<!doctype html><html><meta http-equiv="Content-Security-Policy" content="script-src 'none'"><head>`),
    `<!doctype html><html>@<meta http-equiv="Content-Security-Policy" content="script-src 'none'"><head>`,
  );
  // "<head>" in a script's string, a template, a noscript or CDATA: never.
  assert.equal(at(`<!doctype html><script>const s = "<head>";</script><head>`), `<!doctype html>@<script>const s = "<head>";</script><head>`);
  assert.equal(at(`<html><template><head></template>`), `<html>@<template><head></template>`);
  assert.equal(at(`<noscript><head></noscript>`), `@<noscript><head></noscript>`);
  // CDATA outside SVG and MathML is a bogus comment to the first ">".
  assert.equal(at(`<html><![CDATA[<head>]]><head>`), `<html><![CDATA[<head>@]]><head>`);
  // <header> and <heading> aren't <head>.
  assert.equal(at(`<html><header><head>`), `<html>@<header><head>`);
  assert.equal(at(`<!doctype html>Hello <head>`), `<!doctype html>@Hello <head>`);
  assert.equal(at(`<p>x</p>`), `@<p>x</p>`);
  assert.equal(at(``), `@`);
  // Never before the doctype (quirks mode).
  assert.equal(at(`<!doctype html>`), `<!doctype html>@`);
  // An unterminated comment is the rest of the document.
  assert.equal(at(`<!doctype html><!-- <head>`), `<!doctype html><!-- <head>@`);
});

test("agentPlace: XHTML only inside the root", () => {
  assert.equal(at(`<?xml version="1.0"?><html xmlns="x"><title/>`, true), `<?xml version="1.0"?><html xmlns="x">@<title/>`);
  assert.equal(agentPlace(`<html xmlns="x"><head>`, true), `<html xmlns="x"><head>`.length);
  assert.equal(at(`<?xml version="1.0"?><?pi a>b?><!DOCTYPE html [<!ENTITY e "<head>">]><html><![CDATA[<head>]]><head>`, true), `<?xml version="1.0"?><?pi a>b?><!DOCTYPE html [<!ENTITY e "<head>">]><html><![CDATA[<head>]]><head>@`);
});
