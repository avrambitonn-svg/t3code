import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand, type AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  clampManagedRuntimeMode,
  type ChatAttachment,
  type UploadChatAttachment,
  type OrchestrationMessageContext,
  type EnvironmentId,
  type MessageId,
  type ModelSelection,
  type ProjectId,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ScopedThreadRef,
  type ServerProvider,
  type ServerSettings,
  type ThreadId,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useEffect } from "react";
import { create } from "zustand";

import type {
  ComposerFileAttachment,
  ComposerImageAttachment,
  DraftId,
} from "../composerDraftStore";
import { readFileAsDataUrl, withMessageContext } from "../components/ChatView.logic";
import {
  parseRoomTurn,
  ROOM_CONSENSUS_MARK,
  roomRoleForSeat,
  roomSummaryText,
  roomTurnText,
  type RoomRole,
} from "../components/chat/roomProtocol";
import { newMessageId } from "../lib/utils";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "../providerInstances";
import { useRoomStore, type RoomRoundLimit } from "../roomStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects, readThreadShell, useQuietThreadProjection } from "../state/entities";
import {
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import {
  EMPTY_SERVER_PROVIDERS,
  environmentServerConfigsAtom,
  serverEnvironment,
} from "../state/server";
import { environmentThreadDetails, threadEnvironment } from "../state/threads";
import {
  decodeRoomProviderInstanceId,
  encodeRoomProviderInstanceId,
  formatSharedRoomContextBlock,
  stripSharedRoomContext,
  type RoomAgentOwner,
  type SharedRoomRosterStamp,
} from "./sharedRoomIdentity";
import { sharedQuietThreadAtom } from "./sharedRoomProjection";
import {
  findSharedRoomForTarget,
  resolveRoomMemberDisplay,
  sharedRoomsByThreadIdAtom,
  useSharedRoomStore,
  type FriendMemberProfile,
  type SharedRoomRecord,
} from "./sharedRoomStore";

export function buildSharedRoomProviderEntries(input: {
  readonly hostEnvironmentId: EnvironmentId;
  readonly room: SharedRoomRecord | null;
  readonly localEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly settingsByEnvironment: ReadonlyMap<EnvironmentId, ServerSettings>;
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly selfUsername: string;
  readonly selfColor: string;
  readonly friendProfiles: Readonly<Record<string, FriendMemberProfile>>;
  readonly localProjectId: ProjectId | null;
}): {
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
} {
  const { room, hostEnvironmentId } = input;
  if (!room) {
    return {
      entries: input.localEntries,
      providerStatuses: input.localEntries.map((entry) => entry.snapshot),
    };
  }

  const orderedEnvIds: EnvironmentId[] = [
    hostEnvironmentId,
    ...room.memberEnvironmentIds.filter((id) => id !== hostEnvironmentId),
  ];

  const combinedEntries: ProviderInstanceEntry[] = [];
  for (const memberEnvId of orderedEnvIds) {
    const fallbackLabel = input.environmentLabels.get(memberEnvId) ?? "";
    const memberDisplay = resolveRoomMemberDisplay({
      environmentId: memberEnvId,
      primaryEnvironmentId: input.primaryEnvironmentId,
      fallbackLabel,
      selfUsername: input.selfUsername,
      selfColor: input.selfColor,
      friendProfiles: input.friendProfiles,
      room,
    });

    const sourceEntries =
      memberEnvId === hostEnvironmentId
        ? input.localEntries
        : (() => {
            const providers = input.providersByEnvironment.get(memberEnvId) ?? [];
            const settings = input.settingsByEnvironment.get(memberEnvId);
            if (!settings || providers.length === 0) return [];
            return providerInstanceEntriesFor(providers, settings, null);
          })();

    for (const rawEntry of sourceEntries) {
      const rawInstanceId = rawEntry.owner?.rawInstanceId ?? rawEntry.instanceId;
      const virtualInstanceId = encodeRoomProviderInstanceId(
        hostEnvironmentId,
        memberEnvId,
        rawInstanceId,
      );
      const owner: RoomAgentOwner = {
        environmentId: memberEnvId,
        rawInstanceId,
        username: memberDisplay.username,
        initial: memberDisplay.initial,
        color: memberDisplay.color,
        isSelf: memberDisplay.isSelf,
      };
      const snapshot =
        rawEntry.snapshot.instanceId === virtualInstanceId
          ? rawEntry.snapshot
          : { ...rawEntry.snapshot, instanceId: virtualInstanceId };
      combinedEntries.push({
        ...rawEntry,
        instanceId: virtualInstanceId,
        snapshot,
        owner,
      });
    }
  }

  return {
    entries: combinedEntries,
    providerStatuses: combinedEntries.map((entry) => entry.snapshot),
  };
}

/** Reactive hook returning all provider entries in a thread/draft (across all connected room members). */
export function useRoomAwareProviderEntries(
  environmentId: EnvironmentId,
  target?: {
    readonly threadId?: ThreadId | null | undefined;
    readonly draftId?: DraftId | null | undefined;
  },
): ReadonlyArray<ProviderInstanceEntry> {
  const localProviders =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const localSettings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const providersByEnvironment = useEnvironmentProviders();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const roomsById = useSharedRoomStore((s) => s.roomsById);
  const selfUsername = useSharedRoomStore((s) => s.selfUsername);
  const selfColor = useSharedRoomStore((s) => s.selfColor);
  const friendProfiles = useSharedRoomStore((s) => s.friendProfiles);

  const localEntries = localSettings
    ? providerInstanceEntriesFor(localProviders, localSettings, null)
    : [];
  const room = target ? findSharedRoomForTarget(roomsById, target) : null;
  if (!room) return localEntries;

  const settingsByEnvironment = new Map<EnvironmentId, ServerSettings>();
  const environmentLabels = new Map<EnvironmentId, string>();
  for (const env of environments) {
    environmentLabels.set(env.environmentId, env.label);
    if (env.serverConfig?.settings) {
      settingsByEnvironment.set(env.environmentId, env.serverConfig.settings);
    }
  }

  return buildSharedRoomProviderEntries({
    hostEnvironmentId: environmentId,
    room,
    localEntries,
    providersByEnvironment,
    settingsByEnvironment,
    environmentLabels,
    primaryEnvironmentId,
    selfUsername,
    selfColor,
    friendProfiles,
    localProjectId: null,
  }).entries;
}

export function buildSharedRoomRosterStamp(input: {
  readonly room: SharedRoomRecord;
  readonly threadId: ThreadId;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
}): SharedRoomRosterStamp {
  const store = useSharedRoomStore.getState();
  return {
    roomId: input.room.roomId,
    title: input.room.title,
    hostEnvironmentId: input.room.hostEnvironmentId,
    threadId: input.threadId,
    members: input.room.memberEnvironmentIds.map((envId) => {
      const display = resolveRoomMemberDisplay({
        environmentId: envId,
        primaryEnvironmentId: input.primaryEnvironmentId,
        fallbackLabel: input.environmentLabels.get(envId) ?? "",
        selfUsername: store.selfUsername,
        selfColor: store.selfColor,
        friendProfiles: store.friendProfiles,
        room: input.room,
      });
      return {
        environmentId: envId,
        username: display.username,
        color: display.color,
      };
    }),
  };
}

function buildUnseenTranscriptLinesForEnvironment(
  hostRef: ScopedThreadRef,
  targetEnvironmentId: EnvironmentId,
  providerEntries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyArray<string> {
  const merged = appAtomRegistry.get(sharedQuietThreadAtom(hostRef));
  if (!merged) return [];
  const targetRef = scopeThreadRef(targetEnvironmentId, hostRef.threadId);
  const targetLocal = appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(targetRef));
  const seenMessageIds = new Set(targetLocal?.projection.messages.map((m) => m.id) ?? []);
  const seenRunIds = new Set(targetLocal?.projection.runs.map((r) => r.id) ?? []);

  const lines: string[] = [];
  for (const message of merged.projection.messages) {
    if (seenMessageIds.has(message.id)) continue;
    if (message.runId && seenRunIds.has(message.runId)) continue;
    if (message.role === "user") {
      if (parseRoomTurn(message.text) !== null) continue;
      const clean = stripSharedRoomContext(message.text).trim();
      if (clean.length > 0) {
        lines.push(`[User]: ${clean}`);
      }
    } else if (message.role === "assistant") {
      const clean = message.text.trim();
      if (clean.length === 0) continue;
      const run = message.runId
        ? merged.projection.runs.find((candidate) => candidate.id === message.runId)
        : undefined;
      const entry = run
        ? providerEntries.find((candidate) => candidate.instanceId === run.providerInstanceId)
        : undefined;
      const model = entry?.models.find((m) => m.slug === run?.modelSelection.model);
      const speakerName = entry
        ? `${model?.name ?? run?.modelSelection.model ?? entry.displayName} (${entry.owner ? `${entry.displayName} · ${entry.owner.username}` : entry.displayName})`
        : (run?.modelSelection.model ?? "Assistant");
      lines.push(`[${speakerName}]: ${clean}`);
    }
  }
  // Cap unseen context to the last 16 entries so prompts stay bounded on long threads.
  return lines.slice(-16);
}

async function resolveOrCreateProjectForEnvironment(
  targetEnvironmentId: EnvironmentId,
  preferredProject: EnvironmentProject,
): Promise<ProjectId | null> {
  const existingProjects = readProjects().filter(
    (project) => project.environmentId === targetEnvironmentId,
  );
  const byRepo =
    preferredProject.repositoryIdentity != null
      ? existingProjects.find(
          (project) =>
            project.repositoryIdentity != null &&
            project.repositoryIdentity.canonicalKey ===
              preferredProject.repositoryIdentity?.canonicalKey,
        )
      : undefined;
  if (byRepo) return byRepo.id;
  return existingProjects.find((project) => project.isScratch)?.id ?? null;
}

async function prepareAttachmentsForMemberEnvironment(input: {
  readonly targetEnvironmentId: EnvironmentId;
  readonly hostEnvironmentId: EnvironmentId;
  readonly hostAttachments: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
  readonly rawAttachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>;
}): Promise<ReadonlyArray<ChatAttachment | UploadChatAttachment>> {
  if (input.targetEnvironmentId === input.hostEnvironmentId) {
    return input.hostAttachments;
  }
  const result: UploadChatAttachment[] = [];
  for (const attachment of input.rawAttachments) {
    if (attachment.type === "image") {
      result.push({
        type: "image",
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        dataUrl: await readFileAsDataUrl(attachment.file),
        ...(attachment.source ? { source: attachment.source } : {}),
      });
      continue;
    }
    throw new Error("יש לשלוח קבצים מצורפים בסביבת המארח בלבד.");
  }
  return result;
}

function clampRuntimeModeForEnvironment(
  environmentId: EnvironmentId,
  requested: RuntimeMode,
): RuntimeMode {
  return (
    clampManagedRuntimeMode(
      appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.managedPolicy,
      requested,
    ) ?? requested
  );
}

export interface SharedRoomSeatTarget {
  readonly virtualSelection: ModelSelection;
  readonly targetEnvironmentId: EnvironmentId;
  readonly nativeSelection: ModelSelection;
  readonly label: string;
  readonly role?: RoomRole | undefined;
  readonly formattedFirstTurnText: string;
}

export interface CrossEnvRoomSequence {
  readonly hostEnvironmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly preferredProject: EnvironmentProject;
  readonly seats: ReadonlyArray<SharedRoomSeatTarget>;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly rosterStamp: SharedRoomRosterStamp;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly debateEnabled: boolean;
  readonly roundLimit: RoomRoundLimit;
  readonly summaryEnabled: boolean;
  readonly round: number;
  /** Index inside `seats` currently running (0-based), or `"summary"` during closing summary. */
  readonly activeSeatIndex: number | "summary";
  readonly activeMessageId: MessageId;
}

interface CrossEnvRoomQueueStore {
  readonly sequences: Readonly<Record<string, CrossEnvRoomSequence>>;
  readonly setSequence: (threadKey: string, sequence: CrossEnvRoomSequence) => void;
  readonly removeSequence: (threadKey: string) => void;
}

export const useCrossEnvRoomQueueStore = create<CrossEnvRoomQueueStore>((set) => ({
  sequences: {},
  setSequence: (threadKey, sequence) =>
    set((state) => ({ sequences: { ...state.sequences, [threadKey]: sequence } })),
  removeSequence: (threadKey) =>
    set((state) => {
      if (!(threadKey in state.sequences)) return state;
      const { [threadKey]: _removed, ...rest } = state.sequences;
      return { sequences: rest };
    }),
}));

async function dispatchSeatOnMemberEnvironment(input: {
  readonly hostRef: ScopedThreadRef;
  readonly targetEnvironmentId: EnvironmentId;
  readonly nativeSelection: ModelSelection;
  readonly title: string;
  readonly preferredProject: EnvironmentProject;
  readonly messageId: MessageId;
  readonly rawText: string;
  readonly attachments: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
  readonly context?: OrchestrationMessageContext | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly rosterStamp: SharedRoomRosterStamp;
  readonly isRoomHandOff: boolean;
  readonly createdAt?: string | undefined;
}): Promise<AtomCommandResult<unknown, unknown>> {
  const unseenLines = buildUnseenTranscriptLinesForEnvironment(
    input.hostRef,
    input.targetEnvironmentId,
    input.providerEntries,
  );
  const effectiveRuntimeMode = clampRuntimeModeForEnvironment(
    input.targetEnvironmentId,
    input.runtimeMode,
  );

  // For `[Room · ...]` hand-offs, keep `[Room · ...]` at index 0 so `parseRoomTurn` matches!
  const textWithContext = input.isRoomHandOff
    ? unseenLines.length > 0
      ? `${input.rawText}\n\nShared room messages you have not seen yet:\n${unseenLines.join("\n")}`
      : input.rawText
    : `${formatSharedRoomContextBlock({
        transcriptLines: unseenLines,
        roster: input.rosterStamp,
      })}${input.rawText}`;

  const targetRef = scopeThreadRef(input.targetEnvironmentId, input.hostRef.threadId);
  const targetShellExists = readThreadShell(targetRef) !== null;
  let bootstrap:
    | {
        readonly createThread: {
          readonly projectId: ProjectId;
          readonly title: string;
          readonly modelSelection: ModelSelection;
          readonly runtimeMode: RuntimeMode;
          readonly interactionMode: ProviderInteractionMode;
          readonly branch: null;
          readonly worktreePath: null;
          readonly createdAt: string;
        };
      }
    | undefined;

  if (!targetShellExists) {
    const projectId = await resolveOrCreateProjectForEnvironment(
      input.targetEnvironmentId,
      input.preferredProject,
    );
    if (!projectId) {
      return {
        _tag: "Failure",
        cause: new Error("Could not find or create a workspace on the friend's T3 Code."),
      } as unknown as AtomCommandResult<unknown, unknown>;
    }
    bootstrap = {
      createThread: {
        projectId,
        title: input.title,
        modelSelection: input.nativeSelection,
        runtimeMode: effectiveRuntimeMode,
        interactionMode: input.interactionMode,
        branch: null,
        worktreePath: null,
        createdAt: input.createdAt ?? new Date().toISOString(),
      },
    };
  }

  return runAtomCommand(
    appAtomRegistry,
    threadEnvironment.startTurn,
    {
      environmentId: input.targetEnvironmentId,
      input: {
        threadId: input.hostRef.threadId,
        message: {
          messageId: input.messageId,
          role: "user",
          attachments: input.attachments,
          ...withMessageContext({
            text: textWithContext,
            context:
              input.targetEnvironmentId === input.hostRef.environmentId ? input.context : undefined,
          }),
        },
        modelSelection: input.nativeSelection,
        titleSeed: input.title,
        runtimeMode: effectiveRuntimeMode,
        interactionMode: input.interactionMode,
        dispatchMode: "queue",
        ...(bootstrap ? { bootstrap } : {}),
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      },
    },
    { reportFailure: false },
  );
}

/**
 * Dispatches a single-agent or multi-agent room turn across member environments in a Shared Room.
 */
export async function startSharedRoomTurnSequence(input: {
  readonly room: SharedRoomRecord;
  readonly hostEnvironmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isLocalDraftThread: boolean;
  readonly anchorCreateSelection: ModelSelection;
  readonly title: string;
  readonly preferredProject: EnvironmentProject;
  readonly targets: ReadonlyArray<{
    readonly selection: ModelSelection;
    readonly text: string;
    readonly label: string;
  }>;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
  readonly messageId: MessageId;
  readonly createdAt: string;
  readonly hostAttachments: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
  readonly rawAttachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>;
  readonly outgoingContext: OrchestrationMessageContext | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}): Promise<AtomCommandResult<unknown, unknown>> {
  const hostRef = scopeThreadRef(input.hostEnvironmentId, input.threadId);
  const threadKey = scopedThreadKey(hostRef);

  // Stop any ongoing sequence/debate in this room first.
  if (useCrossEnvRoomQueueStore.getState().sequences[threadKey]) {
    await stopSharedRoomSequence(hostRef);
  }

  const rolesEnabled = useRoomStore.getState().rolesEnabled && input.targets.length > 1;
  const seats: SharedRoomSeatTarget[] = input.targets.map((target, index) => {
    const decoded = decodeRoomProviderInstanceId(
      target.selection.instanceId,
      input.room.memberEnvironmentIds,
      input.hostEnvironmentId,
    );
    return {
      virtualSelection: target.selection,
      targetEnvironmentId: decoded.environmentId,
      nativeSelection: createModelSelection(
        decoded.rawInstanceId,
        target.selection.model,
        target.selection.options,
      ),
      label: target.label,
      role: rolesEnabled ? roomRoleForSeat(index, input.targets.length) : undefined,
      formattedFirstTurnText: target.text,
    };
  });

  const firstSeat = seats[0];
  if (!firstSeat) {
    return {
      _tag: "Failure",
      cause: new Error("No agent selected."),
    } as unknown as AtomCommandResult<unknown, unknown>;
  }

  // Ensure the anchor thread exists on `hostEnvironmentId` so the `/$hostEnvironmentId/$threadId` route stays valid.
  if (
    (input.isLocalDraftThread || readThreadShell(hostRef) === null) &&
    firstSeat.targetEnvironmentId !== input.hostEnvironmentId
  ) {
    const anchorSelection = decodeRoomProviderInstanceId(
      input.anchorCreateSelection.instanceId,
      input.room.memberEnvironmentIds,
      input.hostEnvironmentId,
    );
    const nativeAnchorModel =
      anchorSelection.environmentId === input.hostEnvironmentId
        ? input.anchorCreateSelection
        : (() => {
            const localEntry = input.providerEntries.find(
              (e) => e.owner?.environmentId === input.hostEnvironmentId && e.models[0],
            );
            return localEntry && localEntry.models[0]
              ? createModelSelection(
                  localEntry.owner?.rawInstanceId ?? localEntry.instanceId,
                  localEntry.models[0].slug,
                )
              : createModelSelection(
                  anchorSelection.rawInstanceId,
                  input.anchorCreateSelection.model,
                );
          })();
    await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.create,
      {
        environmentId: input.hostEnvironmentId,
        input: {
          threadId: input.threadId,
          projectId: input.preferredProject.id,
          title: input.title,
          modelSelection: nativeAnchorModel,
          runtimeMode: clampRuntimeModeForEnvironment(input.hostEnvironmentId, input.runtimeMode),
          interactionMode: input.interactionMode,
          branch: null,
          worktreePath: null,
          createdAt: input.createdAt,
        },
      },
      { reportFailure: false },
    );
  }

  const rosterStamp = buildSharedRoomRosterStamp({
    room: input.room,
    threadId: input.threadId,
    primaryEnvironmentId: input.primaryEnvironmentId,
    environmentLabels: input.environmentLabels,
  });

  const firstAttachments = await prepareAttachmentsForMemberEnvironment({
    targetEnvironmentId: firstSeat.targetEnvironmentId,
    hostEnvironmentId: input.hostEnvironmentId,
    hostAttachments: input.hostAttachments,
    rawAttachments: input.rawAttachments,
  });

  const startResult = await dispatchSeatOnMemberEnvironment({
    hostRef,
    targetEnvironmentId: firstSeat.targetEnvironmentId,
    nativeSelection: firstSeat.nativeSelection,
    title: input.title,
    preferredProject: input.preferredProject,
    messageId: input.messageId,
    rawText: firstSeat.formattedFirstTurnText,
    attachments: firstAttachments,
    context: input.outgoingContext,
    runtimeMode: input.runtimeMode,
    interactionMode: input.interactionMode,
    providerEntries: input.providerEntries,
    rosterStamp,
    isRoomHandOff: false,
    createdAt: input.createdAt,
  });

  if (startResult._tag === "Failure") {
    return startResult;
  }

  const roomState = useRoomStore.getState();
  if (seats.length > 1) {
    useCrossEnvRoomQueueStore.getState().setSequence(threadKey, {
      hostEnvironmentId: input.hostEnvironmentId,
      threadId: input.threadId,
      title: input.title,
      preferredProject: input.preferredProject,
      seats,
      providerEntries: input.providerEntries,
      rosterStamp,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      debateEnabled: roomState.debateEnabled,
      roundLimit: roomState.roundLimit,
      summaryEnabled: roomState.summaryEnabled,
      round: 1,
      activeSeatIndex: 0,
      activeMessageId: input.messageId,
    });
  }

  return startResult;
}

