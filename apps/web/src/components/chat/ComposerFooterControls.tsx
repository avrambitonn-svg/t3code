import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { answeredSeats, planRound } from "../../roomPlan";
import { useQuietThreadProjection } from "../../state/entities";
import { useRoomStore } from "../../roomStore";
import { UserRoundIcon, UsersRoundIcon } from "lucide-react";
import { RoomPanel } from "./RoomPanel";
import type {
  ScopedThreadRef,
  ModelSelection,
  ProviderInstanceId,
  RuntimeMode,
} from "@t3tools/contracts";
import { createModelSelection, DEFAULT_ROOM } from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react";
import { type ComponentProps, memo, use, useId, useRef, useState } from "react";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerControl, ComposerControlIcon } from "./ComposerControl";
import { focusRequestedPermission, useComposerMenuProps } from "./composerEventScope";
import { ComposerPrimaryActions } from "./ComposerPrimaryActions";
import { resolveModelPickerSelectedModel } from "./ModelPickerContent";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { resolveRuntimeModeOption } from "./runtimeModeConfig";
import { useComposerMenuState } from "./useComposerMenuState";
import {
  RuntimeModeLimitsTargetContext,
  useProviderRuntimeModeLimits,
} from "../../state/runtimeModeLimits";

export type RuntimeModeOption = ReturnType<typeof resolveRuntimeModeOption>;
export const ComposerFooterModeControls = memo(function ComposerFooterModeControls(props: {
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  size?: "sm" | "xs";
  hidden?: boolean;
  /** How the permissions chip shows: hidden while the thread matches the user's default. */
  accessDisplay?: "label" | "icon" | "hidden";
  /** Draw the icon in the label color, not muted (the mode differs from the user's default). */
  emphasized?: boolean;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const size = props.size ?? "sm";
  const accessDisplay = props.accessDisplay ?? "label";
  const composerFloatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(props.hidden);
  const permissionsChipRef = useRef<HTMLButtonElement>(null);
  const runtimeModeOption =
    props.runtimeModeOptions.find((option) => option.mode === props.runtimeMode) ??
    resolveRuntimeModeOption("approval-required", messages);
  const RuntimeModeIcon = runtimeModeOption.icon;
  // The chip opens the same Permissions toggle used in the model picker and the overflow menu.
  const permissionsTooltip = gt`Permissions: ${{ mode: runtimeModeOption.label }}. ${{ description: runtimeModeOption.description }}`;
  const permissionsChip = (
    <Menu
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) =>
        focusRequestedPermission(isOpen, permissionsChipRef.current)
      }
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <ComposerControl
                  ref={permissionsChipRef}
                  data-composer-shortcut="composer.mode"
                  size={size}
                  // Mirrors the model trigger's trailing pe-1 so the gaps on both sides of the chip match.
                  className="ps-1.5"
                  aria-label={gt`Permissions: ${{ mode: runtimeModeOption.label }}`}
                />
              }
            />
          }
        >
          <ComposerControlIcon
            icon={RuntimeModeIcon}
            size={size}
            // Match the label, not full foreground: the chip's presence already marks the mode.
            {...(props.emphasized ? { className: "text-current" } : {})}
          />
          <span
            data-composer-control-label
            className={accessDisplay === "icon" ? "sr-only" : undefined}
          >
            {runtimeModeOption.label}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="top">{permissionsTooltip}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="start" {...composerFloatingLayerProps}>
        <ComposerPermissionsSection
          runtimeMode={props.runtimeMode}
          runtimeModeOptions={props.runtimeModeOptions}
          onRuntimeModeChange={props.onRuntimeModeChange}
        />
      </MenuPopup>
    </Menu>
  );

  return accessDisplay === "hidden" ? null : permissionsChip;
});

/**
 * Permission modes as one horizontal toggle, with the shown mode named below.
 * Each segment is a real menu radio item, so arrow keys reach it from the rest of the menu
 * and a pick closes the menu. Lives inside a Menu: the permissions chip, the model picker,
 * or the overflow menu.
 */
