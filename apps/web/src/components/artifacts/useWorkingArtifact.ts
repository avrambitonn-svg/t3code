import {
  AuthOrchestrationOperateScope,
  type ScopedThreadRef,
  type WorkingArtifact,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { useState } from "react";

import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { toastManager } from "../ui/toast";

export function useWorkingArtifact(threadRef: ScopedThreadRef) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [saving, setSaving] = useState(false);

  async function save(workingArtifact: WorkingArtifact | null) {
    if (!canOperate || saving) return false;
    setSaving(true);
    const result = await update({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, workingArtifact },
    }).finally(() => setSaving(false));
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({ type: "error", title: gt`Could not save the working version` });
      }
      return false;
    }
    return true;
  }
  return { canOperate, saving, save };
}
