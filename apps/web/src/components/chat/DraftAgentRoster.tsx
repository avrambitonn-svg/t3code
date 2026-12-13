import type { EnvironmentId, ModelSelection, ProviderInstanceId } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import type { CSSProperties } from "react";

import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
} from "../../providerInstances";
import { cn } from "~/lib/utils";
import { AgentAvatar } from "./AgentAvatar";
import { useProviderEntries } from "./RoomSpeaker";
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
    options?: { modelOptions: ModelSelection["options"] },
  ) => boolean;
}

/** On an empty chat: choose which agents answer. Each card is one agent, in its own color. */
export function DraftAgentRoster({
  environmentId,
  controls,
}: {
  readonly environmentId: EnvironmentId;
  readonly controls: DraftAgentRosterControls;
}) {
  const gt = useGT();
  const entries = useProviderEntries(environmentId).filter(
    (entry) =>
      isProviderInstancePickerVisible(entry) &&
      isProviderInstancePickerReady(entry) &&
      entry.models.length > 0,
  );
  if (entries.length === 0) return null;
  const seated = controls.selections ?? (controls.current ? [controls.current] : []);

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
        modelOptions: remaining.options ?? [],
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
      <p className="mb-2.5 text-xs text-muted-foreground">
        {controls.multiple ? (
          <T>
            Pick agents in speaking order. Selecting a highlighted agent removes all its models.
          </T>
        ) : (
          <T>Who answers this chat?</T>
        )}
      </p>
      <ul
        aria-label={gt`Agents in this chat`}
        className="flex max-w-full flex-wrap items-stretch justify-center gap-2"
      >
        {entries.slice(0, 8).map((entry) => {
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
                  <span className="truncate text-sm font-semibold text-foreground">{name}</span>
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
