import type {
  BeforeAgentStartEvent,
  BeforeAgentStartEventResult,
  ExtensionAPI,
  ExtensionContext,
} from "@oh-my-pi/pi-coding-agent";
import {
  EMPTY_WATERMARK,
  UploadQueue,
  advanceWatermark,
  extractMessages,
  toInputs,
  uploadBatches,
} from "./capture.js";
import type { CaptureWatermark } from "./capture.js";
import { registerCommands } from "./commands.js";
import { errorMessage, withTimeout } from "./honcho.js";
import { TURN_MESSAGE_TYPE, formatSection, recallForTurn, shouldSkipPrompt } from "./memory.js";
import { HonchoRuntime } from "./runtime.js";
import { TURN_BUDGET_MS } from "./settings.js";
import { registerTools } from "./tools.js";
import { PendingTurn } from "./ui/pending.js";
import { registerRenderers } from "./ui/renderers.js";

const recallLabel = (mode: "chat" | "context"): string =>
  mode === "chat" ? "checking memory" : "loading context";

/**
 * Seeds the capture watermark from the restored branch, so a resume/switch captures only messages
 * created since (a re-parsed history becomes fresh objects). See {@link advanceWatermark} for why
 * the count-at-boundary matters.
 */
const branchWatermark = (ctx: ExtensionContext): CaptureWatermark => {
  let through = 0;
  let atThrough = 0;
  try {
    for (const entry of ctx.sessionManager.getBranch()) {
      let ts: number | undefined;
      if (entry.type === "message") {
        const message = entry.message;
        if ("timestamp" in message && typeof message.timestamp === "number") {
          ts = message.timestamp;
        }
      }
      if (ts === undefined) {
        const parsed = Date.parse(entry.timestamp);
        ts = Number.isNaN(parsed) ? undefined : parsed;
      }
      if (ts === undefined) {
        continue;
      }
      if (ts > through) {
        through = ts;
        atThrough = 1;
      } else if (ts === through) {
        atThrough += 1;
      }
    }
  } catch {
    // Stale ctx after a session replacement; EMPTY_WATERMARK keeps capture working.
  }
  return { through, atThrough };
};

