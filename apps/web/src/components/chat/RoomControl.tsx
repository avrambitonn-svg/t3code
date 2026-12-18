import {
  useCrossEnvRoomQueueStore,
  stopSharedRoomSequence,
} from "../../sharedRooms/sharedRoomProviders";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ListChecksIcon, SquareIcon } from "lucide-react";
import { stopRoomDebate, stopRoomDebateWithSummary } from "../../roomDebate";
import { ROOM_ROUND_LIMITS, useRoomStore } from "../../roomStore";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";

export function RoomSettings() {
  const gt = useGT();
  const debateEnabled = useRoomStore((state) => state.debateEnabled);
  const roundLimit = useRoomStore((state) => state.roundLimit);
  const setDebateEnabled = useRoomStore((state) => state.setDebateEnabled);
  const setRoundLimit = useRoomStore((state) => state.setRoundLimit);
  const rolesEnabled = useRoomStore((state) => state.rolesEnabled);
  const setRolesEnabled = useRoomStore((state) => state.setRolesEnabled);
  const summaryEnabled = useRoomStore((state) => state.summaryEnabled);
  const setSummaryEnabled = useRoomStore((state) => state.setSummaryEnabled);
  const compareEnabled = useRoomStore((state) => state.compareEnabled);
  const setCompareEnabled = useRoomStore((state) => state.setCompareEnabled);
  return (
    <div dir="auto" data-room-settings className="divide-y divide-border px-1 py-2">
      <p className="text-xs text-muted-foreground">
        <T>Applies to all rooms</T>
      </p>
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-xs font-medium">
            <T>Give each agent a role</T>
          </span>
          <span className="block text-xs text-muted-foreground">
            <T>The first proposes, the others attack it, and the last of three or more rules.</T>
          </span>
        </span>
        <Switch dir="ltr" size="sm" checked={rolesEnabled} onCheckedChange={setRolesEnabled} />
      </label>
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-xs font-medium">
            <T>Compare answers side by side</T>
          </span>
          <span className="block text-xs text-muted-foreground">
            <T>Adds a button over the composer that lines the answers up in columns.</T>
          </span>
        </span>
        <Switch dir="ltr" size="sm" checked={compareEnabled} onCheckedChange={setCompareEnabled} />
      </label>
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-xs font-medium">
            <T>Debate until I return</T>
          </span>
          <span className="block text-xs text-muted-foreground">
            <T>After everyone answered, they keep arguing it out until you write again.</T>
          </span>
        </span>
        <Switch dir="ltr" size="sm" checked={debateEnabled} onCheckedChange={setDebateEnabled} />
      </label>
      <fieldset
        disabled={!debateEnabled}
        className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3 disabled:opacity-60"
      >
        <span className="text-xs text-muted-foreground">
          <T>Stop after</T>
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {ROOM_ROUND_LIMITS.map((limit) => (
            <Button
              key={limit ?? "none"}
              type="button"
              size="xs"
              variant="ghost"
              disabled={!debateEnabled}
              aria-pressed={roundLimit === limit}
              onClick={() => setRoundLimit(limit)}
            >
              {limit === null ? gt`No limit` : gt`${{ limit }} rounds`}
            </Button>
          ))}
        </div>
      </fieldset>
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-xs font-medium">
            <T>Summary when it ends</T>
          </span>
          <span className="block text-xs text-muted-foreground">
            <T>One agent closes with what was agreed, what was not, and the recommendation.</T>
          </span>
        </span>
        <Switch
          dir="ltr"
          size="sm"
          disabled={!debateEnabled}
          checked={summaryEnabled}
          onCheckedChange={setSummaryEnabled}
        />
      </label>
    </div>
  );
}
/** Shown above the composer while a room debates on its own; one click gives the floor back. */
export function RoomDebateBanner({ threadRef }: { readonly threadRef: ScopedThreadRef | null }) {
  const debate = useRoomStore((state) =>
    threadRef ? (state.debates[scopedThreadKey(threadRef)] ?? null) : null,
  );
  const localLimit = useRoomStore((state) => state.roundLimit);
  const crossSequence = useCrossEnvRoomQueueStore((state) =>
    threadRef ? (state.sequences[scopedThreadKey(threadRef)] ?? null) : null,
  );
  const activeCrossDebate = crossSequence && crossSequence.debateEnabled ? crossSequence : null;
  if ((!debate && !activeCrossDebate) || !threadRef) return null;
  const round = debate ? debate.round : activeCrossDebate!.round;

  const limit = debate ? localLimit : activeCrossDebate!.roundLimit;
  const stopWithSummary = () => {
    if (activeCrossDebate) {
      void stopSharedRoomSequence(threadRef, { interrupt: true, summarize: true });
      return;
    }
    void stopRoomDebateWithSummary(threadRef);
  };
  const stopOnly = () => {
    if (activeCrossDebate) {
      void stopSharedRoomSequence(threadRef, { interrupt: true });
      return;
    }
    void stopRoomDebate(threadRef, { interrupt: true });
  };
  return (
    <div
      data-room-debate-banner
      className="mx-3 mt-2 flex items-center gap-2 rounded-lg border border-border bg-muted/40 py-1.5 ps-3 pe-1.5 text-xs"
    >
      <span className="relative flex size-2 shrink-0" aria-hidden="true">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
        <span className="relative inline-flex size-2 rounded-full bg-primary" />
      </span>
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">
          <T>The room is debating</T>
        </span>
        <span className="text-muted-foreground tabular-nums">
          {" · "}
          {limit === null ? (
            <T>
              round <Var>{round}</Var>
            </T>
          ) : (
            <T>
              round <Var>{round}</Var> of <Var>{limit}</Var>
            </T>
          )}
        </span>
      </span>
      <Button type="button" size="xs" variant="ghost" onClick={stopWithSummary}>
        <ListChecksIcon className="size-3" />
        <T>Stop and summarize</T>
      </Button>
      <Button type="button" size="xs" variant="outline" onClick={stopOnly}>
        <SquareIcon className="size-3" />
        <T>Stop debate</T>
      </Button>
    </div>
  );
}
