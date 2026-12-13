import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, MessageId, ThreadId, type AssistantCitation } from "@t3tools/contracts";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import { expect, it } from "vite-plus/test";

import {
  appendCitationToDraftPrompt,
  quoteCitationToOpenSideChat,
  resolveOpenSideChats,
} from "../components/chat/openSideChats";
import { useComposerDraftStore } from "../composerDraftStore";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { selectThreadRightPanelState } from "../rightPanelStore";
import { openSideThread, resolveThreadOpenRoute } from "./sideChatPane";

const environmentId = EnvironmentId.make("environment:test");
const mainRef = scopeThreadRef(environmentId, ThreadId.make("main"));
const sideChatRef = scopeThreadRef(environmentId, ThreadId.make("side-chat"));

it("routes a side chat to its parent with the side chat tab active", () => {
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  const route = resolveThreadOpenRoute(
    sideChatRef,
    { lineage: { sideChat: true, parentThreadId: mainRef.threadId } as never },
    false,
  );

  expect(route).toEqual(mainRef);
  expect(
    selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, mainRef)?.id,
  ).toBe("thread:side-chat");
  expect(
    resolveThreadOpenRoute(
      mainRef,
      { lineage: { sideChat: false, parentThreadId: null } as never },
      false,
    ),
  ).toBe(mainRef);
});

it("opens a side thread beside the thread the click was in, or in its place", () => {
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  const navigated: unknown[] = [];
  const open = (
    input: Pick<Parameters<typeof openSideThread>[0], "threadRef" | "panelRef" | "intent">,
  ) => openSideThread({ ...input, navigate: (ref) => void navigated.push(ref) });
  const surfaces = () =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, mainRef).surfaces;

  expect(open({ threadRef: sideChatRef, panelRef: mainRef, intent: "primary" })).toBe("panel");
  expect(surfaces().map((surface) => surface.id)).toEqual(["thread:side-chat"]);
  expect(navigated).toEqual([]);

  expect(open({ threadRef: sideChatRef, panelRef: mainRef, intent: "alternate" })).toBe("main");
  expect(navigated).toEqual([sideChatRef]);

  // No panel shows a thread beside itself, of another environment, or where there is none.
  const elsewhere = scopeThreadRef(EnvironmentId.make("environment:other"), sideChatRef.threadId);
  expect(open({ threadRef: mainRef, panelRef: mainRef, intent: "panel" })).toBe("main");
  expect(open({ threadRef: elsewhere, panelRef: mainRef, intent: "panel" })).toBe("main");
  expect(open({ threadRef: sideChatRef, panelRef: null, intent: "panel" })).toBe("main");
  expect(navigated).toEqual([sideChatRef, mainRef, elsewhere, sideChatRef]);
  expect(surfaces()).toHaveLength(1);
});

it("lists only live open side chats and quotes into an open side chat without resetting it", () => {
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState());

  const secondSideChatRef = scopeThreadRef(environmentId, ThreadId.make("side-chat-2"));
  const subagentRef = scopeThreadRef(environmentId, ThreadId.make("subagent-1"));
  useRightPanelStore.getState().openThread(mainRef, sideChatRef.threadId);
  useRightPanelStore.getState().openThread(mainRef, secondSideChatRef.threadId);
  useRightPanelStore.getState().openThread(mainRef, subagentRef.threadId);

  const panel = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, mainRef);
  const shells = new Map([
    [
      sideChatRef.threadId,
      {
        title: "First side chat",
        deletedAt: null,
        source: {
          lineage: {
            rootThreadId: mainRef.threadId,
            parentThreadId: mainRef.threadId,
            relationshipToParent: "fork" as const,
            sideChat: true,
          },
        },
      },
    ],
    [
      secondSideChatRef.threadId,
      {
        title: "Second side chat",
        deletedAt: null,
        source: {
          lineage: {
            rootThreadId: mainRef.threadId,
            parentThreadId: mainRef.threadId,
            relationshipToParent: "fork" as const,
            sideChat: true,
          },
        },
      },
    ],
    [
      subagentRef.threadId,
      {
        title: "Worker subagent",
        deletedAt: null,
        source: {
          lineage: {
            rootThreadId: mainRef.threadId,
            parentThreadId: mainRef.threadId,
            relationshipToParent: "subagent" as const,
            sideChat: false,
          },
        },
      },
    ],
  ]);

  const open = resolveOpenSideChats({
    parentRef: mainRef,
    panel,
    readShell: (ref) => shells.get(ref.threadId) ?? null,
  });
  expect(open.map((entry) => ({ id: entry.threadId, title: entry.title }))).toEqual([
    { id: sideChatRef.threadId, title: "First side chat" },
    { id: secondSideChatRef.threadId, title: "Second side chat" },
  ]);

  const citation: AssistantCitation = {
    version: 1,
    ...mainRef,
    messageId: MessageId.make("msg-1"),
    text: "important clause",
    start: 10,
    end: 26,
    prefix: "before ",
    suffix: " after",
    artifact: {
      fence: 12,
      digest: "a".repeat(64),
      view: "code",
    },
  };

  expect(appendCitationToDraftPrompt("", citation)).toContain("t3-citation://v1/");
  useComposerDraftStore.getState().setPrompt(sideChatRef, "Can you explain");
  expect(quoteCitationToOpenSideChat(mainRef, sideChatRef.threadId, citation)).toBe(true);

  const updatedPrompt =
    useComposerDraftStore.getState().getComposerDraft(sideChatRef)?.prompt ?? "";
  expect(updatedPrompt.startsWith("Can you explain [Assistant quote](")).toBe(true);
  const parsed = collectAssistantCitations(updatedPrompt);
  expect(parsed).toHaveLength(1);
  expect(parsed[0]!.citation.artifact).toEqual({
    fence: 12,
    digest: "a".repeat(64),
    view: "code",
  });
  expect(
    selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, mainRef)?.id,
  ).toBe(`thread:${sideChatRef.threadId}`);
  expect(
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, mainRef).surfaces,
  ).toHaveLength(3);
});
