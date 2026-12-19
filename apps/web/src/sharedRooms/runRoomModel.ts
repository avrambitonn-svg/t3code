import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  ThreadId,
  type EnvironmentId,
  type ProjectId,
  type ModelSelection,
} from "@t3tools/contracts";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { threadEnvironment, environmentThreadDetails } from "../state/threads";
import { newMessageId, newThreadId } from "../lib/utils";
import { DEFAULT_INTERACTION_MODE } from "../types";

import type { Phase, TeamSeat } from "./sideChat";
// Seats are recreated on every connection. Never reuse a private or previous room's session.
const sessions = new WeakMap<TeamSeat, ThreadId>();
export async function runRoomModel(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  modelSelection: ModelSelection,
  text: string,
  seat: TeamSeat,
  signal: AbortSignal,
  progress: (phase: Phase) => void,
) {
  const existing = sessions.get(seat);
  const threadId = existing ?? ThreadId.make("yachad-run-" + newThreadId()),
    messageId = newMessageId();
  const title = "דיון משותף · " + modelSelection.model;
  const options = {
    runtimeMode: "approval-required" as const,
    interactionMode: DEFAULT_INTERACTION_MODE,
    modelSelection,
  };
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.startTurn,
    {
      environmentId,
      input: {
        threadId,
        ...options,
        titleSeed: title,
        dispatchMode: "queue",
        message: { messageId, role: "user", text, attachments: [] },
        ...(existing
          ? {}
          : {
              bootstrap: {
                createThread: {
                  projectId,
                  title,
                  ...options,
                  branch: null,
                  worktreePath: null,
                  createdAt: new Date().toISOString(),
                },
              },
            }),
      },
    },
    { reportFailure: false },
  );
  if (result._tag === "Failure") {
    sessions.delete(seat);
    throw Error("start rejected");
  }
  const ref = scopeThreadRef(environmentId, threadId);
  const atom = environmentThreadDetails.threadAtom(ref);
  return new Promise<string>((resolve, reject) => {
    let settled = false,
      last = "";
    const abort = () => {
      if (settled) return;
      void runAtomCommand(
        appAtomRegistry,
        threadEnvironment.interruptTurn,
        { environmentId, input: { threadId } },
        { reportFailure: false },
      ).catch(() => {});
      finish();
    };
    const finish = (text?: string) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (text) sessions.set(seat, threadId);
      else sessions.delete(seat);
      clearTimeout(timer);
      stop();
      if (text) resolve(text);
      else reject(Error("turn failed"));
    };
    const check = () => {
      const p = appAtomRegistry.get(atom)?.projection;
      const run = p?.runs.find((r) => r.userMessageId === messageId);
      if (!run || !p || settled) return;
      if (run.status !== last) {
        last = run.status;
        if (last === "running" || last === "waiting") progress(last);
      }
      if (["failed", "interrupted", "cancelled", "rolled_back"].includes(run.status)) {
        finish();
        return;
      }
      if (run.status !== "completed") return;
      const reply = p.messages
        .findLast((m) => m.role === "assistant" && m.runId === run.id)
        ?.text.trim();
      if (reply) finish(reply);
    };
    const timer = setTimeout(abort, 600000);
    const stop = appAtomRegistry.subscribe(atom, () => queueMicrotask(check));
    if (signal.aborted) abort();
    else {
      signal.addEventListener("abort", abort, { once: true });
      check();
    }
  });
}
