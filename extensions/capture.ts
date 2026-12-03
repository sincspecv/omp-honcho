import type { Peer, Session } from "@honcho-ai/sdk";

/**
 * The pi `<skill name="…" location="…">…</skill>\n\n<user message>` block, ported verbatim from
 * upstream pi. omp represents an invoked skill as a `skill-prompt` custom message (role "custom"),
 * which {@link extractMessages} already skips, so this never matches omp text; the collapse is kept
 * for fidelity and in case a `<skill>` block ever reaches a captured user message.
 */
interface ParsedSkillBlock {
  name: string;
  location: string;
  content: string;
  userMessage: string | undefined;
}

const parseSkillBlock = (text: string): ParsedSkillBlock | null => {
  const match = text.match(
    /^<skill name="([^"]+)" location="([^"]+)">\n([\s\S]*?)\n<\/skill>(?:\n\n([\s\S]+))?$/,
  );
  if (!match) {
    return null;
  }
  return {
    name: match[1] ?? "",
    location: match[2] ?? "",
    content: match[3] ?? "",
    userMessage: match[4]?.trim() || undefined,
  };
};

export const MAX_CHUNK = 24_000;
const MAX_BATCH = 100;
const TRIVIAL_REPLY =
  /^(yes|no|ok|okay|sure|thanks|y|n|yep|nope|yeah|nah|continue|go ahead|do it|proceed)[.!]*$/i;

export interface CapturedMessage {
  role: "user" | "assistant";
  text: string;
  timestamp?: number;
}

interface ContentBlock {
  type?: string;
  text?: string;
}

const textOf = (content: unknown, opts: { images: boolean }): string => {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  const parts: string[] = [];
  for (const block of content as ContentBlock[]) {
    if (block?.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    } else if (opts.images && block?.type === "image") {
      parts.push("[image]");
    }
  }
  return parts.join("\n");
};

/** The run's prompt as omp expanded it, and what the user actually typed. */
export interface TypedPrompt {
  expanded: string;
  typed: string;
}

/** `/skill:name args` for an expanded skill block, so skill bodies aren't saved as the user's words. */
export const collapseSkillBlock = (text: string): string => {
  const skill = parseSkillBlock(text);
  if (!skill) {
    return text;
  }
  return skill.userMessage ? `/skill:${skill.name} ${skill.userMessage}` : `/skill:${skill.name}`;
};

/**
 * User and assistant text from one agent run; tool calls, thinking and omp's own injections are
 * dropped. System/agent-injected user turns (auto-continue, another extension's `sendUserMessage`
 * with `attribution: "agent"`) are skipped — omp marks these on the message itself, which is the
 * reliable signal (programmatic sends never fire the `input` event). The run's prompt is saved as
 * the user typed it, undoing omp's prompt-template expansion.
 */
export const extractMessages = (
  messages: readonly unknown[],
  prompt?: TypedPrompt,
): CapturedMessage[] => {
  const out: CapturedMessage[] = [];
  let promptSeen = false;
  for (const raw of messages) {
    const message = raw as {
      role?: string;
      content?: unknown;
      timestamp?: number;
      stopReason?: string;
      synthetic?: boolean;
      attribution?: string;
    };
    if (message.role === "user") {
      if (message.synthetic || message.attribution === "agent") {
        continue;
      }
      let text = textOf(message.content, { images: true }).trim();
      if (prompt && !promptSeen) {
        // A run starts with its prompt; later user messages are steers and follow-ups
        promptSeen = true;
        if (prompt.typed.trim() !== prompt.expanded.trim()) {
          text = text.replace(prompt.expanded.trim(), () => prompt.typed.trim());
        }
      }
      text = collapseSkillBlock(text);
      if (text) {
        out.push({ role: "user", text, timestamp: message.timestamp });
      }
    } else if (message.role === "assistant") {
      if (message.stopReason === "error" || message.stopReason === "aborted") {
        continue;
      }
      const text = textOf(message.content, { images: false }).trim();
      if (text) {
        out.push({ role: "assistant", text, timestamp: message.timestamp });
      }
    }
  }
  return out;
};

/**
 * Capture dedup state: the largest message timestamp uploaded so far, and how many messages share
 * that exact millisecond. omp hands `agent_end` the whole active context every loop end, so capture
 * must recognize what it already saved. Timestamps are only millisecond-resolution and collide, so
 * a bare `timestamp > watermark` test would silently drop a later message that lands in the same
 * millisecond as the watermark; the count-at-boundary distinguishes them by their stable append
 * order.
 */
