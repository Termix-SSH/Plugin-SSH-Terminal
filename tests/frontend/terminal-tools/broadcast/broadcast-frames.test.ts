// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

type Handler = (...args: unknown[]) => unknown;

/** A fresh copy of the modules, like each frame of the plugin gets. */
async function load() {
  vi.resetModules();
  const registry = await import("../../../../src/frontend/session-registry");
  const hub = await import("../../../../src/frontend/session-hub");
  const store =
    await import("../../../../src/frontend/terminal-tools/broadcast/broadcast-store");
  return { registry, hub, store };
}

async function frames() {
  const actions = new Map<string, Handler>();
  const background = await load();
  const app = {
    frame: { role: "background", available: true },
    registerAction: (id: string, handler: Handler) => {
      actions.set(id, handler);
      return () => actions.delete(id);
    },
    tabs: { onChange: () => () => {} },
  } as never;
  background.hub.connectSessionHub(app);
  background.store.connectBroadcast(app);
  // The shell hands calls between frames, always asynchronously.
  const invokeAction = async (id: string, ...args: unknown[]) => {
    const handler = actions.get(id);
    if (!handler) throw new Error(`${id} is not registered`);
    return handler(...args);
  };
  const tab = async () => {
    const copy = await load();
    const viewApp = {
      frame: { role: "view", available: true },
      invokeAction,
    } as never;
    copy.hub.connectSessionHub(viewApp);
    copy.store.connectBroadcast(viewApp);
    return copy;
  };
  return { background, tab };
}

function terminal(overrides: Record<string, unknown> = {}) {
  return {
    sendInput: vi.fn(),
    paste: vi.fn(),
    subscribeOutput: () => () => {},
    isConnected: vi.fn(() => true),
    isAtPasswordPrompt: vi.fn(() => false),
    getInputModes: vi.fn(() => ({
      applicationCursor: false,
      bracketedPaste: true,
      backspace: "normal",
    })),
    injectInput: vi.fn(),
    fillPassword: vi.fn(async () => "filled"),
    ...overrides,
  };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

describe("broadcast across tab frames (#126)", () => {
  it("types into terminals that live in other frames", async () => {
    const { tab } = await frames();
    const one = await tab();
    const two = await tab();
    const a = terminal();
    const b = terminal();
    one.registry.registerSession({ id: "a", hostId: 1 }, a as never);
    two.registry.registerSession({ id: "b", hostId: 2 }, b as never);
    await flush();

    one.store.setBroadcastMembers(["a", "b"]);
    await flush();
    // Every tab follows the same group.
    expect(two.store.getBroadcastState().members).toEqual(["a", "b"]);

    one.store.mirrorTypedInput("a", "ls");
    one.store.mirrorTypedInput("a", "\r");
    await flush();
    expect(b.injectInput.mock.calls).toEqual([["ls"], ["\r"]]);
    expect(a.injectInput).not.toHaveBeenCalled();

    await expect(
      two.store.sendToBroadcastGroup("uptime", { run: true }),
    ).resolves.toEqual({ sent: 2, skipped: 0 });
    expect(a.injectInput).toHaveBeenCalledWith("\x1b[200~uptime\x1b[201~\r");
  });

  it("lists the terminals of every tab as targets", async () => {
    const { tab } = await frames();
    const one = await tab();
    const two = await tab();
    one.registry.registerSession({ id: "a", hostId: 1 }, terminal() as never);
    two.registry.registerSession({ id: "b", hostId: 2 }, terminal() as never);
    const stop = one.registry.subscribeInputSessions(() => {});
    await flush();
    expect(
      one.registry.inputSessionsSnapshot().map((session) => session.id),
    ).toEqual(["a", "b"]);
    stop();
  });

  it("keeps a password typed at a prompt in its own terminal", async () => {
    const { tab } = await frames();
    const one = await tab();
    const two = await tab();
    const a = terminal({ isAtPasswordPrompt: () => true });
    const b = terminal();
    one.registry.registerSession({ id: "a", hostId: 1 }, a as never);
    two.registry.registerSession({ id: "b", hostId: 2 }, b as never);
    await flush();
    one.store.setBroadcastMembers(["a", "b"]);
    await flush();

    one.store.mirrorTypedInput("a", "secret");
    one.store.mirrorTypedInput("a", "\x03");
    await flush();
    expect(b.injectInput.mock.calls).toEqual([["\x03"]]);
  });

  it("ends the group when the other tab closes", async () => {
    const { tab } = await frames();
    const one = await tab();
    const two = await tab();
    one.registry.registerSession({ id: "a", hostId: 1 }, terminal() as never);
    const closeB = two.registry.registerSession(
      { id: "b", hostId: 2 },
      terminal() as never,
    );
    await flush();
    one.store.setBroadcastMembers(["a", "b"]);
    await flush();
    closeB();
    await flush();
    expect(one.store.getBroadcastState().members).toEqual([]);
  });
});
