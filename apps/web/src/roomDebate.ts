import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";

import {
  parseRoomTurn,
  ROOM_CONSENSUS_MARK,
  roomSummaryText,
  roomTurnText,
} from "./components/chat/roomProtocol";
import { newMessageId } from "./lib/utils";
import { useRoomStore, type RoomDebate } from "./roomStore";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentThreadDetails, threadEnvironment } from "./state/threads";

type Projection = EnvironmentThreadStructure["projection"];
type Run = Projection["runs"][number];

const STOPPED = new Set<Run["status"]>(["interrupted", "cancelled", "rolled_back"]);

class RoomQueue {
  stopped = false;
  readonly handOffIds: MessageId[] = [];

  nextId() {
    const id = newMessageId();
    this.handOffIds.push(id);
    return id;
  }
}

const queuing = new Map<string, RoomQueue>();

export async function queueRoomTurns(
  key: string,
  work: (queue: RoomQueue) => Promise<void>,
): Promise<void> {
  const pending = new RoomQueue();
  queuing.set(key, pending);
  try {
    await work(pending);
  } finally {
    if (queuing.get(key) === pending) queuing.delete(key);
  }
}

function speakersFor(debate: RoomDebate, round: number) {
  return debate.speakers.filter(({ skip }) => skip !== "all" && (skip ?? 0) < round);
}

function debateRuns(debate: RoomDebate, projection: Projection): ReadonlyArray<Run> {
  const opening = projection.runs.find((run) => run.userMessageId === debate.openingMessageId);
  if (!opening) return [];
  return projection.runs.filter((run) => run.ordinal >= opening.ordinal);
}

function queuedRoomRuns(projection: Projection, known: ReadonlySet<MessageId>): ReadonlyArray<Run> {
  const queued = projection.runs.filter((run) => run.status === "queued");
  if (queued.length === 0) return [];
  const ids = new Set(queued.map((run) => run.userMessageId));
  const handOffs = new Set(known);
  for (const message of projection.messages) {
    if (message.role === "user" && ids.has(message.id) && parseRoomTurn(message.text)) {
      handOffs.add(message.id);
    }
  }
  return queued.filter((run) => handOffs.has(run.userMessageId));
}

/** Whether every speaker closed its last turn by saying nothing is left to add. */
function roundReachedConsensus(
  debate: RoomDebate,
  ref: ScopedThreadRef,
  runs: ReadonlyArray<Run>,
): boolean {
  if (debate.round < 2) return false;
  const live = appAtomRegistry.get(environmentThreadDetails.threadAtom(ref));
  if (!live) return false;
  if (debate.speakers.some(({ skip }) => typeof skip === "number" && skip >= debate.round))
    return false;
  const lastRound = runs.slice(-(debate.currentSize ?? debate.speakers.length));
  return lastRound.every((run) => {
    if (run.status !== "completed") return false;
    const replies = live.projection.messages.filter(
      (message) => message.role === "assistant" && message.runId === run.id,
    );
    const last = replies.at(-1);
    return last !== undefined && last.text.includes(ROOM_CONSENSUS_MARK);
  });
}

/**
 * Ends a room's debate: nothing more is queued, and the hand-offs still waiting are cancelled so
 * no speaker starts after the user came back.
 */
export async function stopRoomDebate(
  ref: ScopedThreadRef,
  options: { readonly interrupt?: boolean; readonly userStop?: boolean } = {},
): Promise<void> {
  const threadKey = scopedThreadKey(ref);
  const debate = useRoomStore.getState().debates[threadKey];
  useRoomStore.getState().endDebate(threadKey);
  const pending = queuing.get(threadKey);
  if (pending) pending.stopped = true;
  const structure = appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(ref));
  const projection = structure?.projection;
  const missing = new Set([...(debate?.handOffIds ?? []), ...(pending?.handOffIds ?? [])]);
  const waiting = projection ? queuedRoomRuns(projection, missing) : [];
  if (missing.size) {
    for (const run of projection?.runs ?? []) missing.delete(run.userMessageId);
  }
  // Explicit Stop means the next question opens a fresh round. Automatic
  // cleanup on a lost connection should still offer first-round recovery.
  const store = useRoomStore.getState();
  if ((options.userStop || options.interrupt) && !store.plans[threadKey]) {
    const lastId = projection?.runs.at(-1)?.userMessageId;
    const last = projection?.messages.findLast((m) => m.id === lastId);
    if (debate || pending || waiting.length || (last && parseRoomTurn(last.text))) {
      store.setPlan(threadKey, { full: true });
    }
  }
  // Enqueue all cancellations immediately on the thread's serial command lane.
  // Stop should not wait for the room's send loop or for projection delivery.
  const targets = [
    ...waiting.map((run) => ({ runId: run.id })),
    ...Array.from(missing, (messageId) => ({ messageId })),
  ];
  await Promise.all(
    targets.map((target) =>
      runAtomCommand(
        appAtomRegistry,
        threadEnvironment.cancelQueuedRun,
        { environmentId: ref.environmentId, input: { threadId: ref.threadId, ...target } },
        { reportFailure: false },
      ),
    ),
  );
  if (options.interrupt) {
    await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.interruptTurn,
      { environmentId: ref.environmentId, input: { threadId: ref.threadId } },
      { reportFailure: false },
    );
  }
}