export interface CaptureWatermark {
  through: number;
  atThrough: number;
}

export const EMPTY_WATERMARK: CaptureWatermark = { through: 0, atThrough: 0 };

/**
 * Splits the full active context into the messages not yet captured (`fresh`) and the advanced
 * watermark. `fresh` keeps messages strictly newer than the watermark plus any at the watermark's
 * exact millisecond beyond the `atThrough` already-seen count. The watermark then moves to the
 * newest timestamp and its total count, monotonically (a compaction that lowers the newest never
 * moves it back, so removed-then-unseen messages cannot be re-captured).
 */
export const advanceWatermark = <T extends { timestamp?: number }>(
  messages: readonly T[],
  watermark: CaptureWatermark,
): { fresh: T[]; watermark: CaptureWatermark } => {
  const fresh: T[] = [];
  let boundaryIndex = 0;
  for (const message of messages) {
    const ts = message.timestamp ?? 0;
    if (ts > watermark.through) {
      fresh.push(message);
    } else if (ts === watermark.through) {
      if (boundaryIndex >= watermark.atThrough) {
        fresh.push(message);
      }
      boundaryIndex += 1;
    }
  }
  let newest = 0;
  let newestCount = 0;
  for (const message of messages) {
    const ts = message.timestamp ?? 0;
    if (ts > newest) {
      newest = ts;
      newestCount = 1;
    } else if (ts === newest) {
      newestCount += 1;
    }
  }
  let { through, atThrough } = watermark;
  if (newest > through) {
    through = newest;
    atThrough = newestCount;
  } else if (newest === through && newestCount > atThrough) {
    atThrough = newestCount;
  }
  return { fresh, watermark: { through, atThrough } };
};

/** Splits at a newline, else a space, else hard; each part stays under the server's 25k limit. */
export const chunkText = (text: string, max = MAX_CHUNK): string[] => {
  if (text.length <= max) {
    return [text];
  }
  const budget = max - 16;
  const parts: string[] = [];
  let rest = text;
  while (rest.length > budget) {
    let cut = rest.lastIndexOf("\n", budget);
    if (cut < budget / 2) {
      cut = rest.lastIndexOf(" ", budget);
    }
    if (cut < budget / 2) {
      cut = budget;
    }
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\s+/, "");
  }
  if (rest) {
    parts.push(rest);
  }
  return parts.map((part, i) => `[Part ${i + 1}/${parts.length}] ${part}`);
};

export interface UploadTarget {
  session: Session;
  userPeer: Peer;
  aiPeer: Peer;
}

export const toInputs = (
  target: UploadTarget,
  messages: CapturedMessage[],
  meta: Record<string, string>,
) =>
  messages.flatMap((message) => {
    const peer = message.role === "user" ? target.userPeer : target.aiPeer;
    const trivial = message.role === "user" && TRIVIAL_REPLY.test(message.text);
    return chunkText(message.text).map((chunk) =>
      peer.message(chunk, {
        metadata: meta,
        createdAt: message.timestamp ? new Date(message.timestamp) : undefined,
        // One-word replies carry nothing for the deriver to reason about
        configuration: trivial ? { reasoning: { enabled: false } } : undefined,
      }),
    );
  });

/** Serializes uploads so batches land in order; failures are reported, never thrown. */
export class UploadQueue {
  private chain: Promise<void> = Promise.resolve();
  private pending = 0;

  constructor(private readonly onError: (error: unknown) => void) {}

  get busy(): boolean {
    return this.pending > 0;
  }

  enqueue(task: () => Promise<void>): void {
    this.pending += 1;
    this.chain = this.chain
      .then(task)
      .catch((error: unknown) => this.onError(error))
      .finally(() => {
        this.pending -= 1;
      });
  }

  /** Resolves once queued uploads finish, or after `ms`. */
  async flush(ms = 5_000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.chain,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
        timer.unref?.();
      }),
    ]);
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export const uploadBatches = async (
  session: Session,
  inputs: ReturnType<typeof toInputs>,
): Promise<void> => {
  for (let i = 0; i < inputs.length; i += MAX_BATCH) {
    await session.addMessages(inputs.slice(i, i + MAX_BATCH));
  }
};
