import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentThread,
  EnvironmentThreadStructure,
  ThreadStructure,
  ThreadStructureTurnItem,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/shell";
import {
  NonNegativeInt,
  PositiveInt,
  type EnvironmentId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadProjection,
  type RunId,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadDetails, environmentThreadShells } from "../state/threads";
import {
  encodeRoomProviderInstanceId,
  extractSharedRoomRosterStamp,
  stripSharedRoomContext,
} from "./sharedRoomIdentity";
import {
  sharedRoomsByThreadIdAtom,
  useSharedRoomStore,
  type SharedRoomRecord,
} from "./sharedRoomStore";

function itemTime(item: object) {
  return "createdAt" in item
    ? toEpochMs(item.createdAt)
    : "startedAt" in item
      ? toEpochMs(item.startedAt)
      : 0;
}
function toEpochMs(value: unknown): number {
  if (DateTime.isDateTime(value)) return DateTime.toEpochMillis(value);
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === "number") return value;
  return 0;
}

const runOwnerByRoomAndRunId = new Map<string, EnvironmentId>();
const requestOwnerByRoomAndRequestId = new Map<string, EnvironmentId>();
const ingestedStampDigests = new Set<string>();

function maybeIngestRosterStampFromText(text: string): void {
  const stamp = extractSharedRoomRosterStamp(text);
  if (!stamp) return;
  const digest = `${stamp.roomId}:${stamp.members.map((m) => `${m.environmentId}=${m.username}:${m.color}`).join(",")}`;
  if (ingestedStampDigests.has(digest)) return;
  ingestedStampDigests.add(digest);
  queueMicrotask(() => {
    useSharedRoomStore.getState().ingestRosterStamp(stamp);
  });
}

export function resolveSharedRoomRunEnvironment(
  ref: ScopedThreadRef,
  runId: RunId | null | undefined,
): EnvironmentId {
  if (!runId) return ref.environmentId;
  return runOwnerByRoomAndRunId.get(`${ref.threadId}:${runId}`) ?? ref.environmentId;
}

export function resolveSharedRoomRequestEnvironment(
  ref: ScopedThreadRef,
  requestId: RuntimeRequestId | null | undefined,
): EnvironmentId {
  if (!requestId) return ref.environmentId;
  return requestOwnerByRoomAndRequestId.get(`${ref.threadId}:${requestId}`) ?? ref.environmentId;
}

/** Returns the active member refs whose shells exist on their server (plus `primaryRef` first). */
function activeRoomMemberRefs(
  get: Atom.AtomContext,
  primaryRef: ScopedThreadRef,
  room: SharedRoomRecord | undefined,
): ReadonlyArray<ScopedThreadRef> {
  if (!room || room.memberEnvironmentIds.length <= 1) return [primaryRef];
  const refs: ScopedThreadRef[] = [primaryRef];
  for (const envId of room.memberEnvironmentIds) {
    if (envId === primaryRef.environmentId) continue;
    const candidateRef = scopeThreadRef(envId, primaryRef.threadId);
    const shell = get(environmentThreadShells.quietThreadShellAtom(candidateRef));
    if (shell !== null) {
      refs.push(candidateRef);
    }
  }
  return refs;
}

function cleanUserText<T extends { readonly text: string }>(item: T): T {
  maybeIngestRosterStampFromText(item.text);
  const cleaned = stripSharedRoomContext(item.text);
  return cleaned === item.text ? item : { ...item, text: cleaned };
}

function cleanTurnItem<T extends { readonly type: string }>(item: T): T {
  if (item.type === "user_message" && "text" in item && typeof item.text === "string") {
    maybeIngestRosterStampFromText(item.text);
    const cleaned = stripSharedRoomContext(item.text);
    return cleaned === item.text ? item : { ...item, text: cleaned };
  }
  return item;
}