/** Hands the floor to one speaker for the closing summary: the judge when there is one. */
async function queueRoomSummary(debate: RoomDebate): Promise<void> {
  const present = speakersFor(debate, debate.round);
  const speaker = present.find((candidate) => candidate.role === "judge") ?? present[0];
  if (!speaker) return;
  await queueRoomTurns(
    scopedThreadKey(scopeThreadRef(debate.environmentId, debate.threadId)),
    async (queue) => {
      await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.startTurn,
        {
          environmentId: debate.environmentId,
          input: {
            threadId: debate.threadId,
            message: {
              messageId: queue.nextId(),
              role: "user",
              text: roomSummaryText(speaker.label),
              attachments: [],
            },
            modelSelection: speaker.selection,
            runtimeMode: debate.runtimeMode,
            interactionMode: debate.interactionMode,
            dispatchMode: "queue",
          },
        },
        { reportFailure: false },
      );
    },
  );
}

/** Stops a debate where it stands and asks for the summary of what was said so far. */
export async function stopRoomDebateWithSummary(ref: ScopedThreadRef): Promise<void> {
  const debate = useRoomStore.getState().debates[scopedThreadKey(ref)];
  await stopRoomDebate(ref, { interrupt: true });
  if (debate) await queueRoomSummary(debate);
}

/** Queues the next round once every speaker of the current one finished. */
export async function advanceRoomDebate(
  threadKey: string,
  structure: EnvironmentThreadStructure | null,
  debate: RoomDebate,
  debateEnabled: boolean,
  roundLimit: number | null,
): Promise<void> {
  if (debate !== useRoomStore.getState().debates[threadKey] || !structure || queuing.has(threadKey))
    return;
  const ref = scopeThreadRef(debate.environmentId, debate.threadId);
  const runs = debateRuns(debate, structure.projection);
  if (runs.length === 0) return;
  if (runs.some((run) => STOPPED.has(run.status))) {
    await stopRoomDebate(ref);
    return;
  }
  const prior = debate.priorRuns ?? (debate.round - 1) * debate.speakers.length;
  const expected = prior + (debate.currentSize ?? debate.speakers.length);
  const current = runs.slice(prior);
  // Never cancel the initial answers or the rest of a round already under way.
  if (
    debate.round > 1 &&
    (!debateEnabled || (roundLimit !== null && debate.round > roundLimit)) &&
    current.length > 0 &&
    current.every((run) => run.status === "queued")
  ) {
    await stopRoomDebate(ref);
    return;
  }
  // The server advances the queue on terminal run events, including failed starts.
  // Sending another hand-off here would give the next speaker two turns.
  const finished = runs.filter(
    (run) => run.status === "completed" || run.status === "failed",
  ).length;
  if (runs.length < expected || finished < runs.length) return;
  // A message the user sent in between takes the floor: the debate is over.
  if (
    !debateEnabled ||
    speakersFor(debate, roundLimit ?? Infinity).length < 2 ||
    runs.length > expected ||
    current.every((run) => run.status === "failed")
  ) {
    useRoomStore.getState().endDebate(threadKey);
    return;
  }
  if (
    (roundLimit !== null && debate.round >= roundLimit) ||
    roundReachedConsensus(debate, ref, runs)
  ) {
    useRoomStore.getState().endDebate(threadKey);
    if (useRoomStore.getState().summaryEnabled) await queueRoomSummary(debate);
    return;
  }

  await queueRoomTurns(threadKey, async (queue) => {
    const round = debate.round + 1;

    for (const speaker of speakersFor(debate, round)) {
      if (queue.stopped) return;
      const result = await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.startTurn,
        {
          environmentId: debate.environmentId,
          input: {
            threadId: debate.threadId,
            message: {
              messageId: queue.nextId(),
              role: "user",
              text: roomTurnText(speaker.label, round, speaker.role ?? null),
              attachments: [],
            },
            modelSelection: speaker.selection,
            runtimeMode: debate.runtimeMode,
            interactionMode: debate.interactionMode,
            dispatchMode: "queue",
          },
        },
        { reportFailure: false },
      );
      if (result._tag === "Failure") {
        if (!queue.stopped) useRoomStore.getState().endDebate(threadKey);
        return;
      }
    }
    if (!queue.stopped) {
      useRoomStore.getState().updateDebate(threadKey, (current) => ({
        ...current,
        round,
        priorRuns: expected,
        currentSize: queue.handOffIds.length,
        handOffIds: queue.handOffIds,
      }));
    }
  });
}