export function ComposerPermissionsSection(props: {
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  // Hover or keyboard focus previews a mode's name and description before a pick.
  const [previewMode, setPreviewMode] = useState<RuntimeMode | null>(null);
  const shownMode = previewMode ?? props.runtimeMode;
  const shown =
    props.runtimeModeOptions.find((option) => option.mode === shownMode) ??
    resolveRuntimeModeOption("approval-required", messages);
  const descriptionId = useId();
  // Mounted only while a picker is open, so this asks the server again each time one opens.
  useProviderRuntimeModeLimits(use(RuntimeModeLimitsTargetContext), "picker");
  return (
    <div data-composer-permissions className="grid w-72 gap-1.5 px-2 py-1.5">
      <div className="font-medium text-muted-foreground text-xs">
        <T>Permissions</T>
      </div>
      <MenuPrimitive.RadioGroup
        aria-label={gt`Permissions`}
        value={props.runtimeMode}
        onValueChange={(value: RuntimeMode) => {
          if (value !== props.runtimeMode) props.onRuntimeModeChange(value);
        }}
        className="flex rounded-lg bg-input/40 p-0.5"
        // Menus navigate with Up/Down only; the row reads horizontally, so Left/Right move too.
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
          );
          const index = items.findIndex((item) => item === document.activeElement);
          const next = items[index + (event.key === "ArrowRight" ? 1 : -1)];
          if (index < 0 || !next) return;
          event.preventDefault();
          event.stopPropagation();
          next.focus();
        }}
      >
        {props.runtimeModeOptions.map((option) => {
          const OptionIcon = option.icon;
          return (
            <MenuPrimitive.RadioItem
              key={option.mode}
              value={option.mode}
              disabled={option.disabledReason !== undefined}
              label={option.label}
              aria-label={option.label}
              aria-describedby={`${descriptionId}-${option.mode}`}
              closeOnClick
              onPointerEnter={() => setPreviewMode(option.mode)}
              onPointerLeave={() => setPreviewMode(null)}
              onFocus={() => setPreviewMode(option.mode)}
              onBlur={() => setPreviewMode(null)}
              className="flex h-6 flex-1 cursor-pointer items-center justify-center text-muted-foreground outline-none first:rounded-l-md last:rounded-r-md data-disabled:cursor-not-allowed data-disabled:opacity-40 data-checked:bg-input/72 data-checked:text-foreground data-highlighted:text-foreground not-data-checked:data-highlighted:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset forced-colors:data-checked:outline-2 forced-colors:data-checked:outline-solid forced-colors:data-checked:-outline-offset-2"
            >
              <OptionIcon aria-hidden="true" className="size-3.5" />
            </MenuPrimitive.RadioItem>
          );
        })}
      </MenuPrimitive.RadioGroup>
      {/* Static per-mode descriptions for screen readers; the preview below is visual only. */}
      {props.runtimeModeOptions.map((option) => (
        <span key={option.mode} id={`${descriptionId}-${option.mode}`} className="sr-only">
          {option.disabledReason ?? option.description}
        </span>
      ))}
      <div className="grid gap-0.5" aria-hidden="true">
        <span
          className={
            shownMode === props.runtimeMode
              ? "text-foreground text-sm"
              : "text-muted-foreground text-sm"
          }
        >
          {shown.label}
        </span>
        {/* Two lines reserved so the menu does not shift while you preview modes. */}
        <span className="min-h-8 text-muted-foreground text-xs leading-4">
          {shown.disabledReason ?? shown.description}
        </span>
      </div>
    </div>
  );
}

