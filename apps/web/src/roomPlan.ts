import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import type { ModelSelection, ProviderInstanceId } from "@t3tools/contracts";
import { parseRoomTurn } from "./components/chat/roomProtocol";

export type Pause = number | "all";
export interface RoomPlan {
  readonly start?: ProviderInstanceId;
  readonly full?: boolean;
  readonly pauses?: Readonly<Record<string, Pause>>;
}
export interface RoomSeats {
  readonly discussion?: boolean;
  readonly order: readonly ModelSelection[];
  readonly enabled: readonly ProviderInstanceId[];
}

export function savedDiscussion(seats: RoomSeats | undefined) {
  if (!seats?.discussion) return null;
  const roster = seats.order.filter((seat) => seats.enabled.includes(seat.instanceId));
  return roster.length > 1 ? roster : null;
}

// Only a broken room round is resumable. An ordinary failed single-agent message
// or an older debate before the user's latest message must not change the queue.
export function answeredSeats(
  projection?: Pick<EnvironmentThreadStructure["projection"], "messages" | "runs">,
) {
  const answered = new Set<ProviderInstanceId>();
  if (!projection) return answered;
  // Read only the tail. A later debate round or an ordinary new message
  // always starts a fresh roster, even if an earlier round failed.
  let handoff = false;
  let broken = false;
  for (let i = projection.runs.length - 1; i >= 0; i--) {
    const run = projection.runs[i]!;
    const message = projection.messages.findLast(
      (m) => m.id === run.userMessageId && m.role === "user",
    );
    if (!message) break;
    const turn = parseRoomTurn(message.text);
    if (turn && (turn.summary || turn.round !== 1)) break;
    if (run.status === "completed") answered.add(run.providerInstanceId);
    else if (["failed", "cancelled", "interrupted"].includes(run.status)) broken = true;
    else break;
    if (!turn) {
      if (handoff && broken) return answered;
      break;
    }
    handoff = true;
  }
  answered.clear();
  return answered;
}

export function planRound(
  seats: readonly ModelSelection[],
  plan: RoomPlan | undefined,
  answered: ReadonlySet<ProviderInstanceId>,
) {
  const index = seats.findIndex((s) => s.instanceId === plan?.start);
  const eligible =
    index >= 0
      ? seats.slice(index)
      : plan?.full
        ? seats
        : seats.filter((s) => !answered.has(s.instanceId));
  const pauses: Record<string, Pause> = {};
  for (const seat of eligible) {
    const skip = plan?.pauses?.[seat.instanceId];
    if (skip) pauses[seat.instanceId] = skip;
  }
  if (eligible[0] && eligible.every((s) => pauses[s.instanceId]))
    delete pauses[eligible[0].instanceId];
  const first = eligible.filter((s) => !pauses[s.instanceId]);
  return { eligible, first, pauses };
}
