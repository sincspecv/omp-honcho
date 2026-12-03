import type { KeyEvent } from "@oh-my-pi/pi-tui";
import { isAction } from "../keys.js";

const isControl = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  return code < 32 || code === 0x7f || (code >= 0x80 && code <= 0x9f);
};

/**
 * Single-line secret field: holds the value and leaves rendering (masked) to the caller. omp hands
 * a rows object decoded key/paste events (see {@link decodeInputData}), so this consumes a KeyEvent
 * at a time rather than pi-tui's raw bracketed-paste byte stream.
 */
export class MaskedInput {
  private text = "";

  get value(): string {
    return this.text;
  }

  clear(): void {
    this.text = "";
  }

  /** Inserts pasted text; keys never contain whitespace, so drops it (and control bytes). */
  handlePaste(text: string): void {
    this.insert(text);
  }

  handleKey(key: KeyEvent): void {
    if (isAction(key, "tui.editor.deleteCharBackward") || key.id === "backspace") {
      this.text = Array.from(this.text).slice(0, -1).join("");
      return;
    }
    if (
      isAction(key, "tui.editor.deleteToLineStart") ||
      isAction(key, "tui.editor.deleteWordBackward")
    ) {
      this.text = "";
      return;
    }
    const printable = key.text;
    if (printable !== undefined && printable !== "") {
      this.insert(printable);
    }
  }

  private insert(text: string): void {
    this.text += Array.from(text)
      .filter((ch) => !isControl(ch) && !/\s/.test(ch))
      .join("");
  }
}
