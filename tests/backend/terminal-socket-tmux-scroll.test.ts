import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "@termix-ssh/plugin-sdk/testing";
import { createTerminalSocket } from "../../src/backend/terminal-socket.js";
import { TMUX_PATH_LINE } from "../../src/backend/tmux-path.js";
import { manifest } from "./helpers.js";
import { FakeSocket, FakeSshClient } from "./socket-fakes.js";

vi.mock("ssh2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ssh2")>();
  const { FakeSshClient: Fake } = await import("./socket-fakes.js");
  return {
    ...actual,
    default: {
      ...(actual as unknown as { default: object }).default,
      Client: Fake,
    },
    Client: Fake,
  };
});

afterEach(() => {
  FakeSshClient.instances = [];
});

describe("terminal socket tmux_scroll", () => {
  it("runs the scroll as an sh script on the host", async () => {
    const { ctx } = createMockCtx({
      pluginId: manifest.id,
      manifest,
      capabilities: manifest.capabilities,
      sshHosts: [
        {
          id: 1,
          ip: "10.0.0.1",
          port: 22,
          username: "root",
          userId: "user-1",
          authType: "none",
        },
      ],
    });
    const terminal = createTerminalSocket({
      ctx,
      log: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
        success: vi.fn(),
      } as never,
      sessionManager: {
        createSession: () => "session-1",
        onTakenOver: vi.fn(),
        getSession: () => null,
        destroySession: vi.fn(),
        setSSHState: vi.fn(),
        attachWs: vi.fn(),
        removeParticipant: vi.fn(),
        detachWs: vi.fn(),
        bufferInput: vi.fn(),
        bufferOutput: vi.fn(),
        broadcast: vi.fn(),
      } as never,
      getTmux: async () => null,
      getSharing: async () => null,
      getGuests: async () => null,
    });
    const ws = new FakeSocket();
    await terminal.handleConnection({
      socket: ws,
      request: { url: "/terminal", headers: {} },
      userId: "user-1",
      clientIp: "10.0.0.1",
      requestOrigin: "",
      isDataUnlocked: () => true,
    } as never);
    ws.message("connectToHost", {
      hostConfig: {
        id: 1,
        ip: "10.0.0.1",
        port: 22,
        username: "root",
        authType: "none",
      },
      cols: 80,
      rows: 24,
    });
    await vi.waitFor(() =>
      expect(FakeSshClient.instances.at(-1)?.connectConfig).toBeTruthy(),
    );
    const client = FakeSshClient.instances.at(-1)!;
    const channel = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      end: vi.fn(),
    });
    const exec = vi.fn(
      (_command: string, callback: (error: undefined, c: unknown) => void) =>
        callback(undefined, channel),
    );
    Object.assign(client, { exec });
    client.emit("ready");

    ws.message("tmux_scroll", {
      sessionName: "main",
      direction: "up",
      lines: 6,
    });
    await vi.waitFor(() => expect(exec).toHaveBeenCalled());

    expect(exec.mock.calls[0]![0]).toBe("sh -s");
    const script = channel.end.mock.calls[0]![0] as string;
    expect(script.startsWith(`${TMUX_PATH_LINE}\n`)).toBe(true);
    expect(script).toContain("copy-mode -e -t '=main:'");
    expect(script).toContain("-X -N 6 scroll-up");
    terminal.closeAll();
  });
});
