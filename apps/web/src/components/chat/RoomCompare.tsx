import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, Columns3Icon } from "lucide-react";
import { type CSSProperties, useState } from "react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { useRoomStore } from "../../roomStore";
import { useQuietThreadProjection } from "../../state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { AgentAvatar } from "./AgentAvatar";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { parseRoomTurn, speakerColor, stripRoomSummaryMark } from "./roomProtocol";

interface ComparedAnswer {
  readonly key: string;
  readonly entry: ProviderInstanceEntry | undefined;
  readonly providerName: string;
  readonly modelName: string;
  readonly text: string;
}

/** The latest answer of every speaker since the user's last own message. */
function useComparedAnswers(
  threadRef: ScopedThreadRef,
  providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyArray<ComparedAnswer> {
  const structure = useQuietThreadProjection(threadRef);
  if (!structure) return [];
  const { messages, runs } = structure.projection;
  const ownMessages = new Set(
    messages
      .filter((message) => message.role === "user" && parseRoomTurn(message.text) === null)
      .map((message) => message.id),
  );
  const opening = runs.findLast((run) => ownMessages.has(run.userMessageId));
  if (!opening) return [];
  const bySpeaker = new Map<string, ComparedAnswer>();
  for (const run of runs) {
    if (run.ordinal < opening.ordinal) continue;
    const reply = messages.findLast(
      (message) => message.role === "assistant" && message.runId === run.id,
    );
    if (!reply || reply.text.trim().length === 0) continue;
    // The summary speaks for the room, not for one seat.
    if (stripRoomSummaryMark(reply.text) !== null) continue;
    const slug = run.modelSelection.model;
    const key = `${run.providerInstanceId}:${slug}`;
    const entry = providerInstanceEntries.find(
      (candidate) => candidate.instanceId === run.providerInstanceId,
    );
    const model = entry?.models.find((candidate) => candidate.slug === slug);
    bySpeaker.delete(key);
    bySpeaker.set(key, {
      key,
      entry,
      providerName: entry?.displayName ?? run.providerInstanceId,
      modelName: model && entry ? getTriggerDisplayModelName(model, entry.driverKind) : slug,
      text: reply.text,
    });
  }
  return [...bySpeaker.values()];
}

function RoomCompareColumns({
  threadRef,
  providerInstanceEntries,
  onContinueFrom,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly onContinueFrom: (name: string) => void;
}) {
  const answers = useComparedAnswers(threadRef, providerInstanceEntries);
  if (answers.length === 0) {
    return (
      <p className="px-6 pb-6 text-sm text-muted-foreground">
        <T>No answers to compare yet. Send a message to the room first.</T>
      </p>
    );
  }
  return (
    <div
      data-room-compare
      className="grid min-h-0 flex-1 auto-cols-fr grid-flow-col gap-3 overflow-x-auto px-6 pb-6"
    >
      {answers.map((answer) => (
        <section
          key={answer.key}
          data-room-compare-column
          style={
            {
              "--speaker-color": speakerColor(
                answer.entry?.driverKind ?? answer.key,
                answer.entry?.accentColor,
              ),
            } as CSSProperties
          }
          className="flex min-h-0 min-w-64 flex-col rounded-xl border border-(--speaker-color)/40 bg-card"
        >
          <header className="flex items-center gap-2.5 border-b border-border px-3 py-2.5">
            {answer.entry ? <AgentAvatar size="md" entry={answer.entry} /> : null}
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate text-sm font-semibold text-(--speaker-color)">
                {answer.modelName}
              </span>
              <span className="truncate text-2xs text-muted-foreground">{answer.providerName}</span>
            </span>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5 text-sm">
            <ChatMarkdown text={answer.text} cwd={undefined} threadRef={threadRef} />
          </div>
          <footer className="border-t border-border p-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => onContinueFrom(answer.modelName)}
            >
              <T>Continue from this one</T>
              <ArrowRightIcon className="size-3.5 rtl:-scale-x-100" />
            </Button>
          </footer>
        </section>
      ))}
    </div>
  );
}

/** Over the composer, only when the room's compare mode is on: opens the answers in columns. */
export function RoomCompareButton({
  threadRef,
  providerInstanceEntries,
  onContinueFrom,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly onContinueFrom: (text: string) => void;
}) {
  const gt = useGT();
  const compareEnabled = useRoomStore((state) => state.compareEnabled);
  const [open, setOpen] = useState(false);
  if (!compareEnabled || !threadRef) return null;
  return (
    <>
      <div data-room-compare-bar className="flex px-3 pt-2">
        <Button type="button" size="xs" variant="outline" onClick={() => setOpen(true)}>
          <Columns3Icon className="size-3" />
          <T>Compare answers</T>
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="sm:max-w-6xl">
          <div className="flex max-h-[80vh] min-h-0 flex-col">
            <DialogHeader>
              <DialogTitle>
                <T>Answers side by side</T>
              </DialogTitle>
            </DialogHeader>
            {open ? (
              <RoomCompareColumns
                threadRef={threadRef}
                providerInstanceEntries={providerInstanceEntries}
                onContinueFrom={(name) => {
                  setOpen(false);
                  onContinueFrom(
                    gt`Continue from the answer of ${{ name }} and set the other answers aside. `,
                  );
                }}
              />
            ) : null}
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
