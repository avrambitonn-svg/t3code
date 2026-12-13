import { createMemoryHistory } from "@tanstack/react-router";
import {
  ThreadId,
  ORCHESTRATION_V2_WS_METHODS,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { roomTurnText } from "./chat/roomProtocol";
import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  publishThread,
  answerRpc,
  projectionOf,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { useRoomStore } from "~/roomStore";
import {
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { act, render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

/** A Claude thread whose 250k-token context went cold long ago, with its native thread kept for handoff. */
function coldClaudeThread(threadId = "thread-claude") {
  const thread = threadWithHistory(threadId, 3, {
    instanceId: CLAUDE,
    model: "claude-opus-4-6",
  });
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make("provider-thread-claude"),
    driver: CLAUDE_DRIVER,
    providerInstanceId: CLAUDE,
    providerSessionId: null,
    appThreadId: thread.id,
    ownerNodeId: null,
    nativeThreadRef: { driver: CLAUDE_DRIVER, nativeId: "native-claude", strength: "strong" },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 3,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: { usedTokens: 250_000, maxTokens: 1_000_000 },
    nativeMetadata: null,
    goal: null,
    createdAt: at,
    updatedAt: at,
  };
  return { ...thread, providerThreads: [providerThread] };
}

it("sends a Codex follow-up on a cold Claude thread without compacting first", async () => {
  const thread = coldClaudeThread();
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();
  const compactAndSend = page.getByRole("button", { name: "Compact and send" });
  await expect.element(compactAndSend).toBeVisible();

  await page.getByRole("button", { name: "Claude Opus 4.6", exact: true }).click();
  // The picker lists only the active provider's models until you search.
  await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
  await page.getByRole("option", { name: "GPT-5.4", exact: false }).click();
  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
  await expect.element(compactAndSend).not.toBeInTheDocument();
  // Picking a model leaves the composer's settings menu open.
  await userEvent.keyboard("{Escape}");

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.type(editor, "keep going");
  await userEvent.keyboard("{Enter}");

  const messages = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "message.dispatch"
        ? [{ text: command.text, instanceId: command.modelSelection?.instanceId }]
        : [],
    );
  const sent = { text: "keep going", instanceId: CODEX_PROVIDER.instanceId };
  await vi.waitFor(() => expect(messages()).toContainEqual(sent));
  expect(messages()).toEqual([sent]);
});

it.each(["survivor", "reorder"] as const)(
  "dispatches the selected discussion roster after %s",
  async (scenario) => {
    const thread = coldClaudeThread("thread-room-" + scenario);
    using _environment = installFakeEnvironment([thread], {
      acceptCommands: true,
      providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
    );
    await router.load();
    await using _app = await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    });
    await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();

    const claude = page.getByRole("button", { name: "Claude Opus 4.6", exact: true });
    await claude.click();
    const discussion = page.getByRole("button", { name: "Discussion", exact: true });
    await discussion.click();
    const search = page.getByPlaceholder("Search models...");
    await userEvent.type(search, "GPT-5.4");
    const gpt = page.getByRole("option", { name: "GPT-5.4", exact: false });
    await userEvent.keyboard("{ArrowRight}");
    // The arrow lands on the first seat, where arrows already move and open seats.
    await vi.waitFor(() =>
      expect(document.activeElement?.hasAttribute("data-room-seat")).toBe(true),
    );
    expect(document.querySelector("[data-room-count]")?.textContent).toBe("1");
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(search).toHaveFocus();
    await gpt.click();
    const count = () => document.querySelector("[data-room-count]")?.textContent;
    await vi.waitFor(() => expect(count()).toBe("2"));
    await gpt.click();
    await vi.waitFor(() => expect(count()).toBe("1"));
    await expect.element(discussion).toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("{Escape}");
    await claude.click();
    await expect.element(discussion).toHaveAttribute("aria-pressed", "true");
    await userEvent.clear(search);
    await userEvent.type(search, "GPT-5.4");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(count()).toBe("2"));

    expect(document.querySelector("[data-room-control]")).toBeNull();
    expect(document.querySelector("[data-room-panel] [data-round-table-order]")).toBeTruthy();
    const participants = page.getByRole("button", { name: "Participants", exact: true });
    await expect.element(participants).toHaveAttribute("aria-pressed", "true");
    expect(
      document.querySelector("[data-chat-provider-model-picker-label]")?.textContent,
    ).toContain("Discussion · 2");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect.element(page.getByText("Applies to all rooms")).toBeVisible();
    await participants.click();
    if (scenario === "survivor") {
      await page.getByRole("button", { name: /Remove Claude.*from the round table/ }).click();
      await vi.waitFor(() => expect(count()).toBe("1"));
    } else {
      const move = page.getByRole("button", { name: /Move GPT-5.4.*earlier/ });
      await move.click();
      expect(document.activeElement?.closest("[data-room-panel]")).toBeTruthy();
    }
    // The first Escape leaves the seats for the model search, the second closes the picker.
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.querySelector("[data-round-table-order]")).toBeNull());
    if (scenario === "survivor")
      await expect
        .element(page.getByRole("button", { name: "GPT-5.4", exact: true }))
        .toBeVisible();
    const editor = page.getByTestId("composer-editor");
    await userEvent.click(editor);
    await userEvent.type(editor, "room check");
    await userEvent.keyboard("{Enter}");
    const sent = () => dispatchedCommands().filter((c) => c.type === "message.dispatch");
    const expected =
      scenario === "survivor"
        ? [CODEX_PROVIDER.instanceId]
        : [CODEX_PROVIDER.instanceId, CLAUDE_PROVIDER.instanceId];
    await vi.waitFor(
      () => expect(sent().map((c) => c.modelSelection?.instanceId)).toEqual(expected),
      { timeout: 5000 },
    );
    expect(sent()).toHaveLength(expected.length);
    if (scenario === "reorder") {
      expect(sent()[1]?.dispatchMode.type).toBe("queue_after_active");
      const key = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
      await vi.waitFor(() =>
        expect(useRoomStore.getState().debates[key]?.speakers).toHaveLength(2),
      );
      useRoomStore.getState().endDebate(key);
    }
    expect(sent().map((c) => c.threadId)).toEqual(expected.map(() => thread.id));
  },
);

