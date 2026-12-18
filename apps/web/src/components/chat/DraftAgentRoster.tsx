import type { EnvironmentId, ModelSelection, ProviderInstanceId } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import { UserPlusIcon } from "lucide-react";
import type { CSSProperties } from "react";

import type { DraftId } from "../../composerDraftStore";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
} from "../../providerInstances";
import { useRoomAwareProviderEntries } from "../../sharedRooms/sharedRoomProviders";
import {
  findSharedRoomForTarget,
  resolveRoomMemberDisplay,
  useSharedRoomStore,
} from "../../sharedRooms/sharedRoomStore";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { AgentAvatar } from "./AgentAvatar";
import { AgentOwnerBadge, SharedRoomMemberStack } from "./AgentOwnerBadge";
import { speakerColor } from "./roomProtocol";

export interface DraftAgentRosterControls {
  /** The seats of the room, or null when one agent answers alone. */
  readonly selections: ReadonlyArray<ModelSelection> | null;
  readonly current: ModelSelection | null;
  /** Whether a new chat can seat more than one agent. */
  readonly multiple: boolean;
  readonly onChange: (next: ReadonlyArray<ModelSelection> | null) => void;
  readonly onSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { roomOptions: ModelSelection["options"] },
  ) => boolean;
}

/** On an empty chat: choose which agents answer. Each card is one agent, in its own color. */
export function DraftAgentRoster({
  environmentId,
  draftId = null,
  controls,
}: {
  readonly environmentId: EnvironmentId;
  readonly draftId?: DraftId | null | undefined;
  readonly controls: DraftAgentRosterControls;
}) {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const openSharedRoomDialog = useSharedRoomStore((state) => state.openDialog);
  const roomsById = useSharedRoomStore((state) => state.roomsById);
  const selfUsername = useSharedRoomStore((state) => state.selfUsername);
  const selfColor = useSharedRoomStore((state) => state.selfColor);
  const friendProfiles = useSharedRoomStore((state) => state.friendProfiles);
  const sharedRoom = findSharedRoomForTarget(roomsById, { draftId });
  const entries = useRoomAwareProviderEntries(environmentId, { draftId }).filter(
    (entry) =>
      isProviderInstancePickerVisible(entry) &&
      isProviderInstancePickerReady(entry) &&
      entry.models.length > 0,
  );
  if (entries.length === 0) return null;
  const seated = controls.selections ?? (controls.current ? [controls.current] : []);
  const envLabels = new Map(environments.map((env) => [env.environmentId, env.label] as const));
  const roomMembers = sharedRoom
    ? sharedRoom.memberEnvironmentIds.map((envId) => {
        const display = resolveRoomMemberDisplay({
          environmentId: envId,
          primaryEnvironmentId,
          fallbackLabel: envLabels.get(envId) ?? "",
          selfUsername,
          selfColor,
          friendProfiles,
          room: sharedRoom,
        });
        return { key: envId, ...display };
      })
    : [];

  const toggle = (instanceId: ProviderInstanceId, fallbackModel: string) => {
    const isSeated = seated.some((selection) => selection.instanceId === instanceId);
    if (!controls.multiple) {
      if (!isSeated) controls.onSelect(instanceId, fallbackModel);
      return;
    }
    const next = isSeated
      ? seated.filter((selection) => selection.instanceId !== instanceId)
      : [...seated, createModelSelection(instanceId, fallbackModel)];
    if (next.length > 1) {
      controls.onChange(next);
      return;
    }
    const remaining = next[0];
    // The last agent cannot leave: someone has to answer.
    if (!remaining) return;
    if (
      controls.onSelect(remaining.instanceId, remaining.model, {
        roomOptions: remaining.options ?? [],
      })
    ) {
      controls.onChange(null);
    }
  };

  return (
    <div
      data-agent-roster
      className="pointer-events-auto mt-6 flex max-w-full flex-col items-center"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-center gap-2">
        <p className="text-xs text-muted-foreground">
          {controls.multiple ? (
            <T>Who is in this chat? Pick one agent, or several to answer together.</T>
          ) : (
            <T>Who answers this chat?</T>
          )}
        </p>
        <Button
          type="button"
          size="xs"
          variant={sharedRoom ? "secondary" : "outline"}
          onClick={() =>
            openSharedRoomDialog({
              tab: "room",
              draftId,
              defaultEnvironmentId: environmentId,
            })
          }
        >
          {roomMembers.length > 0 ? (
            <SharedRoomMemberStack members={roomMembers} size="xs" />
          ) : (
            <UserPlusIcon className="size-3" />
          )}
          {sharedRoom ? sharedRoom.title : <T>Shared room with friends</T>}
        </Button>
      </div>
      <ul
        aria-label={gt`Agents in this chat`}
        className="flex max-w-full flex-wrap items-stretch justify-center gap-2"
      >
        {entries.slice(0, sharedRoom ? 24 : 8).map((entry) => {
          const positions = seated.flatMap((selection, index) =>
            selection.instanceId === entry.instanceId ? [index + 1] : [],
          );
          const numbers = positions.join(", ");
          const seat = seated.find((selection) => selection.instanceId === entry.instanceId);
          const model = entry.models.find((candidate) => candidate.slug === seat?.model);
          const fallback = entry.models[0];
          if (!fallback) return null;
          const name = entry.displayName;
          return (
            <li key={entry.instanceId}>
              <button
                type="button"
                data-agent-roster-card
                data-seated={seat ? "" : undefined}
                data-speaker-driver={entry.driverKind}
                aria-pressed={seat !== undefined}
                disabled={
                  controls.multiple && positions.length > 0 && positions.length === seated.length
                }
                aria-label={
                  controls.multiple && seat
                    ? gt`Agent ${{ name }}, speaking positions ${{ numbers }}`
                    : gt`Agent ${{ name }}`
                }
                onClick={() => toggle(entry.instanceId, fallback.slug)}
                style={
                  {
                    "--speaker-color": speakerColor(entry.driverKind, entry.accentColor),
                  } as CSSProperties
                }
                className={cn(
                  "flex min-w-0 items-center gap-2.5 rounded-xl border py-2 ps-2 pe-3 text-start outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  seat
                    ? "border-(--speaker-color)/70 bg-(--speaker-color)/12"
                    : "border-border bg-card/40 opacity-75 hover:opacity-100",
                )}
              >
                <AgentAvatar size="md" entry={entry} />
                <span className="flex min-w-0 flex-col leading-tight">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-foreground">{name}</span>
                    {entry.owner ? <AgentOwnerBadge owner={entry.owner} size="xs" /> : null}
                  </span>
                  <span className="truncate text-2xs text-muted-foreground tabular-nums">
                    {positions.length > 1
                      ? gt`${{ count: positions.length }} models`
                      : (model?.name ?? gt`${{ count: entry.models.length }} models`)}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "ms-1 flex h-5 min-w-5 px-1 text-2xs tabular-nums shrink-0 items-center justify-center rounded-full border",
                    seat
                      ? "border-(--speaker-color) bg-(--speaker-color) text-background"
                      : "border-input",
                  )}
                >
                  {seat ? controls.multiple ? <bdi data-seat-positions>{numbers}</bdi> : "✓" : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