export async function stopSharedRoomSequence(
  hostRef: ScopedThreadRef,
  options: { readonly interrupt?: boolean; readonly summarize?: boolean } = {},
): Promise<void> {
  const threadKey = scopedThreadKey(hostRef);
  const existing = useCrossEnvRoomQueueStore.getState().sequences[threadKey];
  useCrossEnvRoomQueueStore.getState().removeSequence(threadKey);

  const room = appAtomRegistry.get(sharedRoomsByThreadIdAtom).get(hostRef.threadId);
  const envIds = room
    ? room.memberEnvironmentIds
    : existing
      ? Array.from(new Set(existing.seats.map((s) => s.targetEnvironmentId)))
      : [hostRef.environmentId];

  if (options.interrupt) {
    for (const envId of envIds) {
      const memberRef = scopeThreadRef(envId, hostRef.threadId);
      if (readThreadShell(memberRef) === null) continue;
      await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.interruptTurn,
        { environmentId: envId, input: { threadId: hostRef.threadId } },
        { reportFailure: false },
      );
    }
  }

  if (options.summarize && existing) {
    const judge = existing.seats.find((s) => s.role === "judge") ?? existing.seats[0];
    if (judge) {
      await dispatchSeatOnMemberEnvironment({
        hostRef,
        targetEnvironmentId: judge.targetEnvironmentId,
        nativeSelection: judge.nativeSelection,
        title: existing.title,
        preferredProject: existing.preferredProject,
        messageId: newMessageId(),
        rawText: roomSummaryText(judge.label),
        attachments: [],
        runtimeMode: existing.runtimeMode,
        interactionMode: existing.interactionMode,
        providerEntries: existing.providerEntries,
        rosterStamp: existing.rosterStamp,
        isRoomHandOff: true,
      });
    }
  }
}