it("sends each discussion seat at its own reasoning level", async () => {
  const levels = {
    optionDescriptors: [
      {
        id: "effort",
        label: "Reasoning",
        type: "select" as const,
        options: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium", isDefault: true },
          { id: "high", label: "High" },
        ],
      },
    ],
  };
  const withLevels = <P extends { readonly models: ReadonlyArray<object> }>(provider: P) => ({
    ...provider,
    models: provider.models.map((model) => ({ ...model, capabilities: levels })),
  });
  const thread = coldClaudeThread("thread-room-levels");
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [withLevels(CLAUDE_PROVIDER), withLevels(CODEX_PROVIDER)],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();

  await userEvent.click(document.querySelector<HTMLElement>("[data-chat-provider-model-picker]")!);
  await page.getByRole("button", { name: "Discussion", exact: true }).click();
  await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(document.querySelector("[data-room-count]")?.textContent).toBe("2"),
  );
  for (const [seat, level] of [
    [/Options for Claude Opus 4.6/, "High"],
    [/Options for GPT-5.4/, "Low"],
  ] as const) {
    await page.getByRole("button", { name: seat }).click();
    await page.getByRole("radio", { name: level, exact: true }).click();
    // The first Escape leaves the seat's options for the speaking order.
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("button", { name: seat })).toBeVisible();
  }
  // Removing from the search results must restore the configured seat, including its level.
  await page.getByRole("option", { name: /GPT-5.4/ }).click();
  await page.getByRole("button", { name: "Undo remove" }).click();
  await userEvent.keyboard("{Escape}");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.querySelector("[data-round-table-order]")).toBeNull());

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.type(editor, "levels check");
  await userEvent.keyboard("{Enter}");
  const sent = () => dispatchedCommands().filter((c) => c.type === "message.dispatch");
  await vi.waitFor(() => expect(sent()).toHaveLength(2), { timeout: 5000 });
  expect(
    sent().map((c) => [
      c.modelSelection?.instanceId,
      c.modelSelection?.options?.find((option) => option.id === "effort")?.value,
    ]),
  ).toEqual([
    [CLAUDE_PROVIDER.instanceId, "high"],
    [CODEX_PROVIDER.instanceId, "low"],
  ]);
  const key = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  await vi.waitFor(() => expect(useRoomStore.getState().debates[key]?.speakers).toHaveLength(2));
  useRoomStore.getState().endDebate(key);
});

