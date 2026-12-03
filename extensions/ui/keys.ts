import type { KeyEvent } from "@oh-my-pi/pi-tui";
import { decodeInput } from "@oh-my-pi/pi-tui/driver/input/decoder";
import { getKeybindings } from "@oh-my-pi/pi-coding-agent";
import type { Keybinding, KeybindingsManager } from "@oh-my-pi/pi-coding-agent";

/**
 * omp hands a rows-object view raw terminal bytes in `handleInput(data)`; pi-tui's
 * `getKeybindings().matches(data, …)` / `matchesKey(data, …)` / `decodeKittyPrintable(data)`
 * helpers are gone. This module decodes the raw bytes once into key presses and pasted text so
 * the ported views can match against keybinding actions and read printable characters.
 */
export interface DecodedInput {
  /** Press/repeat key events, in order (releases dropped). */
  keys: KeyEvent[];
  /** Concatenated bracketed-paste text, empty when none. */
  paste: string;
}

/** Decodes raw terminal bytes; partial sequences are flushed by `decodeInput`. */
export const decodeInputData = (data: string): DecodedInput => {
  const keys: KeyEvent[] = [];
  let paste = "";
  for (const event of decodeInput(data, { kitty: true })) {
    if (event.type === "key") {
      if (event.key.kind !== "release") {
        keys.push(event.key);
      }
    } else if (event.type === "paste") {
      paste += event.paste.text;
    }
  }
  return { keys, paste };
};

/** The active keymap, same instance omp passes to `custom()` factories. */
export const keys = (): KeybindingsManager => getKeybindings();

/** Whether `key` is bound to `action` in the active keymap. */
export const isAction = (key: KeyEvent, action: Keybinding): boolean =>
  getKeybindings().matches(key, action);

/** Whether any decoded key is bound to `action`. */
export const anyAction = (keys: readonly KeyEvent[], action: Keybinding): boolean =>
  keys.some((key) => isAction(key, action));

/** The printable text a key produces ("" for control/navigation keys). */
export const charOf = (key: KeyEvent): string => key.text ?? "";