function mergeThreadStructures(
  hostEnvironmentId: EnvironmentId,
  parts: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projection: ThreadStructure;
  }>,
): ThreadStructure {
  const base = parts[0]!.projection;
  const allRuns: Array<{
    readonly environmentId: EnvironmentId;
    readonly run: ThreadStructure["runs"][number];
  }> = [];
  for (const part of parts) {
    for (const run of part.projection.runs) {
      const encodedInstanceId = encodeRoomProviderInstanceId(
        hostEnvironmentId,
        part.environmentId,
        run.providerInstanceId,
      );
      const encodedModelSelection =
        encodedInstanceId === run.modelSelection.instanceId
          ? run.modelSelection
          : { ...run.modelSelection, instanceId: encodedInstanceId };
      const mappedRun =
        encodedInstanceId === run.providerInstanceId && encodedModelSelection === run.modelSelection
          ? run
          : {
              ...run,
              providerInstanceId: encodedInstanceId,
              modelSelection: encodedModelSelection,
            };
      runOwnerByRoomAndRunId.set(`${base.thread.id}:${run.id}`, part.environmentId);
      allRuns.push({ environmentId: part.environmentId, run: mappedRun });
    }
  }

  allRuns.sort((a, b) => {
    const diff = toEpochMs(a.run.requestedAt) - toEpochMs(b.run.requestedAt);
    return diff !== 0 ? diff : a.run.ordinal - b.run.ordinal;
  });

  const runOrderById = new Map<string, number>();
  const mergedRuns = allRuns.map(({ run }, index) => {
    const ordinal = PositiveInt.make(index + 1);
    runOrderById.set(run.id, index + 1);
    return run.ordinal === ordinal ? run : { ...run, ordinal };
  });

  const mergedMessages = parts
    .flatMap((part) =>
      part.projection.messages.map((msg) => (msg.role === "user" ? cleanUserText(msg) : msg)),
    )
    .sort((a, b) => {
      const timeDiff = itemTime(a) - itemTime(b);
      if (timeDiff !== 0) return timeDiff;
      const runA = a.runId ? (runOrderById.get(a.runId) ?? 0) : 0;
      const runB = b.runId ? (runOrderById.get(b.runId) ?? 0) : 0;
      if (runA !== runB) return runA - runB;
      if (a.role !== b.role) return a.role === "user" ? -1 : 1;
      return 0;
    });

  const mergedTurnItems: ThreadStructureTurnItem[] = parts
    .flatMap((part) => part.projection.turnItems.map((item) => cleanTurnItem(item)))
    .sort((a, b) => {
      const timeDiff = itemTime(a) - itemTime(b);
      if (timeDiff !== 0) return timeDiff;
      const runA = a.runId ? (runOrderById.get(a.runId) ?? 0) : 0;
      const runB = b.runId ? (runOrderById.get(b.runId) ?? 0) : 0;
      return runA - runB;
    });

  const mergedVisibleTurnItems: ThreadStructureVisibleTurnItem[] = parts
    .flatMap((part) =>
      part.projection.visibleTurnItems.map((projected) => {
        const cleanedItem = cleanTurnItem(projected.item);
        return cleanedItem === projected.item ? projected : { ...projected, item: cleanedItem };
      }),
    )
    .sort((a, b) => {
      const timeDiff = itemTime(a.item) - itemTime(b.item);
      if (timeDiff !== 0) return timeDiff;
      const runA = a.item.runId ? (runOrderById.get(a.item.runId) ?? 0) : 0;
      const runB = b.item.runId ? (runOrderById.get(b.item.runId) ?? 0) : 0;
      if (runA !== runB) return runA - runB;
      return a.position - b.position;
    })
    .map((projected, index) => {
      const position = NonNegativeInt.make(index);
      return projected.position === position ? projected : { ...projected, position };
    });

  const mergedRuntimeRequests = parts.flatMap((part) => {
    for (const req of part.projection.runtimeRequests) {
      requestOwnerByRoomAndRequestId.set(`${base.thread.id}:${req.id}`, part.environmentId);
    }
    return part.projection.runtimeRequests;
  });

  return {
    ...base,
    runs: mergedRuns,
    attempts: parts.flatMap((part) => part.projection.attempts),
    nodes: parts.flatMap((part) => part.projection.nodes),
    subagents: parts.flatMap((part) => part.projection.subagents),
    providerSessions: parts.flatMap((part) => part.projection.providerSessions),
    providerThreads: parts.flatMap((part) => part.projection.providerThreads),
    providerTurns: parts.flatMap((part) => part.projection.providerTurns),
    runtimeRequests: mergedRuntimeRequests,
    messages: mergedMessages,
    plans: parts.flatMap((part) => part.projection.plans),
    turnItems: mergedTurnItems,
    visibleTurnItems: mergedVisibleTurnItems,
  };
}