export default function honcho(pi: ExtensionAPI): void {
  const runtime = new HonchoRuntime(pi);
  const uploads = new UploadQueue((error) => {
    runtime.lastError = `saving messages failed: ${errorMessage(error)}`;
  });
  const pending = new PendingTurn();

  registerRenderers(pi);
  registerTools(pi, runtime);
  registerCommands(pi, runtime);

  // The text as typed, before omp expands prompt templates
  let typed: string | undefined;
  // This run's prompt as omp expanded it, paired with what the user typed
  let turn: { expanded: string; typed: string } | undefined;
  // Capture dedup watermark; advanced monotonically per agent_end and re-seeded on session change.
  let watermark: CaptureWatermark = EMPTY_WATERMARK;

  const seedWatermark = (ctx: ExtensionContext): void => {
    watermark = branchWatermark(ctx);
  };

  pi.on("input", (event) => {
    pending.clear();
    // omp emits `input` only for genuine interactive/rpc submissions; programmatic sends
    // (`sendUserMessage`) do not, and agent/system-injected turns are filtered at capture time by
    // their message `attribution`/`synthetic` flags (see extractMessages), not here.
    typed = event.text;
  });

  pi.on("session_start", (_event, ctx) => {
    seedWatermark(ctx);
    runtime.start(ctx);
  });

  // omp fires `session_start` once at runtime init; switching sessions (new/resume/fork) reuses the
  // same extension binding and only emits `session_switch`, so re-seed there to avoid re-uploading
  // the switched-in session's existing history.
  pi.on("session_switch", (_event, ctx) => {
    seedWatermark(ctx);
  });

  pi.on("before_agent_start", async (event, ctx) => {
    // A revived parked subagent fires this once with an empty prompt and its result discarded.
    if (event.reason === "revive") {
      return;
    }
    // omp has no `model_select` event; keep telemetry current from the live session model.
    runtime.setModel(ctx.model?.id);
    const typedText = typed;
    typed = undefined;
    turn = {
      expanded: event.prompt,
      typed: typedText ?? event.prompt,
    };
    if (runtime.phase === "off" || runtime.phase === "signed-out" || runtime.phase === "error") {
      return;
    }
    const { perTurn } = runtime.settings.injection;
    const query = turn.typed;
    const skip = perTurn === "off" || shouldSkipPrompt(query);
    const recall = skip ? undefined : recallLabel(perTurn);
    pending.show(runtime.ctx, event.prompt, recall ?? "loading memory");
    try {
      return await prepareTurn(event, query, recall);
    } finally {
      pending.settle();
    }
  });

  /** Injects the session-start section and, when `recall` names a label, per-turn memory. */
  const prepareTurn = async (
    event: BeforeAgentStartEvent,
    query: string,
    recall: string | undefined,
  ): Promise<BeforeAgentStartEventResult | undefined> => {
    const deadline = Date.now() + TURN_BUDGET_MS;
    const remaining = () => Math.max(0, deadline - Date.now());

    const connection = await runtime.ready(remaining());
    if (!connection) {
      return;
    }
    // omp replaces the whole system prompt (no keyed sections); rebuild off the current base each
    // turn so the tool hints follow /honcho config and nothing accumulates across turns.
    let systemPrompt: string[] | undefined;
    const startup = await runtime.startupReady(Math.min(remaining(), 10_000));
    if (startup && (startup.peerCard.length || startup.summary)) {
      const section = formatSection(startup, {
        peer: runtime.settings.peerName,
        session: connection.sessionName,
        tools: runtime.settings.tools,
      });
      systemPrompt = [...event.systemPrompt, section];
    }

    if (!recall) {
      return systemPrompt ? { systemPrompt } : undefined;
    }
    try {
      const result = await runtime.footer.working(recall, () =>
        withTimeout(
          runtime.call(
            (c) =>
              recallForTurn(
                { userPeer: c.userPeer, dialecticPeer: c.dialecticPeer },
                runtime.settings,
                query,
              ),
            {
              quiet: true,
            },
          ),
          remaining(),
        ),
      );
      if (!result) {
        return systemPrompt ? { systemPrompt } : undefined;
      }
      return {
        ...(systemPrompt ? { systemPrompt } : {}),
        message: {
          customType: TURN_MESSAGE_TYPE,
          content: result.content,
          display: runtime.settings.injection.showPerTurn,
          details: result.details,
        },
      };
    } catch (error) {
      const timedOut = (error as Error)?.name === "TurnTimeoutError";
      runtime.safe(() =>
        runtime.ctx?.ui.notify(
          timedOut
            ? `honcho: memory check timed out after ${TURN_BUDGET_MS / 1000}s; continuing without it`
            : `honcho: memory check failed (${errorMessage(error)}); continuing without it`,
          "warning",
        ),
      );
      return systemPrompt ? { systemPrompt } : undefined;
    }
  };

  pi.on("message_start", (event) => {
    if (event.message.role === "user") {
      pending.clear();
    }
  });

  pi.on("agent_end", (event) => {
    pending.clear();
    const prompt = turn;
    turn = undefined;
    const { phase, settings } = runtime;
    if (
      !settings.enabled ||
      !settings.saveMessages ||
      phase === "off" ||
      phase === "signed-out" ||
      phase === "error"
    ) {
      return;
    }
    // omp delivers the full active context on every loop end; capture only what the watermark has
    // not seen (including a successor sharing the watermark's millisecond) and advance it.
    const advanced = advanceWatermark(event.messages, watermark);
    watermark = advanced.watermark;
    const messages = extractMessages(advanced.fresh, prompt);
    if (!messages.length) {
      return;
    }
    const meta = { source: "omp", omp_session: runtime.ctx?.sessionManager.getSessionId() ?? "" };
    uploads.enqueue(() =>
      runtime.call(async (c) => {
        await uploadBatches(c.session, toInputs(c, messages, meta));
      }),
    );
  });

  pi.on("session_before_compact", async () => {
    await uploads.flush();
  });

  // Normal quits (/exit, Ctrl+D, session-selector quit) emit this cancellable gate and await it
  // with a far larger budget than `session_shutdown`'s 2s, so drain queued Honcho writes here
  // before the process can exit. Forced closes (print/RPC/SDK/signals) skip this and fall through
  // to the best-effort flush below.
  pi.on("session_before_shutdown", async () => {
    await uploads.flush();
  });

  pi.on("session_shutdown", async () => {
    pending.clear();
    // Best effort for forced closes; bounded well under omp's 2s shutdown budget so the handler
    // settles instead of being cut off mid-await.
    await uploads.flush(1_500);
    runtime.dispose();
  });
}
