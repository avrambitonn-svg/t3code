import type { ModelSelection } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronUpIcon, ChevronDownIcon, XIcon } from "lucide-react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Button } from "../ui/button";
import { roundTableSpeakerLabel } from "./chatViewSend";
import { useRoomStore } from "../../roomStore";
import { roomRoleForSeat, speakerColor } from "./roomProtocol";

/**
 * The speaking order of a round table: the first model answers the message, then each next one
 * answers in turn and sees the message and every answer before its own.
 */
export function RoundTableOrderStrip({
  selections,
  providerInstanceEntries,
  onChange,
}: {
  readonly selections: ReadonlyArray<ModelSelection>;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly onChange: (next: ReadonlyArray<ModelSelection>) => void;
}) {
  const gt = useGT();
  const roles = useRoomStore((state) => state.rolesEnabled);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= selections.length) return;
    const next = [...selections];
    const [item] = next.splice(from, 1);
    if (item === undefined) return;
    next.splice(to, 0, item);
    onChange(next);
  };
  const remove = (index: number) => {
    if (selections.length < 2) return;
    const next = selections.filter((_, candidate) => candidate !== index);
    onChange(next);
  };
  return (
    <div data-round-table-order className="flex min-w-0 flex-col gap-1 text-xs">
      {selections.map((selection, index) => {
        const role =
          roles && selections.length > 1 ? roomRoleForSeat(index, selections.length) : null;
        const label = roundTableSpeakerLabel(selection, providerInstanceEntries);
        const entry = providerInstanceEntries.find(
          (candidate) => candidate.instanceId === selection.instanceId,
        );
        return (
          <span
            data-room-seat
            tabIndex={-1}
            key={`${selection.instanceId}:${selection.model}`}
            className="flex min-w-0 items-center rounded-md border border-border bg-background ps-1.5 text-foreground"
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{
                background: speakerColor(
                  entry?.driverKind ?? selection.instanceId,
                  entry?.accentColor,
                ),
              }}
            />
            <span className="ps-1 tabular-nums text-muted-foreground">{index + 1}.</span>
            <Tooltip>
              <TooltipTrigger render={<span className="min-w-0 flex-1 ps-1" />}>
                <span className="block truncate">{label}</span>
                {role && (
                  <span className="block truncate text-2xs text-muted-foreground">
                    {role === "proposer"
                      ? gt({ context: "role of an AI agent in a debate" })`Proposer`
                      : role === "critic"
                        ? gt({ context: "role of an AI agent in a debate" })`Critic`
                        : gt({ context: "role of an AI agent in a debate" })`Judge`}
                  </span>
                )}
              </TooltipTrigger>
              <TooltipPopup>{label}</TooltipPopup>
            </Tooltip>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={index === 0}
              aria-label={gt`Move ${{ label }} earlier`}
              onClick={(event) => {
                event.currentTarget.closest<HTMLElement>("[data-room-seat]")?.focus();
                move(index, index - 1);
              }}
            >
              <ChevronUpIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={index === selections.length - 1}
              aria-label={gt`Move ${{ label }} later`}
              onClick={(event) => {
                event.currentTarget.closest<HTMLElement>("[data-room-seat]")?.focus();
                move(index, index + 1);
              }}
            >
              <ChevronDownIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Remove ${{ label }} from the round table`}
              disabled={selections.length === 1}
              onClick={(event) => {
                const seats = event.currentTarget
                  .closest("[data-round-table-order]")
                  ?.querySelectorAll<HTMLElement>("[data-room-seat]");
                (seats?.[index + 1] ?? seats?.[index - 1])?.focus();
                remove(index);
              }}
            >
              <XIcon />
            </Button>
          </span>
        );
      })}
    </div>
  );
}
