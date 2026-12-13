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
  readonly order: readonly ModelSelection[];
  readonly enabled: readonly ProviderInstanceId[];
}

// Only a broken room round is resumable. An ordinary failed single-agent message
// or an older debate before the user's latest message must not change the queue.
export function answeredSeats(projection?: EnvironmentThreadStructure["projection"]) {
  const answered = new Set<ProviderInstanceId>();
  if (!projection) return answered;
  const turns = new Map(
    projection.messages.filter((m) => m.role === "user").map((m) => [m.id, parseRoomTurn(m.text)]),
  );
  let round: number | undefined;
  let broken = false;
  for (const run of projection.runs.toReversed()) {
    const turn = turns.get(run.userMessageId);
    if (turn?.summary || (round !== undefined && (turn?.round ?? 1) !== round)) break;
    if (turn) round = turn.round;
    if (run.status === "completed") answered.add(run.providerInstanceId);
    else if (["failed", "cancelled", "interrupted"].includes(run.status)) broken = true;
    else return new Set<ProviderInstanceId>();
    if (!turn) break;
  }
  if (!broken || round === undefined) answered.clear();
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
  const first = eligible.filter((s) => !plan?.pauses?.[s.instanceId]);
  return { eligible, first };
}
