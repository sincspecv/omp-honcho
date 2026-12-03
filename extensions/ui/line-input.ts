import type { KeyEvent } from "@oh-my-pi/pi-tui";
import { truncate as truncateToWidth, visibleWidth } from "@oh-my-pi/pi-tui/text/width";
import { decodeInputData, isAction } from "./keys.js";

export interface LineInputOptions {
  /** Drawn before the text (usually empty for inline fields). */
  prompt?: string;
  /** Dim hint shown while the field is empty. */
  placeholder?: string;
  /** Initial content, cursor at the end. */
  value?: string;
}

const CURSOR_ON = "\x1b[7m";
const CURSOR_OFF = "\x1b[27m";

/**
 * A single-line text field, replacing pi-tui's `Input` (absent from omp). End-of-buffer editing
 * with a visible block cursor; `handleInput` takes the raw bytes omp delivers to a rows object and
 * decodes them, so backspace/submit/cancel follow the user's keymap.
 */
export class LineInput {
  private text: string;
  private cursor: number;
  private readonly prompt: string;
  private readonly placeholder: string;

  /** Mirrors the owning view's focus so the cursor only shows while focused. */
  focused = true;
  onSubmit?: (text: string) => void;
  onEscape?: () => void;

  constructor(opts: LineInputOptions = {}) {
    this.prompt = opts.prompt ?? "";
    this.placeholder = opts.placeholder ?? "";
    this.text = opts.value ?? "";
    this.cursor = Array.from(this.text).length;
  }

  get value(): string {
    return this.text;
  }

  getValue(): string {
    return this.text;
  }

  /** Prefills content, cursor at the end (an unbracketed paste in pi-tui's Input). */
  setValue(value: string): void {
    this.text = value;
    this.cursor = Array.from(value).length;
  }

  invalidate(): void {}

  /** Decodes raw terminal bytes (what an omp rows object's `handleInput` receives). */
  handleInput(data: string): void {
    const { keys, paste } = decodeInputData(data);
    if (paste) {
      this.handlePaste(paste);
    }
    for (const key of keys) {
      this.handleKey(key);
    }
  }

  /** Inserts pasted text (newlines collapsed to spaces). */
  handlePaste(text: string): void {
    this.insert(text.replace(/[\r\n]+/g, " "));
  }

  /** Handles one decoded key: submit/cancel callbacks, editing, and printable insertion. */
  handleKey(key: KeyEvent): void {
    if (isAction(key, "tui.select.cancel")) {
      this.onEscape?.();
      return;
    }
    if (isAction(key, "tui.input.submit") || key.id === "enter") {
      this.onSubmit?.(this.text);
      return;
    }
    if (isAction(key, "tui.editor.deleteCharBackward") || key.id === "backspace") {
      this.backspace();
      return;
    }
    if (
      isAction(key, "tui.editor.deleteToLineStart") ||
      isAction(key, "tui.editor.deleteWordBackward")
    ) {
      this.text = "";
      this.cursor = 0;
      return;
    }
    if (key.id === "left") {
      this.cursor = Math.max(0, this.cursor - 1);
      return;
    }
    if (key.id === "right") {
      this.cursor = Math.min(Array.from(this.text).length, this.cursor + 1);
      return;
    }
    const ch = key.text;
    if (ch && !/[\r\n]/.test(ch)) {
      this.insert(ch);
    }
  }

  private insert(text: string): void {
    const chars = Array.from(this.text);
    chars.splice(this.cursor, 0, ...Array.from(text));
    this.text = chars.join("");
    this.cursor += Array.from(text).length;
  }

  private backspace(): void {
    if (this.cursor === 0) {
      return;
    }
    const chars = Array.from(this.text);
    chars.splice(this.cursor - 1, 1);
    this.text = chars.join("");
    this.cursor -= 1;
  }

  /** One line: prompt, then text with a block cursor (or the placeholder while empty). */
  render(width: number): string[] {
    const budget = Math.max(1, width - visibleWidth(this.prompt));
    if (!this.text) {
      const cursor = this.focused ? `${CURSOR_ON} ${CURSOR_OFF}` : " ";
      const body = this.placeholder
        ? truncateToWidth(this.placeholder, budget, "…")
        : "";
      return [truncateToWidth(`${this.prompt}${cursor}${body}`, width, "")];
    }
    const chars = Array.from(this.text);
    const before = chars.slice(0, this.cursor).join("");
    const at = chars[this.cursor] ?? " ";
    const after = chars.slice(this.cursor + 1).join("");
    const line = `${this.prompt}${before}${CURSOR_ON}${at}${CURSOR_OFF}${after}`;
    return [truncateToWidth(line, width, "")];
  }
}
