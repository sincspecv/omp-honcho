import type { ExtensionContext, ExtensionTheme as Theme } from "@oh-my-pi/pi-coding-agent";
import { fit } from "./render/layout.js";
import { FRAME_MS, SPINNER, formatSeconds } from "./status.js";

export const PENDING_WIDGET_KEY = "honcho-pending";

/** `◐ honcho  checking memory · 1.2s`. */
export const formatPendingLine = (
  label: string,
  elapsedMs: number,
  frame: number,
  width: number,
  theme: Theme,
  pad = 1,
): string => {
  const spinner = SPINNER[frame % SPINNER.length] ?? "◐";
  const line = `${" ".repeat(pad)}${theme.fg("accent", `${spinner} honcho`)}${theme.fg(
    "dim",
    `  ${label} · ${formatSeconds(elapsedMs)}`,
  )}`;
  return fit(line, width - pad);
};

/**
 * Shows a one-line prompt preview and a working spinner above the editor while `before_agent_start`
 * blocks, since omp renders the user message only once the turn actually starts. The widget is an
 * omp rows object repainted on a timer; the timer is contained and cleared on removal so a throw
 * cannot escape into the host.
 */
export class PendingTurn {
  private ctx: ExtensionContext | undefined;

  show(ctx: ExtensionContext | undefined, prompt: string, label: string): void {
    this.clear();
    if (!ctx || ctx.mode !== "tui" || !prompt.trim()) {
      return;
    }
    this.ctx = ctx;
    const preview = prompt.trim().split("\n")[0] ?? "";
    this.apply((ui) =>
      ui.setWidget(PENDING_WIDGET_KEY, (host, theme) => {
        const since = Date.now();
        let frame = 0;
        const timer = setInterval(() => {
          frame += 1;
          try {
            host.requestRender();
          } catch {
            // A stale host after a session replacement; dispose clears the timer.
          }
        }, FRAME_MS);
        timer.unref?.();
        return {
          render: (width: number): string[] => {
            const lines: string[] = [];
            if (preview) {
              lines.push(fit(`${theme.fg("dim", "›")} ${fit(preview, Math.max(1, width - 2))}`, width));
            }
            lines.push(formatPendingLine(label, Date.now() - since, frame, width, theme));
            return lines;
          },
          dispose: () => clearInterval(timer),
        };
      }),
    );
  }

  /** The spinner runs until the turn's first message renders (message_start clears the widget). */
  settle(): void {}

  clear(): void {
    if (!this.ctx) {
      return;
    }
    this.apply((ui) => ui.setWidget(PENDING_WIDGET_KEY, undefined));
    this.ctx = undefined;
  }

  private apply(fn: (ui: ExtensionContext["ui"]) => void): void {
    try {
      if (this.ctx) {
        fn(this.ctx.ui);
      }
    } catch {
      // The ctx can go stale after a session replacement
      this.ctx = undefined;
    }
  }
}