function mergeProjectedTurnItems(
  parts: ReadonlyArray<ReadonlyArray<OrchestrationV2ProjectedTurnItem>>,
): ReadonlyArray<OrchestrationV2ProjectedTurnItem> {
  if (parts.length === 1) {
    const single = parts[0]!;
    let changed = false;
    const cleaned = single.map((projected) => {
      const item = cleanTurnItem(projected.item);
      if (item !== projected.item) {
        changed = true;
        return { ...projected, item };
      }
      return projected;
    });
    return changed ? cleaned : single;
  }
  return parts
    .flatMap((items) =>
      items.map((projected) => {
        const cleanedItem = cleanTurnItem(projected.item);
        return cleanedItem === projected.item ? projected : { ...projected, item: cleanedItem };
      }),
    )
    .sort((a, b) => {
      const timeDiff = itemTime(a.item) - itemTime(b.item);
      return timeDiff !== 0 ? timeDiff : a.position - b.position;
    })
    .map((projected, index) => {
      const position = NonNegativeInt.make(index);
      return projected.position === position ? projected : { ...projected, position };
    });
}

export const sharedQuietThreadAtom = Atom.family((ref: ScopedThreadRef) =>
  Atom.make((get): EnvironmentThreadStructure | null => {
    const rooms = get(sharedRoomsByThreadIdAtom);
    const room = rooms.get(ref.threadId);
    const memberRefs = activeRoomMemberRefs(get, ref, room);
    if (memberRefs.length <= 1) {
      const single = get(environmentThreadDetails.quietThreadAtom(ref));
      if (!single) return null;
      // Still scan for an incoming roster stamp in case a friend started a shared room with us.
      for (const message of single.projection.messages) {
        if (message.role === "user") maybeIngestRosterStampFromText(message.text);
      }
      const hasContextPrefix = single.projection.messages.some(
        (m) => m.role === "user" && m.text.startsWith("[SharedRoomContext]"),
      );
      if (!hasContextPrefix) return single;
      return {
        environmentId: ref.environmentId,
        projection: mergeThreadStructures(ref.environmentId, [single]),
      };
    }

    const loadedParts: Array<{
      readonly environmentId: EnvironmentId;
      readonly projection: ThreadStructure;
    }> = [];
    for (const memberRef of memberRefs) {
      const loaded = get(environmentThreadDetails.quietThreadAtom(memberRef));
      if (loaded) loadedParts.push(loaded);
    }
    if (loadedParts.length === 0) return null;
    return {
      environmentId: ref.environmentId,
      projection: mergeThreadStructures(ref.environmentId, loadedParts),
    };
  }).pipe(Atom.withLabel(`shared-room-quiet-thread:${scopedThreadKey(ref)}`)),
);

