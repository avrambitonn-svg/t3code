import type { ModelSelection } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import { ChevronUpIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { Button } from "../ui/button";
import { useRoomStore } from "../../roomStore";
import { cn } from "~/lib/utils";
import {
  ComposerEffortColumn,
  ComposerSeatSpeed,
  describeComposerEffort,
} from "./ComposerModelEffort";
import { resolveSeatTraitsInput } from "./composerProviderState";
import { DockedPickerContext } from "./ProviderModelPicker";
import { roomRoleForSeat, speakerColor } from "./roomProtocol";

/**
 * The speaking order of a round table: the first model answers the message, then each next one
 * answers in turn and sees the message and every answer before its own. A seat opens its own
 * model options, so two seats can think at different levels.
 */
export function RoundTableOrderStrip({
  selections,
  providerInstanceEntries,
  onChange,
  soloOptions,
}: {
  readonly selections: ReadonlyArray<ModelSelection>;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly onChange: (next: ReadonlyArray<ModelSelection>) => void;
  /** A lone seat is the composer's own model, so its options are the composer's column. */
  readonly soloOptions?: ReactNode;
}) {
  const gt = useGT();
  const roles = useRoomStore((state) => state.rolesEnabled);
  const [undo, setUndo] = useState<{ seat: ModelSelection; index: number } | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  // Focus lands on a seat as it commits; a later frame would lose to the popup's own focus repair.
  const focusRequest = useRef<number | null>(null);
  const focusSeat = (index: number) => {
    focusRequest.current = index;
  };
  const seats = selections.map((selection) => {
    const entry = providerInstanceEntries.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const model = entry?.models.find((candidate) => candidate.slug === selection.model);
    const traits = entry
      ? resolveSeatTraitsInput({
          provider: entry.driverKind,
          instanceId: selection.instanceId,
          model: selection.model,
          models: entry.models,
          modelOptions: selection.options,
          onModelOptionsChange: (options) =>
            onChange(
              selections.map((seat) =>
                seat === selection
                  ? createModelSelection(seat.instanceId, seat.model, options)
                  : seat,
              ),
            ),
        })
      : null;
    return {
      selection,
      agent: entry?.displayName ?? selection.instanceId,
      model: model?.name ?? selection.model,
      effort: describeComposerEffort(traits, "label", "xs").detail,
      color: speakerColor(entry?.driverKind ?? selection.instanceId, entry?.accentColor),
      traits,
    };
  });

  const editing = selections.findIndex((selection) => seatKey(selection) === editingKey);
  const setEditing = (index: number) => {
    const selection = selections[index];
    setEditingKey(selection ? seatKey(selection) : null);
  };
  // Undo brings back only the removed seat, so later edits to the others stay.
  const restorable =
    undo && !selections.some((selection) => seatKey(selection) === seatKey(undo.seat))
      ? undo
      : null;

  const move = (from: number, to: number) => {
    if (to < 0 || to >= selections.length || from === to) return;
    const next = [...selections];
    const [item] = next.splice(from, 1);
    if (item === undefined) return;
    next.splice(to, 0, item);
    onChange(next);
  };
  const remove = (index: number) => {
    if (selections.length < 2) return;
    const seat = selections[index];
    if (seat) setUndo({ seat, index });
    onChange(selections.filter((_, candidate) => candidate !== index));
  };

  const open = seats[editing];
  if (editingKey !== null && !open) setEditingKey(null);
  if (open) {
    const close = () => {
      focusSeat(editing);
      setEditingKey(null);
    };
    return (
      <div
        ref={(node) => {
          const level =
            node?.querySelector<HTMLElement>('[data-effort-level][aria-checked="true"]') ??
            node?.querySelector<HTMLElement>("[data-effort-level], [data-effort-row]");
          if (node && !node.contains(document.activeElement)) (level ?? node).focus();
        }}
        tabIndex={-1}
        data-room-seat-settings
        className="-mx-1.5 flex min-h-0 flex-1 flex-col"
        onKeyDown={(event) => {
          const back = event.currentTarget.matches(":dir(rtl)") ? "ArrowRight" : "ArrowLeft";
          if (event.key !== "Escape" && event.key !== back) return;
          // Menus portal out of this box; their own Escape is not ours.
          if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target))
            return;
          if (event.key === back && event.target instanceof Element) {
            if (event.target.closest("input, [role=switch]")) return;
          }
          // First Escape leaves the seat's options; the next one leaves the room panel.
          event.preventDefault();
          event.stopPropagation();
          close();
        }}
      >
        <button
          type="button"
          data-room-seat-back
          className="mx-1.5 flex items-center gap-1.5 rounded-md px-1 py-1 text-start text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={close}
        >
          <span aria-hidden="true" className="rtl:-scale-x-100">
            ←
          </span>
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ background: open.color }}
          />
          <span className="min-w-0 break-words">
            <bdi>{`${editing + 1}. `}</bdi>
            <bdi>{open.agent}</bdi>
          </span>
        </button>
        {selections.length === 1 && soloOptions ? (
          soloOptions
        ) : (
          <DockedPickerContext value={{ modelLabel: open.model }}>
            <ComposerEffortColumn traits={open.traits} />
            <ComposerSeatSpeed traits={open.traits} />
          </DockedPickerContext>
        )}
      </div>
    );
  }

  return (
    <div data-round-table-order className="flex min-w-0 flex-col gap-1 text-xs">
      {selections.length === 1 ? (
        <p
          role="status"
          dir="auto"
          className="rounded-md border border-warning/32 bg-warning/8 px-2 py-1.5 text-warning-foreground"
        >
          <T>One participant left. Messages go to it alone until you add another model.</T>
        </p>
      ) : null}
      {restorable ? (
        <Button
          type="button"
          variant="outline"
          size="xs"
          data-room-undo
          className="self-start"
          onClick={() => {
            const at = Math.min(restorable.index, selections.length);
            setUndo(null);
            onChange([...selections.slice(0, at), restorable.seat, ...selections.slice(at)]);
            focusSeat(at);
          }}
        >
          <T>Undo remove</T>
        </Button>
      ) : null}
      <ol
        className="flex min-w-0 flex-col gap-1"
        aria-label={gt`Speaking order`}
        onDragLeave={(event) => {
          const to = event.relatedTarget;
          if (!(to instanceof Node && event.currentTarget.contains(to))) setDropAt(null);
        }}
      >
        {seats.map((seat, index) => {
          const role =
            roles && selections.length > 1 ? roomRoleForSeat(index, selections.length) : null;
          const label = `${seat.model} (${seat.agent})`;
          return (
            <li
              ref={(node) => {
                if (node && focusRequest.current === index) {
                  focusRequest.current = null;
                  node.focus();
                }
              }}
              data-room-seat
              tabIndex={0}
              key={seatKey(seat.selection)}
              aria-label={[`${index + 1}. ${label}`, seat.effort].filter(Boolean).join(", ")}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Delete Enter"
              draggable={selections.length > 1}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                // Firefox starts a drag only once it carries data.
                event.dataTransfer.setData("text/plain", seat.model);
                setDragFrom(index);
              }}
              onDragOver={(event) => {
                if (dragFrom === null) return;
                event.preventDefault();
                if (dropAt !== index) setDropAt(index);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragFrom !== null) move(dragFrom, index);
                setDragFrom(null);
                setDropAt(null);
              }}
              onDragEnd={() => {
                setDragFrom(null);
                setDropAt(null);
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                const list = event.currentTarget.parentElement;
                const forward = event.currentTarget.matches(":dir(rtl)")
                  ? "ArrowLeft"
                  : "ArrowRight";
                const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : null;
                if (step !== null && !event.ctrlKey && !event.metaKey) {
                  event.preventDefault();
                  const target = Math.min(Math.max(index + step, 0), selections.length - 1);
                  if (event.altKey) {
                    focusSeat(target);
                    move(index, target);
                  } else list?.querySelectorAll<HTMLElement>("[data-room-seat]")[target]?.focus();
                  return;
                }
                if (event.altKey || event.ctrlKey || event.metaKey) return;
                if (event.key === "Delete" || event.key === "Backspace") {
                  if (selections.length < 2) return;
                  event.preventDefault();
                  remove(index);
                  focusSeat(Math.min(index, selections.length - 2));
                } else if (event.key === "Enter" || event.key === " " || event.key === forward) {
                  event.preventDefault();
                  event.stopPropagation();
                  setEditing(index);
                }
              }}
              className={cn(
                "group/seat flex min-w-0 items-start gap-1.5 rounded-md border border-border bg-background py-1 ps-1.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                selections.length > 1 && "cursor-grab",
                dragFrom === index && "opacity-50",
                dropAt === index &&
                  dragFrom !== null &&
                  dragFrom !== index &&
                  (dragFrom < index
                    ? "border-b-2 border-b-primary"
                    : "border-t-2 border-t-primary"),
              )}
            >
              <span
                aria-hidden="true"
                className="mt-1 size-2 shrink-0 rounded-full"
                style={{ background: seat.color }}
              />
              <span className="tabular-nums text-muted-foreground">{index + 1}.</span>
              <button
                type="button"
                tabIndex={-1}
                data-room-seat-open
                aria-label={gt`Options for ${{ label }}`}
                className="min-w-0 flex-1 cursor-pointer text-start"
                onClick={() => setEditing(index)}
              >
                <span className="block font-medium break-words">
                  <bdi>{seat.agent}</bdi>
                </span>
                <span className="block break-words text-muted-foreground">
                  <bdi>{seat.model}</bdi>
                  {seat.effort ? (
                    <>
                      {" · "}
                      <bdi>{seat.effort}</bdi>
                    </>
                  ) : null}
                </span>
                {role && (
                  <span className="block text-2xs text-muted-foreground">
                    {role === "proposer"
                      ? gt({ context: "role of an AI agent in a debate" })`Proposer`
                      : role === "critic"
                        ? gt({ context: "role of an AI agent in a debate" })`Critic`
                        : gt({ context: "role of an AI agent in a debate" })`Judge`}
                  </span>
                )}
              </button>
              <span className="flex shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  tabIndex={-1}
                  disabled={index === 0}
                  aria-label={gt`Move ${{ label }} earlier`}
                  onClick={() => {
                    focusSeat(index - 1);
                    move(index, index - 1);
                  }}
                >
                  <ChevronUpIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  tabIndex={-1}
                  disabled={index === selections.length - 1}
                  aria-label={gt`Move ${{ label }} later`}
                  onClick={() => {
                    focusSeat(index + 1);
                    move(index, index + 1);
                  }}
                >
                  <ChevronDownIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  tabIndex={-1}
                  aria-label={gt`Remove ${{ label }} from the round table`}
                  disabled={selections.length === 1}
                  onClick={() => {
                    focusSeat(Math.min(index, selections.length - 2));
                    remove(index);
                  }}
                >
                  <XIcon />
                </Button>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const seatKey = (selection: ModelSelection) => `${selection.instanceId}:${selection.model}`;