const advancingThreads = new Set<string>();
const BAD_RUN_STATUSES = new Set(["failed", "interrupted", "cancelled", "rolled_back"]);

async function advanceCrossEnvRoomSequence(threadKey: string): Promise<void> {
  const sequence = useCrossEnvRoomQueueStore.getState().sequences[threadKey];
  if (!sequence || advancingThreads.has(threadKey)) return;
  const hostRef = scopeThreadRef(sequence.hostEnvironmentId, sequence.threadId);
  const merged = appAtomRegistry.get(sharedQuietThreadAtom(hostRef));
  if (!merged) return;

  const activeRun = merged.projection.runs.find(
    (run) => run.userMessageId === sequence.activeMessageId,
  );
  if (!activeRun) return;
  if (BAD_RUN_STATUSES.has(activeRun.status)) {
    useCrossEnvRoomQueueStore.getState().removeSequence(threadKey);
    return;
  }
  if (activeRun.status !== "completed") return;

  if (sequence.activeSeatIndex === "summary") {
    useCrossEnvRoomQueueStore.getState().removeSequence(threadKey);
    return;
  }

  advancingThreads.add(threadKey);
  try {
    const nextSeatIndex = sequence.activeSeatIndex + 1;
    if (nextSeatIndex < sequence.seats.length) {
      const seat = sequence.seats[nextSeatIndex]!;
      const nextMsgId = newMessageId();
      const result = await dispatchSeatOnMemberEnvironment({
        hostRef,
        targetEnvironmentId: seat.targetEnvironmentId,
        nativeSelection: seat.nativeSelection,
        title: sequence.title,
        preferredProject: sequence.preferredProject,
        messageId: nextMsgId,
        rawText: roomTurnText(seat.label, sequence.round, seat.role ?? null),
        attachments: [],
        runtimeMode: sequence.runtimeMode,
        interactionMode: sequence.interactionMode,
        providerEntries: sequence.providerEntries,
        rosterStamp: sequence.rosterStamp,
        isRoomHandOff: true,
      });
      if (result._tag === "Failure") {
        useCrossEnvRoomQueueStore.getState().removeSequence(threadKey);
        return;
      }
      if (useCrossEnvRoomQueueStore.getState().sequences[threadKey]) {
        useCrossEnvRoomQueueStore.getState().setSequence(threadKey, {
          ...sequence,
          activeSeatIndex: nextSeatIndex,
          activeMessageId: nextMsgId,
        });
      }
      return;
    }

    // End of the current round across all speakers!
    const lastRoundRuns = merged.projection.runs.slice(-sequence.seats.length);
    const reachedConsensus =
      sequence.round >= 2 &&
      lastRoundRuns.length === sequence.seats.length &&
      lastRoundRuns.every((run) => {
        const reply = merged.projection.messages.findLast(
          (m) => m.role === "assistant" && m.runId === run.id,
        );
        return reply !== undefined && reply.text.includes(ROOM_CONSENSUS_MARK);
      });

    const reachedLimit = sequence.roundLimit !== null && sequence.round >= sequence.roundLimit;
    if (!sequence.debateEnabled || reachedLimit || reachedConsensus) {
      if (sequence.debateEnabled && sequence.summaryEnabled) {
        const judge = sequence.seats.find((s) => s.role === "judge") ?? sequence.seats[0];
        if (judge) {
          const summaryMsgId = newMessageId();
          const summaryRes = await dispatchSeatOnMemberEnvironment({
            hostRef,
            targetEnvironmentId: judge.targetEnvironmentId,
            nativeSelection: judge.nativeSelection,
            title: sequence.title,
            preferredProject: sequence.preferredProject,
            messageId: summaryMsgId,
            rawText: roomSummaryText(judge.label),
            attachments: [],
            runtimeMode: sequence.runtimeMode,
            interactionMode: sequence.interactionMode,
            providerEntries: sequence.providerEntries,
            rosterStamp: sequence.rosterStamp,
            isRoomHandOff: true,
          });
          if (
            summaryRes._tag === "Success" &&
            useCrossEnvRoomQueueStore.getState().sequences[threadKey]
          ) {
            useCrossEnvRoomQueueStore.getState().setSequence(threadKey, {
              ...sequence,
              activeSeatIndex: "summary",
              activeMessageId: summaryMsgId,
            });
            return;
          }
        }
      }
      useCrossEnvRoomQueueStore.getState().removeSequence(threadKey);
      return;
    }

    // Start the next round of the cross-friend debate!
    const nextRound = sequence.round + 1;
    const firstSeat = sequence.seats[0]!;
    const roundOpeningMsgId = newMessageId();
    const roundRes = await dispatchSeatOnMemberEnvironment({
      hostRef,
      targetEnvironmentId: firstSeat.targetEnvironmentId,
      nativeSelection: firstSeat.nativeSelection,
      title: sequence.title,
      preferredProject: sequence.preferredProject,
      messageId: roundOpeningMsgId,
      rawText: roomTurnText(firstSeat.label, nextRound, firstSeat.role ?? null),
      attachments: [],
      runtimeMode: sequence.runtimeMode,
      interactionMode: sequence.interactionMode,
      providerEntries: sequence.providerEntries,
      rosterStamp: sequence.rosterStamp,
      isRoomHandOff: true,
    });
    if (roundRes._tag === "Failure") {
      useCrossEnvRoomQueueStore.getState().removeSequence(threadKey);
      return;
    }
    if (useCrossEnvRoomQueueStore.getState().sequences[threadKey]) {
      useCrossEnvRoomQueueStore.getState().setSequence(threadKey, {
        ...sequence,
        round: nextRound,
        activeSeatIndex: 0,
        activeMessageId: roundOpeningMsgId,
      });
    }
  } finally {
    advancingThreads.delete(threadKey);
  }
}

function SharedRoomSequenceDriver({
  threadKey,
  sequence,
}: {
  readonly threadKey: string;
  readonly sequence: CrossEnvRoomSequence;
}) {
  const structure = useQuietThreadProjection(
    scopeThreadRef(sequence.hostEnvironmentId, sequence.threadId),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- advances cross-environment room turns and debates as each member's run completes
  useEffect(() => {
    void advanceCrossEnvRoomSequence(threadKey);
  }, [threadKey, structure]);
  return null;
}

export function SharedRoomTurnDrivers() {
  const sequences = useCrossEnvRoomQueueStore((state) => state.sequences);
  return (
    <>
      {Object.entries(sequences).map(([threadKey, sequence]) => (
        <SharedRoomSequenceDriver key={threadKey} threadKey={threadKey} sequence={sequence} />
      ))}
    </>
  );
}
