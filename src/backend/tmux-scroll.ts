import { TMUX_PATH_LINE } from "./tmux-path.js";

/**
 * A script for `sh -s` that scrolls a session's active pane. Up enters copy
 * mode first; -e leaves it again once the pane is scrolled back to the bottom.
 * The colon after the name makes tmux read it as a session: `=name` alone is
 * taken as a window name, and no pane is found.
 */
export function tmuxScrollScript(
  sessionName: string,
  direction: "up" | "down",
  lines: number,
): string {
  const target = `'=${sessionName.replace(/'/g, "'\\''")}:'`;
  const count = Math.min(Math.max(Math.round(lines) || 1, 1), 200);
  const scroll = `send-keys -t ${target} -X -N ${count} scroll-${direction}`;
  return [
    TMUX_PATH_LINE,
    direction === "up"
      ? `tmux copy-mode -e -t ${target} \\; ${scroll}`
      : `tmux ${scroll} 2>/dev/null || true`,
    "",
  ].join("\n");
}
