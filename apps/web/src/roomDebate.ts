import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";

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

/** Threads whose next round is being queued right now. */
const queuing = new Map<string, { stopped: boolean; done: Promise<void> }>();

/** Stop must wait for the outstanding queue command before looking for hand-offs to cancel. */
export async function queueRoomTurns(
  key: string,
  work: (stopped: () => boolean) => Promise<void>,
): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const pending = { stopped: false, done: promise };
  queuing.set(key, pending);
  try {
    await work(() => pending.stopped);
  } finally {
    if (queuing.get(key) === pending) queuing.delete(key);
    resolve();
  }
}

function debateRuns(debate: RoomDebate, projection: Projection): ReadonlyArray<Run> {
  const opening = projection.runs.find((run) => run.userMessageId === debate.openingMessageId);
  if (!opening) return [];
  return projection.runs.filter((run) => run.ordinal >= opening.ordinal);
}

function queuedRoomRuns(projection: Projection): ReadonlyArray<Run> {
  const handOffs = new Set(
    projection.messages
      .filter((message) => message.role === "user" && parseRoomTurn(message.text) !== null)
      .map((message) => message.id),
  );
  return projection.runs.filter(
    (run) => run.status === "queued" && handOffs.has(run.userMessageId),
  );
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
  const lastRound = runs.slice(-debate.speakers.length);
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
  options: { readonly interrupt?: boolean } = {},
): Promise<void> {
  const threadKey = scopedThreadKey(ref);
  useRoomStore.getState().endDebate(threadKey);
  const pending = queuing.get(threadKey);
  if (pending) {
    pending.stopped = true;
    await pending.done;
  }
  const structure = appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(ref));
  const waiting = structure ? queuedRoomRuns(structure.projection) : [];
  for (const run of waiting) {
    await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.cancelQueuedRun,
      { environmentId: ref.environmentId, input: { threadId: ref.threadId, runId: run.id } },
      { reportFailure: false },
    );
  }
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
export async function queueRoomSummary(debate: RoomDebate): Promise<void> {
  const speaker =
    debate.speakers.find((candidate) => candidate.role === "judge") ?? debate.speakers[0];
  if (!speaker) return;
  await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.startTurn,
    {
      environmentId: debate.environmentId,
      input: {
        threadId: debate.threadId,
        message: {
          messageId: newMessageId(),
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
  const expected = debate.round * debate.speakers.length;
  const current = runs.slice(expected - debate.speakers.length);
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
  if (!debateEnabled || runs.length > expected || current.every((run) => run.status === "failed")) {
    useRoomStore.getState().endDebate(threadKey);
    return;
  }
  if (
    (roundLimit !== null && debate.round >= roundLimit) ||
    roundReachedConsensus(debate, ref, runs)
  ) {
    useRoomStore.getState().endDebate(threadKey);
    if (useRoomStore.getState().summaryEnabled)
      await queueRoomTurns(threadKey, () => queueRoomSummary(debate));
    return;
  }

  await queueRoomTurns(threadKey, async (stopped) => {
    const round = debate.round + 1;

    for (const speaker of debate.speakers) {
      if (stopped()) return;
      const result = await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.startTurn,
        {
          environmentId: debate.environmentId,
          input: {
            threadId: debate.threadId,
            message: {
              messageId: newMessageId(),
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
        if (!stopped()) useRoomStore.getState().endDebate(threadKey);
        return;
      }
    }
    if (!stopped()) {
      useRoomStore.getState().updateDebate(threadKey, (current) => ({ ...current, round }));
    }
  });
}
