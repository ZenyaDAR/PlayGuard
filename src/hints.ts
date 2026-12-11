// One-line hints appended to upstream errors whose own text does not say what to do next,
// plus the small parsers the error paths need. Pure except readCodeFile (one bounded read).
// The patterns come from the 0.10.x call logs: each one repeated across many sessions.
import { readFileSync, statSync } from "fs";
import { resolve, isAbsolute } from "path";

// Where Playwright MCP reads and writes files: `qa` is its --output-dir (where it saves on
// its own), `cwd` its working folder — PlayGuard's, the project in a normal client setup.
// A relative `filename` from the agent is resolved against `cwd`, not `qa`, and only paths
// inside one of the two are allowed.
export type PwDirs = { qa: string; cwd: string };

// Tools that take a file path from the agent (`filename` / `paths`).
const FILE_TOOLS = ["browser_run_code_unsafe", "browser_take_screenshot", "browser_file_upload", "browser_evaluate", "browser_snapshot"];

// Playwright MCP errors → the next step. The third element limits an entry to some tools:
// one message can mean different things (every modal-state tool shares "can only be used
// when there is related modal state").
const PW_ERROR_HINTS: [RegExp, (d: PwDirs) => string, string[]?][] = [
  // run_code evaluates the function in a bare vm context that holds only `page`
  // (`console` exists there but prints nowhere).
  [/\b(?:require|setTimeout|setInterval|clearTimeout|URL|URLSearchParams|fetch|process|Buffer|module|exports|__dirname)\b is not defined/,
    () => "browser_run_code_unsafe runs in a sandbox that has only `page`: no require, timers, fetch, URL or process. " +
      "Pause with page.waitForTimeout(ms), use browser APIs inside page.evaluate(() => …), make HTTP calls with page.request.get(url), " +
      "and return values instead of logging them.",
    ["browser_run_code_unsafe"]],
  [/is outside allowed roots/,
    (d) => `Only files inside ${d.cwd} or ${d.qa} are allowed — the OS temp dir is not. Save or copy the file inside one of them; ` +
      `a relative filename is resolved against ${d.cwd}.`],
  [/ENOENT: no such file or directory/,
    (d) => `A relative filename is resolved against ${d.cwd} (not ${d.qa}). Pass the path relative to it, or an absolute one, ` +
      "and check that the file (or the folder it is written to) exists.",
    FILE_TOOLS],
  [/can only be used when there is related modal state/,
    () => "Click the file input (or the button that opens the file chooser) first; browser_file_upload works only while that chooser is open.",
    ["browser_file_upload"]],
  [/No dialog is showing|dialog which is already handled|can only be used when there is related modal state/,
    () => "No dialog is open any more — it was already handled or closed, so there is nothing to do. " +
      "A dialog shows up under \"Modal state\" in the response of the action that opened it.",
    ["browser_handle_dialog"]],
  [/Browser is already in use for .*--isolated/,
    () => "Another session is using this browser profile. Close that session, or add --isolated to PLAYWRIGHT_MCP_ARGS " +
      "(a fresh profile per session; logins are not kept)."],
];

// Only the error itself: an error response can carry a page snapshot or console lines whose
// text (a site's own "process is not defined") must not trigger a hint.
export function errorSection(text: string): string {
  const i = text.indexOf("### Error");
  if (i < 0) return text;
  const next = text.indexOf("\n### ", i + 1);
  return next < 0 ? text.slice(i) : text.slice(i, next);
}

export function playwrightErrorHint(tool: string, errorText: string, dirs: PwDirs): string | null {
  const err = errorSection(errorText);
  const hit = PW_ERROR_HINTS.find(([re, , only]) => (!only || only.includes(tool)) && re.test(err));
  return hit ? `[PlayGuard] ${hit[1](dirs)}` : null;
}

type Schema = { properties?: Record<string, { type?: unknown }>; required?: string[] } | undefined;
const MAX_PARAMS = 12;

// An argument-validation error lists what was wrong, not what the tool takes. Spell the
// parameters out from the tool's own schema so the retry gets them right.
export function argsHint(tool: string, errorText: string, schema: Schema): string | null {
  if (!/Input validation error|Invalid arguments for tool/i.test(errorSection(errorText))) return null;
  const props = Object.entries(schema?.properties ?? {});
  if (!props.length) return null;
  const req = new Set(schema?.required ?? []);
  // Required first: those are the ones a failed call usually missed.
  props.sort(([a], [b]) => Number(req.has(b)) - Number(req.has(a)));
  const fmt = ([k, v]: [string, { type?: unknown }]) => {
    const t = Array.isArray(v?.type) ? v.type.join("|") : typeof v?.type === "string" ? v.type : "any";
    return `${k} (${t}${req.has(k) ? ", required" : ""})`;
  };
  const more = props.length > MAX_PARAMS ? `, +${props.length - MAX_PARAMS} more` : "";
  return `[PlayGuard] ${tool} takes: ${props.slice(0, MAX_PARAMS).map(fmt).join(", ")}${more}.`;
}

// Framelink passes Figma's 429 on as text: "Figma API rate limit hit (429). Retry after N seconds."
export function figmaRetryAfter(errorText: string): number | null {
  const m = /rate limit hit[\s\S]*?Retry after (\d+) seconds?/i.exec(errorText);
  return m ? parseInt(m[1], 10) : null;
}

export function figmaRateLimitHint(seconds: number): string {
  const wait = seconds >= 7200 ? `about ${Math.round(seconds / 3600)} h` : seconds >= 120 ? `about ${Math.round(seconds / 60)} min` : `${seconds} s`;
  return `[PlayGuard] Figma's API limit is used up for ${wait} (Figma's own limit for this plan) — repeating the call will fail the same way. ` +
    "Work from the Figma data already fetched, or switch to the official desktop server (FIGMA_MCP_URL).";
}

// The source behind run_code's `filename`, for the call log only (length/hash, never the
// text). Resolved the way Playwright does: relative to its working folder. null = unreadable.
const MAX_CODE_FILE = 1_000_000;
export function readCodeFile(filename: string, cwd: string): string | null {
  try {
    const p = isAbsolute(filename) ? filename : resolve(cwd, filename);
    // A FIFO or device (/dev/stdin, /dev/zero) reports size 0 and would block or never end.
    const st = statSync(p);
    if (!st.isFile() || st.size > MAX_CODE_FILE) return null;
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
}
