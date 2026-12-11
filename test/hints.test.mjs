// Run: npm test. Pure helpers behind the error hints and the Figma rate-limit handling.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const { playwrightErrorHint, argsHint, figmaRetryAfter, figmaRateLimitHint, readCodeFile } = await import("../dist/hints.js");
const QA = { qa: "/p/.playguard/.qa", cwd: "/p" };

test("playwrightErrorHint: run_code sandbox globals, only for run_code", () => {
  for (const g of ["require", "setTimeout", "URL", "fetch", "process"])
    assert.match(playwrightErrorHint("browser_run_code_unsafe", `ReferenceError: ${g} is not defined`, QA), /only `page`/);
  // A page script's own missing variable is not the sandbox.
  assert.equal(playwrightErrorHint("browser_run_code_unsafe", "ReferenceError: myVar is not defined", QA), null);
  assert.equal(playwrightErrorHint("browser_evaluate", "ReferenceError: require is not defined", QA), null);
});

test("playwrightErrorHint: allowed roots and missing files name the working folder", () => {
  assert.match(playwrightErrorHint("browser_take_screenshot", "Error: File access denied: C:\\Temp\\a.png is outside allowed roots. Allowed roots: x", QA),
    /inside \/p or \/p\/\.playguard\/\.qa.*OS temp dir is not.*resolved against \/p\./);
  assert.match(playwrightErrorHint("browser_run_code_unsafe", "Error: ENOENT: no such file or directory, open 'x.js'", QA), /resolved against \/p \(not \/p\/\.playguard\/\.qa\)/);
});

test("playwrightErrorHint: file chooser, dialogs, a shared profile; unknown errors get nothing", () => {
  assert.match(playwrightErrorHint("browser_file_upload", 'Error: The tool "browser_file_upload" can only be used when there is related modal state present.', QA), /file chooser/);
  assert.match(playwrightErrorHint("browser_handle_dialog", "Protocol error (Page.handleJavaScriptDialog): No dialog is showing", QA), /nothing to do/);
  assert.match(playwrightErrorHint("browser_handle_dialog", "Error: Cannot accept dialog which is already handled!", QA), /nothing to do/);
  assert.match(playwrightErrorHint("browser_close", "Error: Browser is already in use for C:\\x, use --isolated to run multiple instances", QA), /--isolated to PLAYWRIGHT_MCP_ARGS/);
  assert.equal(playwrightErrorHint("browser_click", "TimeoutError: locator.click: Timeout 5000ms exceeded.", QA), null);
});

test("playwrightErrorHint: one message, the right hint per tool; only the error section is read", () => {
  const modal = (t) => `### Error\nError: The tool "${t}" can only be used when there is related modal state present.`;
  assert.match(playwrightErrorHint("browser_handle_dialog", modal("browser_handle_dialog"), QA), /No dialog is open/);
  assert.match(playwrightErrorHint("browser_file_upload", modal("browser_file_upload"), QA), /file chooser/);
  assert.equal(playwrightErrorHint("browser_click", "Error: ENOENT: no such file or directory, mkdir '/x'", QA), null);
  const withConsole = "### Error\nTimeoutError: page.waitForSelector: Timeout 5000ms exceeded.\n### Console\nReferenceError: process is not defined";
  assert.equal(playwrightErrorHint("browser_run_code_unsafe", withConsole, QA), null);
});

test("argsHint: required first, types shown, capped; only for validation errors", () => {
  const schema = { type: "object", properties: { conversationId: { type: "string" }, absoluteThemePath: { type: "string" }, files: { type: "array" }, n: { type: ["number", "null"] } }, required: ["absoluteThemePath", "files"] };
  const h = argsHint("validate_theme", "MCP error -32602: Input validation error: Invalid arguments for tool validate_theme", schema);
  assert.equal(h, "[PlayGuard] validate_theme takes: absoluteThemePath (string, required), files (array, required), conversationId (string), n (number|null).");
  assert.equal(argsHint("validate_theme", "Theme has 3 errors", schema), null);
  assert.equal(argsHint("x", "Input validation error", undefined), null);
  const many = { properties: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`p${i}`, { type: "string" }])) };
  assert.match(argsHint("x", "Invalid arguments for tool x", many), /, \+3 more\.$/);
});

test("figmaRetryAfter / figmaRateLimitHint", () => {
  assert.equal(figmaRetryAfter("Error fetching file: Figma API rate limit hit (429). Retry after 3 seconds. See https://x"), 3);
  assert.equal(figmaRetryAfter("Figma API rate limit hit (429). Retry after 399968 seconds. Your starter plan has limited API access."), 399968);
  assert.equal(figmaRetryAfter("Fetch failed with status 502: Bad Gateway"), null);
  assert.match(figmaRateLimitHint(399968), /about 111 h/);
  assert.match(figmaRateLimitHint(600), /about 10 min/);
  assert.match(figmaRateLimitHint(30), /30 s/);
});

test("readCodeFile: relative to the working folder, absolute as given, null when unreadable", () => {
  const dir = mkdtempSync(join(tmpdir(), "pg-hints-"));
  writeFileSync(join(dir, "s.js"), "async (page) => 1");
  assert.equal(readCodeFile("s.js", dir), "async (page) => 1");
  assert.equal(readCodeFile(join(dir, "s.js"), "/elsewhere"), "async (page) => 1");
  assert.equal(readCodeFile("nope.js", dir), null);
  assert.equal(readCodeFile(dir, "/"), null, "a directory is not a file");
});
