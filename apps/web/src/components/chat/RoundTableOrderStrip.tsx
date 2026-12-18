import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  getDescriptorStringValue,
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { ModelSelection, ProviderInstanceId, ScopedThreadRef } from "@t3tools/contracts";
import { createModelSelection, getProviderOptionDescriptors } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import { GripVerticalIcon, PauseIcon, PlayIcon } from "lucide-react";
import { type PointerEvent, useRef, useState } from "react";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { getProviderModelCapabilities } from "../../providerModels";
import { answeredSeats, planRound, type Pause, type RoomPlan } from "../../roomPlan";
import { useRoomStore } from "../../roomStore";
import { useQuietThreadProjection } from "../../state/entities";
import { Switch } from "../ui/switch";
import { ComposerSeatOptions } from "./ComposerModelEffort";
import { resolveSeatTraitsInput } from "./composerProviderState";
import { AgentOwnerBadge } from "./AgentOwnerBadge";
import { roundTableSpeakerLabel } from "./chatViewSend";
import type { ModelEsque } from "./providerIconUtils";
import { roomRoleForSeat, speakerColor } from "./roomProtocol";

// Some Antigravity catalogs expose reasoning levels as separate model ids.
function modelFamily(option: ModelEsque) {
  return option.name.replace(/ \((low|medium|high|extra high|minimal|max)\)$/i, "");
}

const button =
  "rounded-lg border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-40 aria-pressed:bg-foreground/10 aria-pressed:text-foreground";
const field =
  "mt-0.5 block h-8 w-full min-w-0 truncate rounded-lg border border-border bg-background px-2 text-sm text-foreground";

function Duration({
  name,
  instanceId,
  skip,
  limit,
  set,
}: {
  name: string;
  instanceId: ProviderInstanceId;
  skip: Pause;
  limit: number | null;
  set: (value?: Pause) => void;
}) {
  const gt = useGT();
  const [editing, edit] = useState(false);
  const numberField = useRef<HTMLInputElement>(null);
  const max = limit ?? Number.MAX_SAFE_INTEGER - 1;
  const n = skip === "all" ? max : Math.min(skip, max);
  const custom = max > 3 && (editing || (n > 3 && n < max));
  const change = (value: number) => set(Math.max(1, Math.min(max, Math.trunc(value))));
  const [draft, type] = useState<string | null>(null);
  const label = gt`Rounds to skip for ${{ name }}`;
  return (
    <div data-pause-for={instanceId} className="space-y-2 rounded-lg bg-muted/60 p-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <bdi className="font-medium">{name}</bdi>
        <button type="button" className="text-info" onClick={() => set()}>
          <T>Resume</T>
        </button>
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {[1, 2, 3]
          .filter((v) => v < max)
          .map((v) => (
            <button
              key={v}
              type="button"
              className={button + " min-w-8 grow"}
              aria-pressed={!custom && n === v}
              onClick={() => {
                edit(false);
                set(v);
              }}
            >
              {v}
            </button>
          ))}
        <button
          type="button"
          className={button + " grow"}
          aria-pressed={!custom && n === max}
          onClick={() => {
            edit(false);
            set("all");
          }}
        >
          <T>Entire discussion</T>
        </button>
        {max > 3 && (
          <button
            type="button"
            className={button + " grow"}
            aria-pressed={custom}
            onClick={() => {
              edit(true);
              if (skip === "all") change(4);
              requestAnimationFrame(() => {
                const field = numberField.current;
                field?.focus({ preventScroll: true });
                field?.select();
                field?.closest("[data-pause-for]")?.scrollIntoView({ block: "nearest" });
              });
            }}
          >
            <T>Custom</T>
          </button>
        )}
      </div>
      {custom && (
        <div
          className="flex items-center gap-1.5"
          onKeyDown={(e) => {
            if (e.key === "Escape" || (e.key === "Enter" && e.target instanceof HTMLInputElement)) {
              e.preventDefault();
              e.stopPropagation();
              (e.target as HTMLElement).blur();
            }
          }}
        >
          <button
            className={button}
            type="button"
            aria-label={gt`One less round`}
            disabled={n <= 1}
            onClick={() => change(n - 1)}
          >
            −
          </button>
          <input
            aria-label={label}
            dir="ltr"
            className="w-16 rounded-md border border-border bg-background p-1 text-center tabular-nums"
            ref={numberField}
            inputMode="numeric"
            value={draft ?? String(n)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => type(null)}
            onChange={(e) => {
              const value = e.target.value;
              if (!/^\d*$/.test(value)) return;
              type(value === "" ? "" : String(Math.min(max, Math.max(1, Number(value)))));
              if (value) change(Number(value));
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                type(null);
                change(n + (e.key === "ArrowUp" ? 1 : -1));
              }
            }}
          />
          <button
            className={button}
            type="button"
            aria-label={gt`One more round`}
            disabled={n >= max}
            onClick={() => change(n + 1)}
          >
            +
          </button>
          <input
            type="range"
            aria-label={label}
            className="min-w-0 flex-1 accent-primary"
            min={1}
            max={limit ?? Math.max(20, n)}
            value={n}
            onChange={(e) => change(e.target.valueAsNumber)}
          />
        </div>
      )}
      <div className="text-muted-foreground" aria-live="polite">
        {n >= max ? gt`Returns next message` : gt`Returns in round ${{ round: n + 1 }}`}
      </div>
    </div>
  );
}

