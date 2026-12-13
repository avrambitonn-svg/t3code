import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { AssistantCitation, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { formatAssistantCitationForComposer } from "../../composer-logic";
import { useComposerDraftStore } from "../../composerDraftStore";
import { type ThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { useThreadSideChats } from "../../state/entities";

export interface OpenSideChatTarget {
  readonly threadId: ThreadId;
  readonly ref: ScopedThreadRef;
  readonly title: string;
  readonly isActive: boolean;
}

type SideChatShellSummary = {
  readonly title: string;
  readonly deletedAt: EnvironmentThreadShell["deletedAt"];
  readonly source: Parameters<typeof sideThreadKindOf>[0];
};

export function resolveOpenSideChats(input: {
  readonly parentRef: ScopedThreadRef | null;
  readonly panel: Pick<ThreadRightPanelState, "surfaces" | "activeSurfaceId"> | undefined;
  readonly readShell: (ref: ScopedThreadRef) => SideChatShellSummary | null;
}): ReadonlyArray<OpenSideChatTarget> {
  const { parentRef, panel, readShell } = input;
  if (!parentRef || !panel) return [];
  const targets: OpenSideChatTarget[] = [];
  for (const surface of panel.surfaces) {
    if (surface.kind !== "thread") continue;
    const ref = scopeThreadRef(parentRef.environmentId, surface.threadId);
    const shell = readShell(ref);
    if (!shell || shell.deletedAt !== null) continue;
    if (sideThreadKindOf(shell.source) !== "side-chat") continue;
    targets.push({
      threadId: surface.threadId,
      ref,
      title: shell.title,
      isActive: panel.activeSurfaceId === surface.id,
    });
  }
  return targets;
}

export function appendCitationToDraftPrompt(
  existingPrompt: string,
  citation: AssistantCitation,
): string {
  const formatted = formatAssistantCitationForComposer(citation);
  if (existingPrompt.length === 0) return formatted;
  return `${existingPrompt}${/\s$/.test(existingPrompt) ? "" : " "}${formatted}`;
}

/** Appends a citation to an already-open side chat's draft and brings its tab into view. */
export function quoteCitationToOpenSideChat(
  parentRef: ScopedThreadRef,
  targetThreadId: ThreadId,
  citation: AssistantCitation,
): boolean {
  const targetRef = scopeThreadRef(parentRef.environmentId, targetThreadId);
  const drafts = useComposerDraftStore.getState();
  const existing = drafts.getComposerDraft(targetRef)?.prompt ?? "";
  drafts.setPrompt(targetRef, appendCitationToDraftPrompt(existing, citation));
  useRightPanelStore.getState().openThread(parentRef, targetThreadId);
  return true;
}

/** Handles ArrowUp/ArrowDown/Home/End/Escape navigation inside an inline role="menu" chooser. */
export function handleSideChatMenuKeyDown(
  event: ReactKeyboardEvent<HTMLElement>,
  options: {
    readonly onClose: () => void;
    readonly returnFocusTo?: HTMLElement | null;
  },
): void {
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'),
  );
  if (items.length === 0) return;
  const active = event.currentTarget.ownerDocument.activeElement;
  const currentIndex = active instanceof HTMLButtonElement ? items.indexOf(active) : -1;
  switch (event.key) {
    case "ArrowDown": {
      event.preventDefault();
      event.stopPropagation();
      const next = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
      items[next]?.focus({ preventScroll: true });
      break;
    }
    case "ArrowUp": {
      event.preventDefault();
      event.stopPropagation();
      const prev = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
      items[prev]?.focus({ preventScroll: true });
      break;
    }
    case "Home": {
      event.preventDefault();
      event.stopPropagation();
      items[0]?.focus({ preventScroll: true });
      break;
    }
    case "End": {
      event.preventDefault();
      event.stopPropagation();
      items[items.length - 1]?.focus({ preventScroll: true });
      break;
    }
    case "Escape": {
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      options.onClose();
      options.returnFocusTo?.focus({ preventScroll: true });
      break;
    }
  }
}

export function useOpenSideChats(
  parentRef: ScopedThreadRef | null,
): ReadonlyArray<OpenSideChatTarget> {
  const parentKey = parentRef ? scopedThreadKey(parentRef) : null;
  const panel = useRightPanelStore((state) =>
    parentKey ? state.byThreadKey[parentKey] : undefined,
  );
  const hasThreadSurfaces = Boolean(panel?.surfaces.some((surface) => surface.kind === "thread"));
  const sideChats = useThreadSideChats(parentRef !== null && hasThreadSurfaces ? parentRef : null);
  if (!parentRef || !panel || !hasThreadSurfaces) return [];
  const byKey = new Map<string, EnvironmentThreadShell>();
  for (const shell of sideChats) {
    byKey.set(scopedThreadKey({ environmentId: shell.environmentId, threadId: shell.id }), shell);
  }
  return resolveOpenSideChats({
    parentRef,
    panel,
    readShell: (ref) => byKey.get(scopedThreadKey(ref)) ?? null,
  });
}
