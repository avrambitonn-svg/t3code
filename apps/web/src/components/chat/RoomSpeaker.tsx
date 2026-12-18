import { useAtomValue } from "@effect/atom-react";
import { ProviderDriverKind, type EnvironmentId, type RunId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  BrainIcon,
  GlobeIcon,
  type LucideIcon,
  PencilLineIcon,
  SearchIcon,
  SquarePenIcon,
  TerminalIcon,
  UsersRoundIcon,
  WrenchIcon,
} from "lucide-react";
import { use, type CSSProperties } from "react";

import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { useRoomAwareProviderEntries } from "../../sharedRooms/sharedRoomProviders";
import { useTimelineVisibleTurnItems } from "../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { AgentAvatar } from "./AgentAvatar";
import { AgentOwnerBadge } from "./AgentOwnerBadge";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { speakerColor, type RoomTurn } from "./roomProtocol";
import { TimelineRowActivityCtx, TimelineRowCtx } from "./timelineRowContext";

export interface RunSpeaker {
  readonly driverKind: ProviderDriverKind;
  readonly providerName: string;
  readonly modelName: string;
  readonly color: string;
  readonly entry: ProviderInstanceEntry | undefined;
}

export function useProviderEntries(
  environmentId: EnvironmentId,
): ReadonlyArray<ProviderInstanceEntry> {
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const derived = deriveProviderInstanceEntries(providers);
  return settings ? applyProviderInstanceSettings(derived, settings, null) : derived;
}

/** Who spoke in a run: its provider, its model and the color that provider speaks in. */
export function useRunSpeaker(runId: RunId | null | undefined): RunSpeaker | null {
  const ctx = use(TimelineRowCtx);
  const entries = useRoomAwareProviderEntries(ctx.activeThreadEnvironmentId, {
    threadId: ctx.threadRef?.threadId ?? null,
  });
  const run = runId ? ctx.runs.find((candidate) => candidate.id === runId) : undefined;
  if (!run) return null;
  const entry = entries.find((candidate) => candidate.instanceId === run.providerInstanceId);
  const driverKind = entry?.driverKind ?? ProviderDriverKind.make(run.providerInstanceId);
  const slug = run.modelSelection.model;
  const model = entry?.models.find((candidate) => candidate.slug === slug);
  return {
    driverKind,
    providerName: entry?.displayName ?? run.providerInstanceId,
    modelName: model ? getTriggerDisplayModelName(model, driverKind) : slug,
    color: speakerColor(driverKind, entry?.accentColor),
    entry,
  };
}

/** Whether more than one model spoke in this thread, which is what makes it a room. */
export function useIsRoomThread(): boolean {
  const ctx = use(TimelineRowCtx);
  const first = ctx.runs[0];
  if (!first) return false;
  return ctx.runs.some(
    (run) =>
      run.providerInstanceId !== first.providerInstanceId ||
      run.modelSelection.model !== first.modelSelection.model,
  );
}

export function speakerStyle(speaker: RunSpeaker | null): CSSProperties | undefined {
  return speaker ? ({ "--speaker-color": speaker.color } as CSSProperties) : undefined;
}

/** What a speaker is doing right now; its icon acts it out beside its name. */
export type SpeakerAction =
  | "thinking"
  | "writing"
  | "running"
  | "editing"
  | "searching"
  | "browsing"
  | "delegating"
  | "tool";

const SPEAKER_ACTION_ICON: Record<SpeakerAction, LucideIcon> = {
  thinking: BrainIcon,
  writing: PencilLineIcon,
  running: TerminalIcon,
  editing: SquarePenIcon,
  searching: SearchIcon,
  browsing: GlobeIcon,
  delegating: UsersRoundIcon,
  tool: WrenchIcon,
};

function actionOfItemType(type: string): SpeakerAction {
  switch (type) {
    case "assistant_message":
    case "proposed_plan":
      return "writing";
    case "command_execution":
      return "running";
    case "file_change":
      return "editing";
    case "file_search":
      return "searching";
    case "web_search":
      return "browsing";
    case "subagent":
    case "thread_created":
      return "delegating";
    case "dynamic_tool":
    case "todo_list":
      return "tool";
    default:
      return "thinking";
  }
}

/** The live action of a run, or null once it is not the run that is working. */
export function useSpeakerAction(runId: RunId | null | undefined): SpeakerAction | null {
  const ctx = use(TimelineRowCtx);
  const activity = use(TimelineRowActivityCtx);
  const live =
    activity.isWorking && runId !== null && runId !== undefined && activity.latestRunId === runId;
  const items = useTimelineVisibleTurnItems(live ? ctx.threadRef : null);
  if (!live) return null;
  const last = items.findLast((projected) => projected.item.runId === runId);
  return last ? actionOfItemType(last.item.type) : "thinking";
}