it("keeps a seat's reasoning level when it is the last one left", async () => {
  const levels = {
    optionDescriptors: [
      {
        id: "effort",
        label: "Reasoning",
        type: "select" as const,
        options: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium", isDefault: true },
          { id: "high", label: "High" },
        ],
      },
    ],
  };
  const withLevels = <P extends { readonly models: ReadonlyArray<object> }>(provider: P) => ({
    ...provider,
    models: provider.models.map((model) => ({ ...model, capabilities: levels })),
  });
  const thread = coldClaudeThread("thread-room-lone-seat");
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [withLevels(CLAUDE_PROVIDER), withLevels(CODEX_PROVIDER)],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();

  await userEvent.click(document.querySelector<HTMLElement>("[data-chat-provider-model-picker]")!);
  await page.getByRole("button", { name: "Discussion", exact: true }).click();
  await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(document.querySelector("[data-room-count]")?.textContent).toBe("2"),
  );
  for (const [seat, level] of [
    [/Options for Claude Opus 4.6/, "High"],
    [/Options for GPT-5.4/, "Low"],
  ] as const) {
    await page.getByRole("button", { name: seat }).click();
    await page.getByRole("radio", { name: level, exact: true }).click();
    // The first Escape leaves the seat's options for the speaking order.
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("button", { name: seat })).toBeVisible();
  }
  await page.getByRole("button", { name: /Remove Claude.*from the round table/ }).click();
  await vi.waitFor(() =>
    expect(document.querySelector("[data-room-count]")?.textContent).toBe("1"),
  );
  await userEvent.keyboard("{Escape}");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.querySelector("[data-round-table-order]")).toBeNull());

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.type(editor, "levels check");
  await userEvent.keyboard("{Enter}");
  const sent = () => dispatchedCommands().filter((c) => c.type === "message.dispatch");
  await vi.waitFor(() => expect(sent()).toHaveLength(1), { timeout: 5000 });
  expect(
    sent().map((c) => [
      c.modelSelection?.instanceId,
      c.modelSelection?.options?.find((option) => option.id === "effort")?.value,
    ]),
  ).toEqual([[CODEX_PROVIDER.instanceId, "low"]]);
});

it("keeps provider cards in sync with individual draft seats", async () => {
  using _environment = installFakeEnvironment([], {
    providers: [CODEX_PROVIDER, CLAUDE_PROVIDER],
    requiredWorktreeBootstrap: true,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  const draftId = DraftId.make("draft-roster");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-roster"),
    });
  await act(async () => {
    await router.navigate({ to: "/draft/$draftId", params: { draftId } });
  });
  const codex = page.getByRole("button", { name: /Agent Codex/i });
  const claude = page.getByRole("button", { name: /Agent Claude/i });
  await expect.element(codex).toBeVisible();
  const positions = () =>
    Array.from(
      document.querySelectorAll("[data-agent-roster-card] [data-seat-positions]"),
      (node) => node.textContent,
    );
  await vi.waitFor(() => expect(positions()).toEqual(["1"]));
  await claude.click();
  await vi.waitFor(() => expect(positions()).toContain("2"));
  const trigger = document.querySelector<HTMLButtonElement>("[data-chat-provider-model-picker]");
  if (!trigger) throw new Error("Missing model picker");
  await userEvent.click(trigger);
  const search = page.getByPlaceholder("Search models...");
  await userEvent.type(search, "GPT-5.5");
  await page.getByRole("option", { name: /GPT-5.5/ }).click();
  await vi.waitFor(() => expect(positions()).toContain("1, 3"));
  await page.getByRole("button", { name: /Move GPT-5.5.*earlier/ }).click();
  await vi.waitFor(() => expect(positions()).toContain("1, 2"));
  await userEvent.keyboard("{Escape}");
  await userEvent.keyboard("{Escape}");
  await codex.click();
  await vi.waitFor(() => expect(positions()).toEqual(["1"]));
  await expect.element(claude).toBeDisabled();
  await expect
    .element(page.getByRole("button", { name: "Claude Opus 4.6", exact: true }))
    .toBeVisible();
});

