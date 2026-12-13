import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useEffect } from "react";

import { advanceRoomDebate } from "../../roomDebate";
import { useRoomStore, type RoomDebate } from "../../roomStore";
import { useQuietThreadProjection } from "../../state/entities";

function RoomDebateDriver({
  threadKey,
  debate,
}: {
  readonly threadKey: string;
  readonly debate: RoomDebate;
}) {
  const structure = useQuietThreadProjection(scopeThreadRef(debate.environmentId, debate.threadId));
  const enabled = useRoomStore((state) => state.debateEnabled);
  const limit = useRoomStore((state) => state.roundLimit);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the server's run queue in step with the debate: the next round is queued once the runs of this one settle
  useEffect(() => {
    void advanceRoomDebate(threadKey, structure, debate, enabled, limit);
  }, [threadKey, structure, debate, enabled, limit]);
  return null;
}

/** Keeps every debating room going from anywhere in the app, also while another chat is open. */
export function RoomDebateDrivers() {
  const debates = useRoomStore((state) => state.debates);
  return (
    <>
      {Object.entries(debates).map(([threadKey, debate]) => (
        <RoomDebateDriver key={threadKey} threadKey={threadKey} debate={debate} />
      ))}
    </>
  );
}
