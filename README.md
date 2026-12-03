# omp-honcho

Persistent memory for [omp](https://omp.sh) using [Honcho](https://honcho.dev) — a port of
[`@honcho-ai/pi-honcho`](https://github.com/plastic-labs/pi-honcho) (the official pi extension) to
omp's extension API.

**See [PORTING.md](./PORTING.md)** for what changed from the pi original, install/run instructions,
verification, and test status. Quick start:

```bash
omp --extension /path/to/omp-honcho/extensions/index.ts   # or: omp plugin link /path/to/omp-honcho
```

The behavior, commands, and configuration below are adapted from the upstream pi README. Install
and run commands are for omp; the config uses the shared `hosts.pi` block, so sign-in and memory
are shared with pi and the honcho CLI (see [PORTING.md](./PORTING.md) for why).

## How it works

Honcho learns from your omp conversations and brings that context back:

- **Session start**: your peer card and the session summary are added to the system prompt. A collapsible `◆ honcho` entry shows what was loaded.
- **Each turn**: before omp answers, Honcho is asked about your message (`chat`, the default) or returns the most relevant conclusions (`context`). The answer is added under your message, also as a collapsible `◆ honcho` entry.
- **Saving**: your messages and omp's replies are saved to Honcho after every run.
- **Tools**: `honcho_chat` asks Honcho 1-5 questions in parallel, each with its own reasoning level. `honcho_search` searches past messages and saved conclusions.

The footer shows the connection state: `● honcho  aakash@pi · aakash-demo · 1,284 conclusions`.

## Install

Link the checkout as an omp plugin (picks up the `omp.extensions` manifest):

```bash
omp plugin link /path/to/omp-honcho
```

Or load it for a single run without installing:

```bash
omp --extension /path/to/omp-honcho/extensions/index.ts
```

Then start omp and run `/honcho login`.

## Sign in

Run `/honcho login` inside omp and pick a method:

- **Browser**: approve in your browser and omp receives the callback on `127.0.0.1`. Over SSH or inside a container, press `p` and paste the URL the browser was redirected to.
- **Device code**: for SSH and headless machines. Enter the code on any device.
- **API key**: paste a key from your Honcho dashboard. It is checked before it is saved.

Browser and device sign-in are offered when the endpoint serves OAuth metadata (Honcho's managed service does). Self-hosted Honcho uses API keys.

Credentials live in `~/.honcho/config.json`, shared with other Honcho tools:

| Login             | Saved as          | Shared with    |
| ----------------- | ----------------- | -------------- |
| Browser or device | root `oauth`      | the honcho CLI |
| API key           | `hosts.pi.apiKey` | pi only        |

`HONCHO_API_KEY` in your environment takes precedence over any saved login. When nothing host-specific is saved, omp uses a root `apiKey` written by another tool.

## Commands

| Command                                | What it does                                                                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `/honcho`                              | Status: connection, account, workspace, peers, session, memory counts, queue, injection settings                                   |
| `/honcho login [browser\|device\|key]` | Sign in                                                                                                                            |
| `/honcho logout`                       | Sign out. Revoking the shared OAuth sign-in asks first because it also signs out the honcho CLI. A root `apiKey` is never removed. |
| `/honcho config`                       | Settings. Every change is saved immediately.                                                                                       |
| `/honcho on`, `/honcho off`            | Turn Honcho on or off (writes the shared `hosts.pi.enabled`). While off, nothing is injected or saved.                            |

Press `ctrl+o` to expand or collapse the `◆ honcho` entries and tool results.

## Configuration

`/honcho config` edits `~/.honcho/config.json`. Settings marked "shared" apply to every Honcho harness; "pi only" settings live under `hosts.pi`. This port reads and writes that same `hosts.pi` block, so those settings (and the default agent peer `pi`) are shared with pi — one continuous memory across both. See [PORTING.md](./PORTING.md).

| Setting                   | Key                                                          | Scope   | Default                       |
| ------------------------- | ------------------------------------------------------------ | ------- | ----------------------------- |
| Honcho on/off             | `hosts.pi.enabled`                                           | pi only | `true`                        |
| Endpoint                  | `environmentUrl`, `endpoint.baseUrl`                         | shared  | `https://api.honcho.dev`      |
| Workspace                 | `hosts.pi.workspace`                                         | pi only | `pi`                          |
| Your peer                 | `peerName`                                                   | shared  | `$USER`                       |
| Agent peer                | `hosts.pi.aiPeer`                                            | pi only | `pi`                          |
| Session mapping           | `hosts.pi.sessionStrategy`                                   | pi only | `per-directory`               |
| Session start             | `hosts.pi.injection.sessionStart`                            | pi only | `["summary", "peerCard"]`     |
| Each turn                 | `hosts.pi.injection.perTurn`                                 | pi only | `["dialectic"]` (chat)        |
| Reasoning (chat)          | `hosts.pi.injection.dialecticReasoning`                      | pi only | `medium`                      |
| Chat prompt               | `hosts.pi.injection.dialecticTemplate`                       | pi only | built-in template             |
| Max conclusions (context) | `hosts.pi.injection.maxConclusions`                          | pi only | `15`                          |
| Show in chat              | `hosts.pi.injection.showInChat`                              | pi only | `["sessionStart", "perTurn"]` |
| Tools                     | `hosts.pi.tools.honcho_chat`, `hosts.pi.tools.honcho_search` | pi only | `true`                        |
| Save messages             | `hosts.pi.saveMessages`                                      | pi only | `true`                        |

`perTurn` uses the Claude Code plugin's names: `["dialectic"]` is chat, `["userContext"]` is context, `[]` is off.

Session mapping:

- `per-directory`: one session per directory, named `<peer>-<folder>` like the Claude Code plugin, so a repo maps to the same session name in both. Linked git worktrees share the main checkout's session. The root `sessions` map (`{"/abs/path": "name"}`) overrides the name.
- `git-branch`: one session per branch, `<peer>-<folder>-<branch>`.
- `chat-instance`: one session per omp session.

The per-turn memory check waits at most 30 seconds, then the turn continues without it.

### Environment variables

Environment variables win over the config file. `/honcho config` names the variable when one is shadowing a saved value.

| Variable                                           | Overrides            |
| -------------------------------------------------- | -------------------- |
| `HONCHO_API_KEY`                                   | the saved login      |
| `HONCHO_BASE_URL`, `HONCHO_URL`, `HONCHO_ENDPOINT` | endpoint             |
| `HONCHO_WORKSPACE`, `HONCHO_WORKSPACE_ID`          | workspace            |
| `HONCHO_PEER_NAME`                                 | your peer            |
| `HONCHO_AI_PEER`                                   | agent peer           |
| `HONCHO_SESSION_STRATEGY`                          | session mapping      |
| `HONCHO_ENABLED=false`                             | turns Honcho off     |
| `HONCHO_CONFIG_PATH`                               | config file location |

## Trying a local checkout

Load only the checkout, without your installed extensions, and keep its config separate from your real one:

```bash
npm install
HONCHO_CONFIG_PATH=/tmp/omp-honcho/config.json omp --no-extensions --extension .
```

`--no-extensions` skips discovered and configured extensions; the explicit `--extension` path still loads.

## Contributing

This is a port of the upstream pi extension; see [PORTING.md](./PORTING.md) for the host-binding
details and the [upstream project](https://github.com/plastic-labs/pi-honcho) for Honcho behavior.
Issues and pull requests are welcome.

## Credits

pi-honcho started as [pi-honcho-memory](https://github.com/agneym/pi-honcho-memory) by [Agney Menon](https://github.com/agneym). Thanks to Agney for the original extension.

## License

[MIT](LICENSE)