// Lift the actual card. Its siblings keep their layout slots until release.
function lift(event: PointerEvent<HTMLElement>, from: number, move: (to: number) => void) {
  if (!event.isPrimary || event.button !== 0) return;
  const handle = event.currentTarget;
  const list = handle.closest<HTMLElement>("[data-round-table-order]");
  const pane = list?.parentElement;
  if (!list || !pane) return;
  const cards = Array.from(list.querySelectorAll<HTMLElement>("[data-room-seat]"));
  const card = cards[from];
  if (!card) return;
  const rects = cards.map((c) => c.getBoundingClientRect());
  const rect = rects[from]!;
  const gap = rects.length > 1 ? rects[1]!.top - rects[0]!.bottom : 0;
  const start = event.clientY + pane.scrollTop;
  const pointer = event.pointerId;
  let to = from;
  let lifted = false;
  handle.setPointerCapture(pointer);
  const drag = (e: globalThis.PointerEvent) => {
    if (e.pointerId !== pointer) return;
    if (!lifted && Math.abs(e.clientY + pane.scrollTop - start) < 4) return;
    lifted = true;
    const bounds = pane.getBoundingClientRect();
    if (e.clientY < bounds.top + 24) pane.scrollTop -= 12;
    if (e.clientY > bounds.bottom - 24) pane.scrollTop += 12;
    const dy = e.clientY + pane.scrollTop - start;
    to = from;
    rects.forEach((r, k) => {
      if (k < from && rect.top + dy < r.top + r.height / 2) to = Math.min(k, to);
      if (k > from && rect.bottom + dy > r.top + r.height / 2) to = Math.max(k, to);
    });
    card.style.zIndex = "2";
    card.style.boxShadow = "0 12px 32px #0006";
    cards.forEach((el, k) => {
      const delta = from < k && k <= to ? -1 : to <= k && k < from ? 1 : 0;
      el.style.transition = el === card ? "none" : "transform 150ms ease";
      el.style.transform =
        el === card
          ? "translateY(" + dy + "px) scale(1.012)"
          : "translateY(" + delta * (rect.height + gap) + "px)";
    });
  };
  const cancel = () => {
    handle.removeEventListener("pointermove", drag);
    handle.removeEventListener("pointerup", drop);
    handle.removeEventListener("lostpointercapture", cancel);
    handle.removeEventListener("pointercancel", cancel);
    document.removeEventListener("keydown", escape, true);
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    cards.forEach((el) => {
      el.style.transition = "";
      el.style.transform = "";
      el.style.zIndex = "";
      el.style.boxShadow = "";
    });
  };
  function drop(e: globalThis.PointerEvent) {
    if (e.pointerId !== pointer) return;
    cancel();
    if (to !== from) move(to);
  }
  function escape(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      cancel();
    }
  }
  document.addEventListener("keydown", escape, true);
  handle.addEventListener("pointermove", drag);
  handle.addEventListener("pointerup", drop);
  handle.addEventListener("lostpointercapture", cancel);
  handle.addEventListener("pointercancel", cancel);
}

