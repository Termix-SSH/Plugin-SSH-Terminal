import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TMUX_PATH_LINE } from "../../src/backend/tmux-path.js";
import { tmuxScrollScript } from "../../src/backend/tmux-scroll.js";

describe("tmuxScrollScript", () => {
  it("enters copy mode and scrolls up", () => {
    const script = tmuxScrollScript("main", "up", 6);
    expect(script).toContain("copy-mode -e -t '=main:'");
    expect(script).toContain("-X -N 6 scroll-up");
  });

  it("only scrolls down, without entering copy mode", () => {
    const script = tmuxScrollScript("main", "down", 3);
    expect(script).not.toContain("copy-mode");
    expect(script).toContain("-X -N 3 scroll-down");
  });

  it("quotes the session name and caps the line count", () => {
    const script = tmuxScrollScript("a'; rm -rf /", "up", 9999);
    expect(script).toContain(`-t '=a'\\''; rm -rf /:'`);
    expect(script).toContain("-N 200 ");
  });

  it("looks for tmux in Homebrew's folder before the host's PATH", () => {
    const script = tmuxScrollScript("main", "up", 1);
    expect(script.startsWith(`${TMUX_PATH_LINE}\n`)).toBe(true);
    const path = (env: NodeJS.ProcessEnv) =>
      spawnSync("/bin/sh", ["-c", `${TMUX_PATH_LINE}\necho "$PATH"`], { env })
        .stdout.toString()
        .trim();
    expect(path({ PATH: "/usr/bin:/bin" })).toBe(
      "/opt/homebrew/bin:/usr/local/bin:/opt/bin:/usr/pkg/bin:/usr/bin:/bin",
    );
    // An empty entry would mean the current folder.
    expect(path({ PATH: "" })).toBe(
      "/opt/homebrew/bin:/usr/local/bin:/opt/bin:/usr/pkg/bin",
    );
  });
});

const hasTmux = spawnSync("tmux", ["-V"]).status === 0;

describe.runIf(hasTmux)("tmuxScrollScript with tmux", () => {
  // A tmux server of its own, so the developer's sessions are left alone.
  let dir = "";
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.TMUX;
  delete env.TMUX_PANE;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "tmux-scroll-"));
    env.TMUX_TMPDIR = dir;
  });
  const tmux = (...args: string[]) =>
    spawnSync("tmux", args, { env }).stdout.toString().trim();
  const name = "it's main";
  const pane = () =>
    tmux(
      "display",
      "-p",
      "-t",
      `=${name}:`,
      "#{pane_in_mode} #{scroll_position}",
    );

  afterAll(() => {
    spawnSync("tmux", ["kill-server"], { env });
    rmSync(dir, { recursive: true, force: true });
  });

  it("scrolls a session's pane up and back down", async () => {
    tmux(
      "-f",
      "/dev/null",
      "new-session",
      "-d",
      "-s",
      name,
      "-x",
      "80",
      "-y",
      "10",
      "seq 1 100; sleep 60",
    );
    for (let i = 0; i < 100; i++) {
      const lines = tmux("display", "-p", "-t", `=${name}:`, "#{history_size}");
      if (Number(lines) >= 90) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const run = (script: string) =>
      spawnSync("sh", ["-s"], { input: script, env }).status;

    expect(run(tmuxScrollScript(name, "up", 6))).toBe(0);
    expect(pane()).toBe("1 6");
    expect(run(tmuxScrollScript(name, "down", 6))).toBe(0);
    expect(pane()).toBe("0");
  });
});