function SpeakerActionLabel({ action }: { readonly action: SpeakerAction }) {
  const gt = useGT();
  switch (action) {
    case "thinking":
      return gt({ context: "what an AI agent is doing right now" })`thinking`;
    case "writing":
      return gt({ context: "what an AI agent is doing right now" })`writing`;
    case "running":
      return gt({ context: "what an AI agent is doing right now" })`running a command`;
    case "editing":
      return gt({ context: "what an AI agent is doing right now" })`editing files`;
    case "searching":
      return gt({ context: "what an AI agent is doing right now" })`searching the files`;
    case "browsing":
      return gt({ context: "what an AI agent is doing right now" })`searching the web`;
    case "delegating":
      return gt({ context: "what an AI agent is doing right now" })`working with other agents`;
    case "tool":
      return gt({ context: "what an AI agent is doing right now" })`using a tool`;
  }
}

/** A speaker's face and name: the avatar tile, the model, and the provider under it. */
export function SpeakerTag({
  speaker,
  action = null,
}: {
  readonly speaker: RunSpeaker;
  readonly action?: SpeakerAction | null;
}) {
  const ActionIcon = action ? SPEAKER_ACTION_ICON[action] : null;
  return (
    <span
      data-speaker-tag
      data-speaker-driver={speaker.driverKind}
      data-agent-action={action ?? undefined}
      style={speakerStyle(speaker)}
      className="inline-flex min-w-0 items-center gap-2.5"
    >
      <span className="relative inline-flex shrink-0">
        <AgentAvatar
          size="md"
          entry={{
            driverKind: speaker.driverKind,
            displayName: speaker.providerName,
            accentColor: speaker.entry?.accentColor,
            acpRegistryAgentId: speaker.entry?.acpRegistryAgentId,
            acpRegistryIconUrl: speaker.entry?.acpRegistryIconUrl,
            owner: ActionIcon ? undefined : speaker.entry?.owner,
          }}
        />
        {ActionIcon ? (
          <span
            aria-hidden="true"
            data-agent-action-badge
            className="absolute -end-1.5 -bottom-1.5 flex size-4 items-center justify-center rounded-full border border-background bg-(--speaker-color) text-background"
          >
            <ActionIcon className="size-2.5" strokeWidth={2.5} />
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-semibold text-(--speaker-color)">
            {speaker.modelName}
          </span>
          {speaker.entry?.owner ? <AgentOwnerBadge owner={speaker.entry.owner} size="xs" /> : null}
        </span>
        <span className="truncate text-2xs text-muted-foreground">
          {action ? (
            <span role="status" data-agent-action-label className="text-(--speaker-color)">
              <SpeakerActionLabel action={action} />
              <span aria-hidden="true" data-agent-action-dots>
                …
              </span>
            </span>
          ) : (
            speaker.providerName
          )}
        </span>
      </span>
    </span>
  );
}

/** The line that opens a speaker's turn in a room, in place of the hand-off message. */
export function RoomTurnDivider({
  runId,
  turn,
}: {
  readonly runId: RunId | null;
  readonly turn: RoomTurn;
}) {
  const gt = useGT();
  const speaker = useRunSpeaker(runId);
  const action = useSpeakerAction(runId);
  const round = turn.round;
  return (
    <div
      data-room-divider
      data-speaker-driver={speaker?.driverKind}
      style={speakerStyle(speaker) ?? ({ "--speaker-color": "var(--border)" } as CSSProperties)}
      className="flex min-w-0 items-center gap-2.5 pt-3 pb-1"
    >
      {speaker ? (
        <SpeakerTag speaker={speaker} action={action} />
      ) : (
        <span className="truncate text-xs font-medium text-muted-foreground">{turn.speaker}</span>
      )}
      {turn.summary ? (
        <span
          data-room-summary-badge
          className="shrink-0 rounded-full border border-(--speaker-color)/50 px-1.5 py-px text-2xs font-medium text-(--speaker-color)"
        >
          {gt({ context: "label of the turn that sums a discussion up" })`Summary`}
        </span>
      ) : null}
      {turn.role ? (
        <span className="shrink-0 rounded-full border border-(--speaker-color)/50 px-1.5 py-px text-2xs font-medium text-(--speaker-color)">
          {turn.role === "proposer"
            ? gt({ context: "role of an AI agent in a debate" })`Proposer`
            : turn.role === "critic"
              ? gt({ context: "role of an AI agent in a debate" })`Critic`
              : gt({ context: "role of an AI agent in a debate" })`Judge`}
        </span>
      ) : null}
      {round > 1 ? (
        <span className="shrink-0 rounded-full border border-border px-1.5 py-px text-2xs tabular-nums text-muted-foreground">
          {gt`Round ${{ round }}`}
        </span>
      ) : null}
      <span aria-hidden="true" className="h-px flex-1 bg-(--speaker-color) opacity-30" />
    </div>
  );
}

/** Under the user's message: who answers it, in a room or alone. */
export function RoomOpeningSpeaker({ runId }: { readonly runId: RunId | null }) {
  const speaker = useRunSpeaker(runId);
  const action = useSpeakerAction(runId);
  if (!speaker) return null;
  return (
    <div
      data-room-divider
      data-speaker-driver={speaker.driverKind}
      style={speakerStyle(speaker)}
      className="flex min-w-0 items-center gap-2.5 pt-4"
    >
      <SpeakerTag speaker={speaker} action={action} />
      <span aria-hidden="true" className="h-px flex-1 bg-(--speaker-color) opacity-30" />
    </div>
  );
}