export const ComposerFooterPrimaryActions = memo(function ComposerFooterPrimaryActions(props: {
  children?: React.ReactNode;
  compact: boolean;
  canOperateThread: boolean;
  isPreparingWorktree: boolean;
  pendingAction: {
    questionIndex: number;
    isLastQuestion: boolean;
    canAdvance: boolean;
    isResponding: boolean;
    isComplete: boolean;
  } | null;
  isRunning: boolean;
  canInterrupt: boolean;
  runId: string | null;
  followUpBehavior: "queue" | "steer";
  canSteer: boolean;
  alternateShortcutLabel: string | null;
  stopShortcutLabel?: string | null;
  voiceInputActive?: boolean;
  isSendBusy: boolean;
  isSendHeld?: boolean;
  sendDisabledReason: string | null;
  isEnvironmentUnavailable: boolean;
  hasSendableContent: boolean;
  canResume: boolean;
  preserveComposerFocusOnPointerDown?: boolean;
  isEditingQueuedMessage: boolean;
  onSubmitMessage: React.MouseEventHandler<HTMLButtonElement>;
  onResume: () => void;
  onPreviousPendingQuestion: () => void;
  onInterrupt: () => void;
  compactBeforeSendTokens: number | null;
  hideCompactToggle: boolean;
  keepFullHistory: boolean;
  onToggleKeepFullHistory: () => void;
}) {
  return (
    <>
      <ComposerPrimaryActions
        compact={props.compact}
        canOperateThread={props.canOperateThread}
        pendingAction={props.pendingAction}
        isRunning={props.isRunning}
        canInterrupt={props.canInterrupt}
        runId={props.runId}
        followUpBehavior={props.followUpBehavior}
        canSteer={props.canSteer}
        alternateShortcutLabel={props.alternateShortcutLabel}
        stopShortcutLabel={props.stopShortcutLabel ?? null}
        voiceInputActive={props.voiceInputActive ?? false}
        isSendBusy={props.isSendBusy}
        isSendHeld={props.isSendHeld ?? false}
        sendDisabledReason={props.sendDisabledReason}
        isEnvironmentUnavailable={props.isEnvironmentUnavailable}
        isPreparingWorktree={props.isPreparingWorktree}
        hasSendableContent={props.hasSendableContent}
        canResume={props.canResume}
        preserveComposerFocusOnPointerDown={props.preserveComposerFocusOnPointerDown ?? false}
        isEditingQueuedMessage={props.isEditingQueuedMessage}
        onSubmitMessage={props.onSubmitMessage}
        onResume={props.onResume}
        onPreviousPendingQuestion={props.onPreviousPendingQuestion}
        onInterrupt={props.onInterrupt}
        compactBeforeSendTokens={props.compactBeforeSendTokens}
        hideCompactToggle={props.hideCompactToggle}
        keepFullHistory={props.keepFullHistory}
        onToggleKeepFullHistory={props.onToggleKeepFullHistory}
      >
        {props.children}
      </ComposerPrimaryActions>
    </>
  );
});

/**
 * The composer's model picker. It owns the single- and multi-model selection
 * handlers so they are cached against the selection state, not rebuilt on
 * every ChatComposer render.
 */