function roomThread(
  name: string,
  statuses: readonly (
    | "running"
    | "queued"
    | "failed"
    | "completed"
    | "cancelled"
    | "interrupted"
  )[],
) {
  const thread = threadWithHistory(name, statuses.length);
  const runs = thread.runs.map((run, i) => {
    const status = statuses[i]!;
    return {
      ...run,
      status,
      startedAt: status === "queued" ? null : run.startedAt,
      completedAt: status === "queued" || status === "running" ? null : run.completedAt,
      queuePosition: status === "queued" ? i + 1 : null,
    };
  });
  return {
    ...thread,
    runs,
    items: thread.items.slice(0, 1),
    messages: runs.map((run, i) => ({
      id: run.userMessageId,
      threadId: thread.id,
      runId: run.id,
      nodeId: null,
      role: "user" as const,
      createdBy: "user" as const,
      creationSource: "web" as const,
      text: i === 0 ? "room question" : roomTurnText("speaker " + i, 1 + Math.floor(i / 3)),
      attachments: [],
      streaming: false,
      createdAt: run.requestedAt,
      updatedAt: run.requestedAt,
    })),
  };
}
async function renderRoom(thread: ReturnType<typeof roomThread>) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  return render(<AppRoot router={router} />, { router: false });
}
it("cancels old room speakers before ordinary stop and resend without a debate", async () => {
  const thread = roomThread("room-stop", ["running", "queued", "queued"]);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await renderRoom(thread);
  await page.getByRole("button", { name: "Stop generation", exact: true }).click({ timeout: 5000 });
  const actions = () =>
    dispatchedCommands().filter(
      (c) =>
        c.type === "queued-run.cancel" || c.type === "thread.stop" || c.type === "message.dispatch",
    );
  await vi.waitFor(() =>
    expect(actions().map((c) => c.type)).toEqual([
      "queued-run.cancel",
      "queued-run.cancel",
      "thread.stop",
    ]),
  );
  publishThread(roomThread("room-stop", ["interrupted", "cancelled", "cancelled"]));
  await vi.waitFor(() =>
    expect(document.querySelector('[aria-label="Stop generation"]')).toBeNull(),
  );
  await userEvent.type(page.getByTestId("composer-editor"), "try again");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(actions().map((c) => c.type)).toEqual([
      "queued-run.cancel",
      "queued-run.cancel",
      "thread.stop",
      "message.dispatch",
    ]),
  );
});

function trackRoom(thread: ReturnType<typeof roomThread>, round = 1) {
  const key = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const store = useRoomStore.getState();
  const prev = useRoomStore.getState();
  store.setDebateEnabled(false);
  store.startDebate(key, {
    environmentId: ENVIRONMENT_ID,
    threadId: thread.id,
    openingMessageId: thread.runs[0]!.userMessageId,
    handOffIds: thread.runs.slice(1).map((run) => run.userMessageId),
    speakers: thread.runs
      .slice(0, 3)
      .map((run, index) => ({ label: "speaker " + index, selection: run.modelSelection })),
    round,
    runtimeMode: "full-access",
    interactionMode: "default",
  });
  return {
    key,
    [Symbol.dispose]() {
      useRoomStore.setState(prev);
    },
  };
}
it.each(["started", "waiting"])(
  "uses live debate settings and finishes only the current round (%s)",
  async (phase) => {
    const thread = roomThread("live-" + phase, ["running", "queued", "queued"]);
    using _environment = installFakeEnvironment([thread], { acceptCommands: true });
    await using _app = await renderRoom(thread);
    await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
    using room = trackRoom(thread);
    expect(document.querySelector("[data-room-debate-banner]")).toBeNull();
    const store = useRoomStore.getState();
    store.setDebateEnabled(true);
    store.setRoundLimit(3);
    await expect.element(page.getByText("The room is debating")).toBeVisible();
    await expect.element(page.getByText("round 1 of 3", { exact: false })).toBeVisible();
    publishThread(roomThread(thread.id, ["completed", "completed", "completed"]));
    const sends = () => dispatchedCommands().filter((c) => c.type === "message.dispatch");
    await vi.waitFor(() => expect(sends()).toHaveLength(3), { timeout: 5000 });
    await vi.waitFor(() => expect(useRoomStore.getState().debates[room.key]?.round).toBe(2));
    publishThread(
      roomThread(thread.id, [
        "completed",
        "completed",
        "completed",
        phase === "started" ? "running" : "queued",
        "queued",
        "queued",
      ]),
    );
    if (phase === "started")
      await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
    store.setDebateEnabled(false);
    await vi.waitFor(() => expect(document.querySelector("[data-room-debate-banner]")).toBeNull());
    if (phase === "started") publishThread(roomThread(thread.id, Array(6).fill("completed")));
    await vi.waitFor(() => expect(useRoomStore.getState().debates[room.key]).toBeUndefined());
    await vi.waitFor(() =>
      expect(dispatchedCommands().filter((c) => c.type === "queued-run.cancel")).toHaveLength(
        phase === "started" ? 0 : 3,
      ),
    );
    expect(sends()).toHaveLength(3);
  },
);

