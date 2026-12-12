import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ModelSelection, ProviderInstanceId, ScopedThreadRef } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, ListChecksIcon, SquareIcon, UsersRoundIcon } from "lucide-react";
import type { CSSProperties } from "react";

import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { stopRoomDebate, stopRoomDebateWithSummary } from "../../roomDebate";
import { ROOM_ROUND_LIMITS, useRoomStore } from "../../roomStore";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { AgentAvatar } from "./AgentAvatar";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { speakerColor } from "./roomProtocol";

function sameSeat(selection: ModelSelection, instanceId: ProviderInstanceId, model: string) {
  return selection.instanceId === instanceId && selection.model === model;
}

/**
 * The room: which models sit in this chat and whether they keep debating while the user is away.
 * With two or more seated, every message goes to all of them, one after another.
 */
export function RoomControl({
  selections,
  selectedModelSelection,
  providerInstanceEntries,
  onChange,
  onProviderModelSelect,
}: {
  readonly selections: ReadonlyArray<ModelSelection> | null;
  readonly selectedModelSelection: ModelSelection;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly onChange: (next: ReadonlyArray<ModelSelection> | null) => void;
  readonly onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean },
  ) => void;
}) {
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
  const seated = selections ?? [selectedModelSelection];
  const inRoom = selections !== null && selections.length > 1;
  const entries = providerInstanceEntries.filter(
    (entry) =>
      isProviderInstancePickerVisible(entry) &&
      isProviderInstancePickerReady(entry) &&
      entry.models.length > 0,
  );

  const toggle = (instanceId: ProviderInstanceId, model: string) => {
    const exists = seated.some((selection) => sameSeat(selection, instanceId, model));
    const next = exists
      ? seated.filter((selection) => !sameSeat(selection, instanceId, model))
      : [...seated, createModelSelection(instanceId, model)];
    if (next.length > 1) {
      onChange(next);
      return;
    }
    onChange(null);
    const remaining = next[0];
    if (remaining && !sameSeat(selectedModelSelection, remaining.instanceId, remaining.model)) {
      onProviderModelSelect(remaining.instanceId, remaining.model, { focusComposer: false });
    }
  };

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-room-control
            data-room-active={inRoom ? "" : undefined}
            aria-label={gt`Room: choose the models that answer together`}
          />
        }
      >
        <span className={cn("flex items-center gap-1.5", inRoom && "text-foreground")}>
          <UsersRoundIcon className="size-4" />
          {inRoom ? (
            <span className="flex items-center -space-x-1.5" aria-hidden="true">
              {seated.slice(0, 4).map((selection) => {
                const entry = providerInstanceEntries.find(
                  (candidate) => candidate.instanceId === selection.instanceId,
                );
                return entry ? (
                  <AgentAvatar
                    key={`${selection.instanceId}:${selection.model}`}
                    size="sm"
                    entry={entry}
                    className="ring-2 ring-background"
                  />
                ) : null;
              })}
            </span>
          ) : null}
          <span className="text-xs">
            {inRoom ? gt`Room · ${{ count: seated.length }}` : gt`Room`}
          </span>
        </span>
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" width="md" padding="none" aria-label={gt`Room`}>
        <div data-room-popover className="flex max-h-[min(32rem,70vh)] flex-col">
          <div className="border-b border-border px-4 pt-3.5 pb-3">
            <div className="text-sm font-medium">
              <T>Room</T>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <T>
                Seat two or more models. Each message goes to all of them; they answer one after
                another and each one reads the answers before its own.
              </T>
            </p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            {entries.map((entry) => {
              const color = speakerColor(entry.driverKind, entry.accentColor);
              return (
                <div
                  key={entry.instanceId}
                  data-speaker-driver={entry.driverKind}
                  style={{ "--speaker-color": color } as CSSProperties}
                  className="mb-1.5 last:mb-0"
                >
                  <div className="flex items-center gap-2 px-2 py-1.5 text-xs font-semibold text-(--speaker-color)">
                    <AgentAvatar size="sm" entry={entry} />
                    {entry.displayName}
                  </div>
                  {entry.models.map((model) => {
                    const checked = seated.some((selection) =>
                      sameSeat(selection, entry.instanceId, model.slug),
                    );
                    return (
                      <button
                        key={model.slug}
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={checked}
                        onClick={() => toggle(entry.instanceId, model.slug)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:bg-accent",
                          checked && "bg-(--speaker-color)/10",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "flex size-4 shrink-0 items-center justify-center rounded-sm border",
                            checked
                              ? "border-(--speaker-color) bg-(--speaker-color) text-background"
                              : "border-input",
                          )}
                        >
                          {checked ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {getTriggerDisplayModelName(model, entry.driverKind)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <div className="space-y-3 border-t border-border px-4 py-3">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  <T>Give each agent a role</T>
                </span>
                <span className="block text-xs text-muted-foreground">
                  <T>
                    The first proposes, the others attack it, and the last of three or more rules.
                  </T>
                </span>
              </span>
              <Switch size="sm" checked={rolesEnabled} onCheckedChange={setRolesEnabled} />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  <T>Compare answers side by side</T>
                </span>
                <span className="block text-xs text-muted-foreground">
                  <T>Adds a button over the composer that lines the answers up in columns.</T>
                </span>
              </span>
              <Switch size="sm" checked={compareEnabled} onCheckedChange={setCompareEnabled} />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  <T>Debate until I return</T>
                </span>
                <span className="block text-xs text-muted-foreground">
                  <T>After everyone answered, they keep arguing it out until you write again.</T>
                </span>
              </span>
              <Switch size="sm" checked={debateEnabled} onCheckedChange={setDebateEnabled} />
            </label>
            {debateEnabled ? (
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  <T>Stop after</T>
                </span>
                <div className="flex items-center gap-1">
                  {ROOM_ROUND_LIMITS.map((limit) => (
                    <Button
                      key={limit ?? "none"}
                      type="button"
                      size="xs"
                      variant={roundLimit === limit ? "secondary" : "ghost"}
                      aria-pressed={roundLimit === limit}
                      onClick={() => setRoundLimit(limit)}
                    >
                      {limit === null ? gt`No limit` : gt`${{ limit }} rounds`}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            {debateEnabled ? (
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    <T>Summary when it ends</T>
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    <T>
                      One agent closes with what was agreed, what was not, and the recommendation.
                    </T>
                  </span>
                </span>
                <Switch size="sm" checked={summaryEnabled} onCheckedChange={setSummaryEnabled} />
              </label>
            ) : null}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Shown above the composer while a room debates on its own; one click gives the floor back. */
export function RoomDebateBanner({ threadRef }: { readonly threadRef: ScopedThreadRef | null }) {
  const debate = useRoomStore((state) =>
    threadRef ? (state.debates[scopedThreadKey(threadRef)] ?? null) : null,
  );
  if (!debate || !threadRef) return null;
  const round = debate.round;
  const limit = debate.roundLimit;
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
      <Button
        type="button"
        size="xs"
        variant="ghost"
        onClick={() => void stopRoomDebateWithSummary(threadRef)}
      >
        <ListChecksIcon className="size-3" />
        <T>Stop and summarize</T>
      </Button>
      <Button
        type="button"
        size="xs"
        variant="outline"
        onClick={() => void stopRoomDebate(threadRef, { interrupt: true })}
      >
        <SquareIcon className="size-3" />
        <T>Stop debate</T>
      </Button>
    </div>
  );
}