export function ComposerModelPicker({
  threadRef,
  effortColumn,
  triggerSuffix,
  triggerDetail,
  multipleModelsEnabled,
  multipleModelSelections,
  onMultipleModelSelectionsChange,
  selectedModelSelection,
  onProviderModelSelect,
  ...pickerProps
}: Omit<
  ComponentProps<typeof ProviderModelPicker>,
  "selectedModels" | "onToggleModel" | "onInstanceModelChange"
> & {
  readonly threadRef: ScopedThreadRef;
  readonly multipleModelsEnabled: boolean;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly onMultipleModelSelectionsChange: (
    selections: ReadonlyArray<ModelSelection> | null,
  ) => void;
  readonly selectedModelSelection: ModelSelection;
  readonly onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean; roomOptions?: ModelSelection["options"] },
  ) => boolean;
}) {
  const gt = useGT();
  const { instanceEntries, modelOptionsByInstance } = pickerProps;

  const hasRoom = (multipleModelSelections?.length ?? 0) > 1;
  const [explicitDiscussion, setExplicitDiscussion] = useState(hasRoom);
  // Latch a newly created roster once, including one started by draft cards.
  // A pending switch to Single must win while the store clears the old seats.
  const [hadRoom, setHadRoom] = useState(hasRoom);
  if (hadRoom !== hasRoom) {
    setHadRoom(hasRoom);
    if (hasRoom) setExplicitDiscussion(true);
  }
  const discussion = multipleModelsEnabled && (explicitDiscussion || hasRoom);
  const roster = multipleModelSelections ?? [selectedModelSelection];
  const key = scopedThreadKey(threadRef);
  const saved = useRoomStore((state) => state.seats[key]);
  const plan = useRoomStore((state) => state.plans[key]);
  const debate = useRoomStore((state) => state.debateEnabled);
  const limit = useRoomStore((state) => state.roundLimit);
  const structure = useQuietThreadProjection(hasRoom ? threadRef : null);
  const answered = answeredSeats(structure?.projection);
  const byId = new Map(roster.map((seat) => [seat.instanceId, seat]));
  const order = (saved?.order ?? []).map((seat) => byId.get(seat.instanceId) ?? seat);
  for (const seat of roster)
    if (!order.some((s) => s.instanceId === seat.instanceId)) order.push(seat);
  for (const entry of instanceEntries) {
    if (!entry.enabled || order.some((s) => s.instanceId === entry.instanceId)) continue;
    const options = modelOptionsByInstance.get(entry.instanceId)?.filter((m) => !m.isUnavailable);
    const model = options?.find((m) => m.isDefault) ?? options?.[0];
    if (model) order.push(createModelSelection(entry.instanceId, model.slug));
  }
  const applyRoster = (
    next: ReadonlyArray<ModelSelection>,
    seats: readonly ModelSelection[] = order,
    keepDiscussion = true,
  ) => {
    const first = next[0];
    if (!first || pickerProps.disabled) return;
    if (next.length === 1) {
      if (
        !onProviderModelSelect(first.instanceId, first.model, {
          focusComposer: false,
          roomOptions: first.options ?? [],
        })
      )
        return;
      if (multipleModelSelections !== null) onMultipleModelSelectionsChange(null);
    } else onMultipleModelSelectionsChange(next);
    const store = useRoomStore.getState();
    store.setSeats(key, {
      discussion: keepDiscussion && next.length > 1,
      order: seats,
      enabled: (keepDiscussion ? next : roster).map((s) => s.instanceId),
    });
    if (!keepDiscussion || next.length < 2) store.setPlan(key, undefined);
    else if (plan) {
      const enabled = new Set(next.map((s) => s.instanceId));
      const updated = {
        ...(plan.start && enabled.has(plan.start) ? { start: plan.start } : {}),
        full: !!plan.full,
      };
      const { pauses } = planRound(next, { ...plan, ...updated }, answered);
      store.setPlan(key, { ...updated, pauses });
    }
    setExplicitDiscussion(keepDiscussion);
  };
  const toggleModel = (instanceId: ProviderInstanceId, model: string) => {
    const existing = byId.get(instanceId);
    const resolved =
      existing &&
      resolveModelPickerSelectedModel({
        driverKind: instanceEntries.find((e) => e.instanceId === instanceId)?.driverKind,
        model: existing.model,
        options: modelOptionsByInstance.get(instanceId) ?? [],
      });
    if (existing && (resolved?.slug ?? existing.model) === model) {
      applyRoster(roster.filter((s) => s.instanceId !== instanceId));
      return;
    }
    const seat = order.find((s) => s.instanceId === instanceId);
    const replacement = seat?.model === model ? seat : createModelSelection(instanceId, model);
    const next = seat ? order.map((s) => (s === seat ? replacement : s)) : [...order, replacement];
    applyRoster(
      next.filter((s) => byId.has(s.instanceId) || s.instanceId === instanceId),
      next,
    );
  };
  const { first, eligible, pauses } = planRound(roster, plan, answered);
  const paused = Object.keys(pauses).length;
  const resume = !plan?.start && !plan?.full && eligible.length < roster.length;
  const firstId = first[0]?.instanceId;
  const startName = instanceEntries.find((e) => e.instanceId === firstId)?.displayName ?? firstId;
  const detail = [
    resume
      ? startName
        ? [gt`Continue`, startName].join(" · ")
        : gt`Everyone has answered. Choose a full round in the model picker.`
      : plan?.start && startName
        ? gt`From ${{ name: startName }}`
        : "",
    paused ? gt`${{ paused }} paused` : "",
    debate ? (limit === null ? gt`No limit` : gt`${{ limit }} rounds`) : "",
  ].filter(Boolean);
  return (
    <ProviderModelPicker
      {...pickerProps}
      effortColumn={
        discussion ? (
          <RoomPanel
            threadRef={threadRef}
            selections={roster}
            order={order}
            modelOptions={modelOptionsByInstance}
            disabledReason={pickerProps.getModelDisabledReason}
            onToggle={toggleModel}
            providerInstanceEntries={instanceEntries}
            onChange={applyRoster}
          />
        ) : (
          effortColumn
        )
      }
      {...(discussion
        ? roster.length > 1
          ? {
              multipleTriggerLabel: [gt`Discussion · ${{ count: first.length }}`, ...detail].join(
                " · ",
              ),
            }
          : { triggerSuffix, triggerDetail: triggerDetail ?? null }
        : { triggerSuffix, triggerDetail: triggerDetail ?? null })}
      {...(multipleModelsEnabled
        ? {
            additiveSelection: discussion,
            ...(discussion ? { selectedModels: roster } : {}),
            onToggleModel: toggleModel,
            roomControls: (
              <fieldset
                disabled={pickerProps.disabled}
                data-room-controls
                className="flex min-w-0 items-center gap-1 rounded-xl bg-foreground/5 p-1"
              >
                <button
                  type="button"
                  aria-pressed={!discussion}
                  onClick={() => {
                    if (discussion) applyRoster(roster.slice(0, 1), order, false);
                  }}
                  data-picker-mode
                >
                  <UserRoundIcon aria-hidden className="size-4" />
                  <T>Single</T>
                </button>
                <button
                  type="button"
                  aria-pressed={discussion}
                  onClick={() => {
                    if (!discussion && saved?.enabled.length) {
                      const restored = order.filter(
                        (s) =>
                          (saved.enabled.includes(s.instanceId) || byId.has(s.instanceId)) &&
                          instanceEntries.some((e) => e.enabled && e.instanceId === s.instanceId),
                      );
                      if (restored.length > 1) {
                        applyRoster(restored);
                        return;
                      }
                    }
                    if (!discussion) {
                      // Keep the single model and its options in its own seat.
                      const defaults = DEFAULT_ROOM.map(
                        ({ selection }) => byId.get(selection.instanceId) ?? selection,
                      ).filter((seat) =>
                        instanceEntries.some(
                          (entry) =>
                            entry.enabled &&
                            entry.instanceId === seat.instanceId &&
                            entry.models.some((model) => model.slug === seat.model),
                        ),
                      );
                      if (
                        defaults.length > 1 &&
                        defaults.some((s) => s.instanceId === roster[0]?.instanceId)
                      ) {
                        applyRoster(defaults, [
                          ...defaults,
                          ...order.filter(
                            (s) => !defaults.some((d) => d.instanceId === s.instanceId),
                          ),
                        ]);
                        return;
                      }
                    }
                    setExplicitDiscussion(true);
                  }}
                  data-picker-mode
                >
                  <UsersRoundIcon aria-hidden className="size-4" />
                  <T>Discussion</T>
                  {discussion && (
                    <span
                      aria-hidden
                      data-room-count
                      className="grid size-5 place-items-center rounded-md bg-foreground/10 text-xs tabular-nums"
                    >
                      {roster.length}
                    </span>
                  )}
                </button>
              </fieldset>
            ),
          }
        : {})}
      onInstanceModelChange={(instanceId, model) => {
        onMultipleModelSelectionsChange(null);
        onProviderModelSelect(instanceId, model);
      }}
    />
  );
}
