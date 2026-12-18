import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ModelSelection } from "@t3tools/contracts";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { threadEnvironment, environmentThreadDetails } from "../state/threads";
import { newMessageId, newThreadId } from "../lib/utils";
import { DEFAULT_INTERACTION_MODE } from "../types";

// One fresh local turn receives only the shared transcript. Never reuse a private provider session.
export async function runRoomModel(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  modelSelection: ModelSelection,
  text: string,
) {
  const threadId = newThreadId(),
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
      },
    },
    { reportFailure: false },
  );
  if (result._tag === "Failure") throw Error("start rejected");
  const ref = scopeThreadRef(environmentId, threadId);
  const atom = environmentThreadDetails.threadAtom(ref);
  return new Promise<string>((resolve, reject) => {
    const finish = (text?: string) => {
      clearTimeout(timer);
      stop();
      if (text) resolve(text);
      else reject(Error("turn failed"));
    };
    const check = () => {
      const p = appAtomRegistry.get(atom)?.projection;
      const run = p?.runs.find((r) => r.userMessageId === messageId);
      if (!run || !p) return;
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
    const timer = setTimeout(() => finish(), 600000);
    const stop = appAtomRegistry.subscribe(atom, () => queueMicrotask(check));
    check();
  });
}
