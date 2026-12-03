import { formatKeyHint, getKeybindings } from "@oh-my-pi/pi-coding-agent";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { START_ENTRY_TYPE, TURN_MESSAGE_TYPE } from "../memory.js";
import type { StartEntryData, TurnDetails } from "../memory.js";
import { LOGIN_ENTRY_TYPE, STATUS_ENTRY_TYPE } from "./entries.js";
import type { LoginEntryData, StatusSnapshot } from "./entries.js";
import { DEFAULT_EXPAND_KEY, FormattedLines } from "./render/layout.js";
import { formatLoginEntry } from "./render/login.js";
import { formatStatusPanel } from "./render/panel.js";
import { formatStartEntry } from "./render/start.js";
import { formatTurnMessage } from "./render/turn.js";

/** omp's binding for the global expand toggle, e.g. `ctrl+o`. */
const expandKey = (): string => {
  try {
    const key = getKeybindings().keysFor("app.tools.expand")[0];
    return key ? formatKeyHint(key) : DEFAULT_EXPAND_KEY;
  } catch {
    return DEFAULT_EXPAND_KEY;
  }
};

/**
 * omp renders custom *messages* (role "custom") via `registerMessageRenderer`; there is no
 * `registerEntryRenderer`. The session-start / status / login panels are sent as display-only,
 * context-excluded custom messages (see {@link postEntry}), so all four render the same way, with
 * the panel data carried in `message.details`.
 */
export const registerRenderers = (pi: ExtensionAPI): void => {
  pi.registerMessageRenderer<StartEntryData>(START_ENTRY_TYPE, (message, { expanded }, theme) => {
    const data = message.details;
    if (!data) {
      return undefined;
    }
    const opts = { expandKey: expandKey() };
    return new FormattedLines((width) => formatStartEntry(data, expanded, width, theme, opts));
  });

  pi.registerMessageRenderer<TurnDetails>(TURN_MESSAGE_TYPE, (message, { expanded }, theme) => {
    const opts = { expandKey: expandKey() };
    return new FormattedLines((width) => formatTurnMessage(message, expanded, width, theme, opts));
  });

  pi.registerMessageRenderer<StatusSnapshot>(STATUS_ENTRY_TYPE, (message, _options, theme) => {
    const data = message.details;
    return data ? new FormattedLines((width) => formatStatusPanel(data, width, theme)) : undefined;
  });

  pi.registerMessageRenderer<LoginEntryData>(LOGIN_ENTRY_TYPE, (message, _options, theme) => {
    const data = message.details;
    return data ? new FormattedLines((width) => formatLoginEntry(data, width, theme)) : undefined;
  });
};
