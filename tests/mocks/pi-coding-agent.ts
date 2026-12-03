// Test-time stand-in for the `@oh-my-pi/pi-coding-agent` barrel. The real barrel evaluates the
// whole omp SDK — including `@oh-my-pi/pi-natives`, whose loader needs the Bun runtime and fails
// under Node/vitest. In production the extension runs inside the Bun-compiled omp binary, so the
// real barrel is used (verified by an end-to-end `omp --extension` run). The ported source only
// pulls three runtime values from the barrel; everything else is `import type` (erased at runtime).
// This mock provides those values deterministically so logic/render tests run under Node.

export const VERSION = "19.4.1-test";

const EXPAND_KEYS: Record<string, string[]> = {
  "app.tools.expand": ["ctrl+o"],
};

/** Minimal stand-in for omp's KeybindingsManager covering what the extension calls at runtime. */
export const getKeybindings = () => ({
  keysFor(action: string): string[] {
    return EXPAND_KEYS[action] ?? [];
  },
  matches(event: { id?: string }, action: string): boolean {
    return (EXPAND_KEYS[action] ?? []).includes(event.id ?? "");
  },
  matchesId(id: string, action: string): boolean {
    return (EXPAND_KEYS[action] ?? []).includes(id);
  },
});

/** Identity key formatting so render assertions are platform-independent (`ctrl+o`, not `⌃O`). */
export const formatKeyHint = (key: string): string => key;
export const formatKeyHints = (keys: string | readonly string[]): string =>
  (Array.isArray(keys) ? keys : [keys]).join("/");
