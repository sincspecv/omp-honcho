# Porting pi-honcho → omp

This package is a port of [`@honcho-ai/pi-honcho`](https://github.com/plastic-labs/pi-honcho)
(the official Honcho persistent-memory extension for the **pi** coding agent) to **omp**
(`@oh-my-pi/pi-coding-agent` 19.4.x). All Honcho behavior — sign-in, session mapping, startup
memory, per-turn recall, message capture, the `honcho_chat` / `honcho_search` tools, `/honcho`
commands, and the shared `~/.honcho/config.json` — is preserved. Only the host-binding layer
changed, because omp's extension API and TUI differ from pi's.

## Install / run

```sh
omp --extension /path/to/omp-honcho/extensions/index.ts        # one-off
# or link as a plugin (package.json declares omp.extensions):
omp plugin link /path/to/omp-honcho
```

Then `/honcho login` (browser / device code / API key) and `/honcho` for status.

## Verification

- `npm run typecheck` — clean against the **real** `@oh-my-pi/pi-coding-agent` + `@oh-my-pi/pi-tui`
  19.4.1 type surfaces.
- `npm test` — 301 tests pass (10 files): capture, config-file, credentials, memory, oauth,
  session-name, settings, status-footer, status-panel, runtime.
- Loaded and ran a real turn under `omp --extension ./extensions/index.ts` (session_start →
  before_agent_start recall → agent_end capture → clean shutdown), no handler errors.

## What changed (host binding)

| Area | pi | omp |
| --- | --- | --- |
| Host package | `@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui` | `@oh-my-pi/pi-coding-agent`, `@oh-my-pi/pi-tui` |
| TUI widgets | pi-tui `Component` classes (`Text`, `Container`, `Input`) | omp rows objects `{ render(width), handleInput(data), dispose() }` (`ExtensionRows`) |
| Text/width utils | `truncateToWidth`, `visibleWidth`, `wrapTextWithAnsi`, `sliceByColumn`, `hyperlink` (pi-tui root) | `truncate`, `visibleWidth`, `wrap`, `sliceColumns` (`@oh-my-pi/pi-tui/text/width`), `hyperlink` (`…/text/osc`) |
| Panels (start / status / login) | `appendEntry` + `registerEntryRenderer` | `sendMessage({ display, excludeFromContext, details })` + `registerMessageRenderer` (omp has no entry renderer; custom *messages* render, custom *entries* do not) |
| System-prompt section | `event.systemPromptOptions.sections[NAME] = …` | return `{ systemPrompt: [...event.systemPrompt, section] }` from `before_agent_start` (omp replaces the whole prompt; no keyed sections) |
| Model changes | `model_select` event | no such event — model read from `ctx.model` in `before_agent_start` |
| Input event | `event.streamingBehavior` + `source:"extension"` | omp `InputEvent` has neither and fires only for genuine interactive/rpc submissions; `typed` is set on every submission, and agent/system-injected turns are filtered at capture time by the message's own `attribution:"agent"` / `synthetic` flags (not by `input.source`) |
| Message capture | `agent_end.messages` was **turn-scoped** | omp gives the **full active context** every loop end (and re-parses objects on resume/switch) → `index.ts` dedups with a watermark (`{through, atThrough}`) seeded from the restored branch at `session_start`/`session_switch`. `advanceWatermark` (in `capture.ts`, unit-tested) keeps messages strictly newer **plus** any sharing the watermark's exact millisecond beyond the already-seen count, so a same-ms successor is never dropped and history is never re-uploaded |
| Tool definitions | `defineTool` + TypeBox (`typebox` pkg), `promptSnippet`/`promptGuidelines`/`constrainedSampling`/`annotations` | `registerTool` + `ToolDefinition`; schemas via omp's `legacy-typebox` shim (`@oh-my-pi/pi-coding-agent/extensibility/legacy-typebox`); pi-only fields dropped, `approval: "read"` maps the read-only hint |
| Tool render hooks | `renderCall(args, theme, ctx)` with shared `ctx.state` | `renderCall(args, options, theme)` — omp passes `{expanded,isPartial,spinnerFrame}` and no shared state; the chat "x/y done" call-line progress is dropped (the partial **result** still shows per-question status) |
| Key handling in views | `getKeybindings().matches(data, action)`, `matchesKey`, `decodeKittyPrintable`, pi-tui `Input` | `decodeInput` (`@oh-my-pi/pi-tui/driver/input/decoder`) → `KeyEvent`s matched via `KeybindingsManager.matches`; new `ui/keys.ts` helpers and a small `ui/line-input.ts` editor replace pi-tui `Input` |
| Expand-key hint | `keyText("app.tools.expand")` | `formatKeyHint(getKeybindings().keysFor("app.tools.expand")[0])` |
| Clipboard | `copyToClipboard` (root) | `@oh-my-pi/pi-coding-agent/utils/clipboard` (not root-exported) |
| Skill-block collapse | `parseSkillBlock` on the expanded user message | omp renders a skill as a `skill-prompt` **custom** message (role `custom`), which `extractMessages` already skips; the parser is inlined in `capture.ts` and is a no-op on omp text |
| Timers | raw `setInterval` | unchanged where contained; the pending-widget and login-view timers are wrapped and cleared on `dispose()` |

## Identity / config decisions

- **Telemetry** (`X-Honcho-Host` / `X-Honcho-Plugin`): `host: "omp"`, `plugin: "omp-honcho"`,
  `hostVersion` = omp's `VERSION`. Accurately identifies the running harness.
- **Config host block**: kept at `hosts.pi` (`HOST = "pi"` in `config-file.ts`), so omp **shares**
  one `~/.honcho/config.json` — sign-in (root `oauth`), workspace, peer, and host settings — with
  pi and the honcho CLI. This is Honcho's cross-harness model and matches the prior omp-local copy.
  Consequently the config/status panels label host-scoped values `pi only` (the shared host block)
  and the default agent peer is `pi`, so messages from pi and omp land on one peer in one
  per-directory session. To give omp an **independent** block instead, change `HOST` to `"omp"`
  (and, optionally, `DEFAULT_AI_PEER` and the `"pi only"` scope label) — sign-in stays shared
  either way because the OAuth grant lives at the config root.

## Host-lifecycle hardening (omp-specific)

- **Upload flush on quit**: omp gives `session_shutdown` handlers only a ~2s budget, but the upload
  queue can take longer. Queued Honcho writes are drained on `session_before_shutdown` (the
  cancellable pre-quit gate that omp awaits with a much larger budget) for normal quits;
  `session_shutdown` keeps a bounded best-effort flush (1.5s) for forced closes (print/RPC/SDK/
  signals), which never emit the pre-shutdown gate.
- **Tool activation**: omp's `setActiveTools()` is async; `runtime.syncTools()` attaches a `.catch`
  so a rejected toggle cannot surface as an unhandled rejection (which omp treats as fatal). The
  next `syncTools` retries from live state.
- **Secret entry**: the dialog-based `plainLogin` API-key prompt passes `{ secret: true }` so the
  key is masked (the custom TUI path already masks via `MaskedInput`).

## Tests

The 10 portable suites run under Node/vitest via `npm test`. They cover the harness-independent
logic: capture/chunking/upload queue, config file read/write/lock, credential resolution + OAuth
refresh, recall/formatting, session-name derivation, settings resolution, the status/footer
renderers, and the full `HonchoRuntime` connect/refresh/reconnect state machine (against a mock
Honcho server).

`tests/setup.ts` shims the few `Bun` globals the host packages touch at import time, and
`tests/mocks/` stand in for the host barrel and clipboard (which otherwise evaluate Bun-only
native modules). Production uses the real host modules (verified by the end-to-end run above).

**Excluded from `npm test`** (see `vitest.config.ts`): `renderers`, `tools`, `login`, `login-flow`,
`config-overlay`, and `integration/**`. These exercise the ported render/TUI/session surface, which
needs the **Bun-native** omp host — `@oh-my-pi/pi-tui/text/width` loads `@oh-my-pi/pi-natives` (a
Bun-compiled addon whose loader reads `import.meta.dir`), the login/config views drive omp's
decoded-`KeyEvent` input model, and the integration suite drives pi's `AgentSession` harness that
omp does not expose. They are kept in-tree for reference but do not run under Node/vitest; porting
them to green requires an omp-native (Bun) test harness. The render/layout code they cover is
type-checked and exercised at runtime by the end-to-end run, but is not assertion-tested here.