export const sharedThreadAtom = Atom.family((ref: ScopedThreadRef) =>
  Atom.make((get): EnvironmentThread | null => {
    const rooms = get(sharedRoomsByThreadIdAtom);
    const room = rooms.get(ref.threadId);
    const memberRefs = activeRoomMemberRefs(get, ref, room);
    const primary = get(environmentThreadDetails.threadAtom(ref));
    if (memberRefs.length <= 1 || !primary) return primary;
    const loadedParts: Array<{
      readonly environmentId: EnvironmentId;
      readonly projection: OrchestrationV2ThreadProjection;
    }> = [];
    for (const memberRef of memberRefs) {
      const loaded = get(environmentThreadDetails.threadAtom(memberRef));
      if (loaded) loadedParts.push(loaded);
    }
    if (loadedParts.length <= 1) return primary;
    const mergedStructure = mergeThreadStructures(ref.environmentId, loadedParts);
    const mergedVisible = mergeProjectedTurnItems(
      loadedParts.map((part) => part.projection.visibleTurnItems),
    );
    return {
      environmentId: ref.environmentId,
      projection: {
        ...primary.projection,
        runs: mergedStructure.runs,
        attempts: mergedStructure.attempts,
        nodes: mergedStructure.nodes,
        subagents: mergedStructure.subagents,
        providerSessions: mergedStructure.providerSessions,
        providerThreads: mergedStructure.providerThreads,
        providerTurns: mergedStructure.providerTurns,
        runtimeRequests: mergedStructure.runtimeRequests,
        messages: mergedStructure.messages,
        plans: mergedStructure.plans,
        turnItems: loadedParts
          .flatMap((part) => part.projection.turnItems.map((item) => cleanTurnItem(item)))
          .sort((a, b) => itemTime(a) - itemTime(b)),
        visibleTurnItems: mergedVisible as OrchestrationV2ThreadProjection["visibleTurnItems"],
      },
    };
  }).pipe(Atom.withLabel(`shared-room-thread:${scopedThreadKey(ref)}`)),
);

export const sharedTimelineVisibleTurnItemsAtom = Atom.family((ref: ScopedThreadRef) =>
  Atom.make((get): ReadonlyArray<OrchestrationV2ProjectedTurnItem> => {
    const rooms = get(sharedRoomsByThreadIdAtom);
    const room = rooms.get(ref.threadId);
    const memberRefs = activeRoomMemberRefs(get, ref, room);
    if (memberRefs.length <= 1) {
      return mergeProjectedTurnItems([
        get(environmentThreadDetails.timelineVisibleTurnItemsAtom(ref)),
      ]);
    }
    return mergeProjectedTurnItems(
      memberRefs.map((memberRef) =>
        get(environmentThreadDetails.timelineVisibleTurnItemsAtom(memberRef)),
      ),
    );
  }).pipe(Atom.withLabel(`shared-room-timeline-visible-items:${scopedThreadKey(ref)}`)),
);

export const sharedVisibleTurnItemsAtom = Atom.family((ref: ScopedThreadRef) =>
  Atom.make((get): ReadonlyArray<OrchestrationV2ProjectedTurnItem> => {
    const rooms = get(sharedRoomsByThreadIdAtom);
    const room = rooms.get(ref.threadId);
    const memberRefs = activeRoomMemberRefs(get, ref, room);
    if (memberRefs.length <= 1) {
      return mergeProjectedTurnItems([get(environmentThreadDetails.visibleTurnItemsAtom(ref))]);
    }
    return mergeProjectedTurnItems(
      memberRefs.map((memberRef) => get(environmentThreadDetails.visibleTurnItemsAtom(memberRef))),
    );
  }).pipe(Atom.withLabel(`shared-room-visible-items:${scopedThreadKey(ref)}`)),
);

export const sharedAssistantMessageTextAtom = Atom.family(
  (key: { readonly ref: ScopedThreadRef; readonly itemId: string }) =>
    Atom.make((get): string | null => {
      const primary = get(environmentThreadDetails.assistantMessageTextAtom(key.ref, key.itemId));
      if (primary !== null) return primary;
      const rooms = get(sharedRoomsByThreadIdAtom);
      const room = rooms.get(key.ref.threadId);
      const memberRefs = activeRoomMemberRefs(get, key.ref, room);
      for (const memberRef of memberRefs) {
        if (memberRef.environmentId === key.ref.environmentId) continue;
        const text = get(environmentThreadDetails.assistantMessageTextAtom(memberRef, key.itemId));
        if (text !== null) return text;
      }
      return null;
    }).pipe(Atom.withLabel(`shared-room-assistant-text:${scopedThreadKey(key.ref)}:${key.itemId}`)),
);

export function readSharedThreadTurnItems(ref: ScopedThreadRef) {
  return appAtomRegistry.get(sharedQuietThreadAtom(ref))?.projection.visibleTurnItems ?? [];
}
