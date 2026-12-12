import type { ModelSelection } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { Button } from "../ui/button";
import { roundTableSpeakerLabel } from "./chatViewSend";
import { speakerColor } from "./roomProtocol";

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
  readonly onChange: (next: ReadonlyArray<ModelSelection> | null) => void;
}) {
  const gt = useGT();
  const move = (from: number, to: number) => {
    if (to < 0 || to >= selections.length) return;
    const next = [...selections];
    const [item] = next.splice(from, 1);
    if (item === undefined) return;
    next.splice(to, 0, item);
    onChange(next);
  };
  const remove = (index: number) => {
    const next = selections.filter((_, candidate) => candidate !== index);
    onChange(next.length > 1 ? next : null);
  };
  return (
    <div
      data-round-table-order
      className="flex flex-wrap items-center gap-1.5 px-3 pt-2 text-xs text-muted-foreground"
    >
      <span className="font-medium">
        <T>Speaking order:</T>
      </span>
      {selections.map((selection, index) => {
        const label = roundTableSpeakerLabel(selection, providerInstanceEntries);
        const entry = providerInstanceEntries.find(
          (candidate) => candidate.instanceId === selection.instanceId,
        );
        return (
          <span
            key={`${selection.instanceId}:${selection.model}`}
            className="inline-flex items-center gap-0.5 rounded-full border border-border bg-background ps-2 pe-0.5 text-foreground"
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
            <span className="max-w-48 truncate ps-1">{label}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={index === 0}
              aria-label={gt`Move ${{ label }} earlier`}
              onClick={() => move(index, index - 1)}
            >
              <ChevronLeftIcon className="rtl:rotate-180" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={index === selections.length - 1}
              aria-label={gt`Move ${{ label }} later`}
              onClick={() => move(index, index + 1)}
            >
              <ChevronRightIcon className="rtl:rotate-180" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Remove ${{ label }} from the round table`}
              onClick={() => remove(index)}
            >
              <XIcon />
            </Button>
          </span>
        );
      })}
    </div>
  );
}