it("keeps the next speaker after a failure and resumes only that queued run if held", async () => {
  const thread = roomThread("room-failure", ["running", "queued", "queued"]);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await renderRoom(thread);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
  using room = trackRoom(thread);
  const failed = roomThread(thread.id, ["failed", "failed", "queued"]);
  publishThread({
    ...failed,
    runs: failed.runs.map((run) => ({ ...run, queueHeld: run.status === "queued" })),
  });
  await page
    .getByRole("button", { name: "Continue with the next speaker" })
    .click({ timeout: 5000 });
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((c) => c.type === "queued-run.start")).toMatchObject([
      { runId: thread.runs[2]!.id },
    ]),
  );
  publishThread(roomThread(thread.id, ["failed", "failed", "running"]));
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
  expect(useRoomStore.getState().debates[room.key]).toBeDefined();
  publishThread(roomThread(thread.id, ["failed", "failed", "completed"]));
  await vi.waitFor(() => expect(useRoomStore.getState().debates[room.key]).toBeUndefined());
  expect(
    dispatchedCommands().filter(
      (c) => c.type === "queued-run.cancel" || c.type === "message.dispatch",
    ),
  ).toEqual([]);
});

it("lets the server advance after a failure without cancelling or dispatching another turn", async () => {
  const thread = roomThread("room-pass", ["running", "queued", "queued"]);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await renderRoom(thread);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
  using room = trackRoom(thread);
  useRoomStore.getState().setDebateEnabled(true);
  await expect.element(page.getByText("The room is debating")).toBeVisible();
  publishThread(roomThread(thread.id, ["failed", "running", "queued"]));
  await vi.waitFor(() =>
    expect(document.querySelectorAll("[data-thread-queue] li[aria-posinset]")).toHaveLength(1),
  );
  expect(useRoomStore.getState().debates[room.key]).toBeDefined();
  publishThread(roomThread(thread.id, ["failed", "completed", "completed"]));
  await vi.waitFor(() => expect(useRoomStore.getState().debates[room.key]?.round).toBe(2), {
    timeout: 5000,
  });
  expect(
    dispatchedCommands().filter(
      (c) => c.type === "queued-run.cancel" || c.type === "queued-run.start",
    ),
  ).toEqual([]);
  expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toHaveLength(3);
});

it("cancels an acknowledged room turn before the subscription catches up", async () => {
  const thread = roomThread("late-room", ["running", "queued", "queued"]);
  using _environment = installFakeEnvironment([roomThread(thread.id, ["running", "queued"])], {
    acceptCommands: true,
  });
  using _projection = answerRpc(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, () =>
    Effect.succeed(projectionOf(thread)),
  );
  await using _app = await renderRoom(thread);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
  using _room = trackRoom(thread);
  await page.getByRole("button", { name: "Stop generation" }).click();
  await vi.waitFor(() =>
    expect(
      dispatchedCommands().filter(
        (c) => c.type === "queued-run.cancel" || c.type === "thread.stop",
      ),
    ).toMatchObject([
      { type: "queued-run.cancel", runId: thread.runs[1]!.id },
      { type: "queued-run.cancel", runId: thread.runs[2]!.id },
      { type: "thread.stop" },
    ]),
  );
});