export function RoundTableOrderStrip({
  selections,
  providerInstanceEntries,
  onChange,
  threadRef,
  order,
  modelOptions,
  onToggle,
  disabledReason,
}: {
  readonly selections: readonly ModelSelection[];
  readonly providerInstanceEntries: readonly ProviderInstanceEntry[];
  readonly threadRef: ScopedThreadRef;
  readonly order: readonly ModelSelection[];
  readonly modelOptions: ReadonlyMap<ProviderInstanceId, readonly ModelEsque[]>;
  readonly disabledReason: ((id: ProviderInstanceId, model: string) => string | null) | undefined;
  readonly onToggle: (id: ProviderInstanceId, model: string) => void;
  readonly onChange: (next: readonly ModelSelection[], order: readonly ModelSelection[]) => void;
}) {
  const gt = useGT();
  const key = scopedThreadKey(threadRef);
  const roles = useRoomStore((s) => s.rolesEnabled);
  const debate = useRoomStore((s) => s.debateEnabled);
  const limit = useRoomStore((s) => s.roundLimit);
  const plan = useRoomStore((s) => s.plans[key]);
  const setPlan = useRoomStore((s) => s.setPlan);
  const structure = useQuietThreadProjection(threadRef);
  const answered = answeredSeats(structure?.projection);
  const { eligible, first, pauses: activePauses } = planRound(selections, plan, answered);
  const multi = selections.length > 1;
  const entryFor = (id: ProviderInstanceId) =>
    providerInstanceEntries.find((e) => e.instanceId === id);
  const name = (id: ProviderInstanceId) => entryFor(id)?.displayName ?? id;
  const color = (id: ProviderInstanceId) =>
    speakerColor(entryFor(id)?.driverKind ?? id, entryFor(id)?.accentColor);
  const update = (patch: RoomPlan) => {
    setPlan(key, { ...patch, pauses: planRound(selections, patch, answered).pauses });
  };
  const pause = (id: ProviderInstanceId, value?: Pause) => {
    const pauses = { ...plan?.pauses };
    if (value) pauses[id] = value;
    else delete pauses[id];
    update({ ...plan, pauses });
  };
  const active = new Set(selections.map((s) => s.instanceId));
  const save = (next: ModelSelection[]) =>
    onChange(
      next.filter((s) => active.has(s.instanceId)),
      next,
    );
  const remembered = useRef(new Map<string, ModelSelection>());
  return (
    <div data-round-table-order className="flex min-w-0 flex-col gap-2 text-xs">
      {order.map((seat, index) => {
        const id = seat.instanceId,
          entry = entryFor(id);
        const position = selections.findIndex((s) => s.instanceId === id);
        const enabled = position >= 0;
        const label = roundTableSpeakerLabel(seat, providerInstanceEntries);
        const options = modelOptions.get(id) ?? [];
        const replace = (next: ModelSelection) => save(order.map((s) => (s === seat ? next : s)));
        const changeOptions = (next: ModelSelection["options"]) =>
          replace(createModelSelection(id, seat.model, next));
        const traits = entry
          ? resolveSeatTraitsInput({
              provider: entry.driverKind,
              instanceId: id,
              model: seat.model,
              models: entry.models,
              modelOptions: seat.options,
              onModelOptionsChange: changeOptions,
            })
          : null;
        const effort = entry
          ? getProviderOptionDescriptors({
              caps: getProviderModelCapabilities(entry.models, seat.model, entry.driverKind),
              selections: traits?.modelOptions,
            }).find(isReasoningSelect)
          : undefined;
        const currentModel = options.find((o) => o.slug === seat.model);
        const groupLevels = entry?.driverKind === "antigravity" && !effort;
        const family =
          groupLevels && currentModel
            ? options.filter((o) => modelFamily(o) === modelFamily(currentModel))
            : [];
        const variants = family.length > 1 ? family : [];
        const models = groupLevels
          ? options.filter((o) => {
              const same = options.filter((other) => modelFamily(other) === modelFamily(o));
              return (
                o ===
                (same.find((m) => m.slug === seat.model) ??
                  same.find((m) => !m.isUnavailable) ??
                  same[0])
              );
            })
          : options;
        const changeModel = (model: string) => {
          remembered.current.set(JSON.stringify([id, seat.model]), seat);
          replace(
            remembered.current.get(JSON.stringify([id, model])) ?? createModelSelection(id, model),
          );
        };
        const role =
          roles && multi && enabled ? roomRoleForSeat(position, selections.length) : null;
        const move = (to: number) => {
          if (to < 0 || to >= order.length) return;
          const next = [...order];
          next.splice(index, 1);
          next.splice(to, 0, seat);
          save(next);
        };
        const paused = activePauses[id];
        const responding = first.includes(seat);
        const selectedStart = plan?.start === id;
        const firstHere = first[0] === seat && position > 0;
        const canToggle = enabled
          ? multi
          : !!entry?.isAvailable && !disabledReason?.(id, seat.model);
        return (
          <div
            key={id}
            data-room-seat
            className={
              "rounded-xl border border-border bg-foreground/[0.025] px-2.5 py-2 motion-safe:transition-opacity " +
              (enabled ? "" : "opacity-70")
            }
            onKeyDown={(e) => {
              if (e.target instanceof HTMLSelectElement) return;
              if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                e.preventDefault();
                move(index + (e.key === "ArrowUp" ? -1 : 1));
              }
            }}
          >
            <div
              className="flex h-7 cursor-grab items-center gap-1.5 select-none"
              onPointerDown={(e) => {
                if (
                  e.pointerType === "mouse" &&
                  !(e.target as Element).closest("button,[role=switch]")
                )
                  lift(e, index, move);
              }}
            >
              <button
                type="button"
                data-picker-grip
                className="cursor-grab touch-none rounded p-1 hover:bg-muted active:cursor-grabbing"
                aria-label={gt`Drag to reorder ${{ label }}`}
                onPointerDown={(e) => lift(e, index, move)}
                onKeyDown={(e) => {
                  if (!e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                    e.preventDefault();
                    move(index + (e.key === "ArrowUp" ? -1 : 1));
                  }
                }}
              >
                <GripVerticalIcon className="size-4 text-muted-foreground" />
              </button>
              <span
                aria-hidden
                className="grid size-5 shrink-0 place-items-center rounded-full font-semibold text-foreground"
                style={{
                  background: enabled
                    ? "color-mix(in srgb," + color(id) + " 26%,transparent)"
                    : "var(--muted)",
                }}
              >
                {enabled ? position + 1 : "–"}
              </span>
              <bdi className="min-w-0 truncate text-sm font-semibold">{name(id)}</bdi>
              {role && (
                <span className="text-2xs text-muted-foreground">
                  {role === "proposer"
                    ? gt({ context: "role of an AI agent in a debate" })`Proposer`
                    : role === "critic"
                      ? gt({ context: "role of an AI agent in a debate" })`Critic`
                      : gt({ context: "role of an AI agent in a debate" })`Judge`}
                </span>
              )}
              {enabled && multi && (
                <span className="text-2xs text-muted-foreground">
                  {paused
                    ? gt`Paused`
                    : answered.has(id)
                      ? responding
                        ? gt`Will reply again`
                        : gt`Answered`
                      : firstHere
                        ? gt`Starts here`
                        : responding
                          ? null
                          : gt`Skipped`}
                </span>
              )}
              <div className="ms-auto flex shrink-0 items-center gap-2">
                {multi &&
                  enabled &&
                  (position > 0 || answered.size > 0 || selectedStart) &&
                  !paused && (
                    <button
                      type="button"
                      data-picker-start
                      className="flex h-7 items-center justify-center gap-1 rounded-lg border px-2"
                      aria-pressed={selectedStart}
                      onClick={() => {
                        const pauses = plan?.pauses ?? {};
                        update(selectedStart ? { pauses } : { start: id, pauses });
                      }}
                    >
                      <PlayIcon className="size-3 fill-current rtl:rotate-180" />
                      {selectedStart ? gt`Cancel` : gt`From here on`}
                    </button>
                  )}
                <Switch
                  dir="ltr"
                  size="sm"
                  aria-label={name(id)}
                  disabled={!canToggle}
                  checked={enabled}
                  onCheckedChange={() => onToggle(id, seat.model)}
                />
              </div>
            </div>
            <fieldset
              disabled={!enabled}
              className="mt-1 grid min-w-0 grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-2"
            >
              <label className="min-w-0 text-2xs text-muted-foreground">
                <T>Model</T>
                <select
                  dir="ltr"
                  className={field}
                  value={seat.model}
                  onChange={(e) => changeModel(e.target.value)}
                >
                  {!options.some((m) => m.slug === seat.model) && (
                    <option value={seat.model}>{seat.model}</option>
                  )}
                  {models.map((m) => (
                    <option
                      key={m.slug}
                      value={m.slug}
                      disabled={m.isUnavailable || !!disabledReason?.(id, m.slug)}
                    >
                      {groupLevels &&
                      options.some((o) => o !== m && modelFamily(o) === modelFamily(m))
                        ? modelFamily(m)
                        : m.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 text-2xs text-muted-foreground">
                <T>Reasoning effort</T>
                <select
                  dir="ltr"
                  className={field}
                  disabled={!effort && !variants.length}
                  value={
                    effort
                      ? (getDescriptorStringValue(effort, seat) ?? "")
                      : variants.length
                        ? seat.model
                        : ""
                  }
                  onChange={(e) => {
                    if (variants.length) changeModel(e.target.value);
                    else if (effort)
                      changeOptions([
                        ...(traits?.modelOptions ?? []).filter((o) => o.id !== effort.id),
                        { id: effort.id, value: e.target.value },
                      ]);
                  }}
                >
                  {variants.map((o) => (
                    <option
                      key={o.slug}
                      value={o.slug}
                      disabled={o.isUnavailable || !!disabledReason?.(id, o.slug)}
                    >
                      {o.name.slice(modelFamily(o).length).replace(/[()]/g, "").trim() ||
                        gt`Default`}
                    </option>
                  ))}
                  {!variants.length && (!effort || !getDescriptorStringValue(effort, seat)) && (
                    <option disabled value="">{gt`Default`}</option>
                  )}
                  {effort &&
                    selectableProviderOptionChoices(effort).map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                </select>
              </label>
              {traits && <ComposerSeatOptions traits={traits} multi={multi} />}
            </fieldset>
          </div>
        );
      })}
      {!multi ? (
        <p className="text-muted-foreground">
          <T>Enable another agent to start a discussion.</T>
        </p>
      ) : (
        <div className="space-y-2 border-t border-border pt-2">
          <span className="font-medium">
            <T>This time</T>
          </span>{" "}
          {eligible.length > 1 && (
            <span className="text-muted-foreground">
              <T>Click a name to pause for one round</T>
            </span>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {eligible.map(({ instanceId: id }, i) => {
              const skip = activePauses[id];
              return (
                <div key={id} className="flex items-center gap-1">
                  {i > 0 && (
                    <span aria-hidden="true" className="rtl:rotate-180">
                      →
                    </span>
                  )}
                  <button
                    type="button"
                    className="flex h-8 items-center gap-1.5 rounded-full border px-2.5 hover:bg-muted aria-pressed:border-dashed aria-pressed:bg-warning/15"
                    style={{
                      borderColor: color(id),
                      backgroundColor: skip
                        ? undefined
                        : "color-mix(in srgb," + color(id) + " 12%,transparent)",
                    }}
                    aria-pressed={!!skip}
                    disabled={!skip && first.length === 1}
                    onClick={(event) => {
                      pause(id, skip ? undefined : 1);
                      if (skip || !debate) return;
                      const pane = event.currentTarget.closest("[data-room-scroll]");
                      requestAnimationFrame(() => {
                        const duration = pane?.querySelector(
                          "[data-pause-for=" + CSS.escape(id) + "]",
                        );
                        duration?.scrollIntoView({ block: "nearest", behavior: "auto" });
                      });
                    }}
                  >
                    {skip ? (
                      <PauseIcon className="size-3" />
                    ) : (
                      <span
                        className="mx-0.5 size-2 rounded-full"
                        style={{ background: color(id) }}
                      />
                    )}
                    <bdi>{name(id)}</bdi>
                  </button>
                </div>
              );
            })}
          </div>
          {debate &&
            eligible.map(({ instanceId: id }) => {
              const skip = activePauses[id];
              return skip ? (
                <Duration
                  key={id}
                  instanceId={id}
                  name={name(id)}
                  skip={skip}
                  limit={limit}
                  set={(v) => pause(id, v)}
                />
              ) : null;
            })}
          {answered.size > 0 && (
            <p className="text-muted-foreground">
              {first.length === 0
                ? gt`Everyone has answered. Choose a full round in the model picker.`
                : first.some((s) => answered.has(s.instanceId))
                  ? gt`Some agents will reply again.`
                  : gt`Continuing the interrupted round.`}
            </p>
          )}
          <div className="flex flex-wrap gap-1">
            {(first.length !== selections.length || plan?.start) && (
              <button type="button" className={button} onClick={() => setPlan(key, { full: true })}>
                <T>Full round from the top</T>
              </button>
            )}
            {answered.size > 0 && (plan?.start || plan?.full) && (
              <button type="button" className={button} onClick={() => setPlan(key, undefined)}>
                <T>Only unanswered agents</T>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
