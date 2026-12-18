import { useNavigate } from "@tanstack/react-router";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  MessageId,
  ResponseContextRecord,
  ScopedThreadRef,
  TurnItemId,
} from "@t3tools/contracts";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, Columns3Icon, PinIcon, QuoteIcon } from "lucide-react";
import { type CSSProperties, useState } from "react";

import { assistantCitationNavigation } from "../../lib/assistantCitationNavigation";
import { answerDraft, workingArtifactRef } from "../../artifacts/artifacts";
import { useArtifactStore } from "../../artifacts/artifactStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { captureAssistantMessageOpening } from "../../lib/assistantTextSelection";
import { responseContextRecord } from "../../lib/composerContextRecords";
import { useWorkingArtifact } from "../artifacts/useWorkingArtifact";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { useRoomStore } from "../../roomStore";
import { useQuietThreadProjection } from "../../state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { AgentAvatar } from "./AgentAvatar";
import { AgentOwnerBadge } from "./AgentOwnerBadge";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { parseRoomTurn, speakerColor, stripRoomSummaryMark } from "./roomProtocol";

interface ComparedAnswer {
  readonly key: string;
  readonly id: MessageId;
  readonly itemId: TurnItemId;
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
  const { messages, runs, visibleTurnItems } = structure.projection;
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
    const source = visibleTurnItems.find(
      ({ item }) =>
        item.type === "assistant_message" && item.messageId === reply.id && !item.streaming,
    );
    if (!source) continue;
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
      id: reply.id,
      itemId: source.sourceItemId,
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
  canContinue,
  onContinueFrom,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly canContinue: boolean;
  readonly onContinueFrom: (name: string, response: ResponseContextRecord) => void;
}) {
  const answers = useComparedAnswers(threadRef, providerInstanceEntries);
  const { canOperate, saving, save } = useWorkingArtifact(threadRef);
  const choose = async (answer: ComparedAnswer) => {
    const ref = workingArtifactRef(answerDraft(answer));
    const opening = captureAssistantMessageOpening(null, answer.text);
    if (!ref || !opening || !(await save(ref))) return;
    useArtifactStore.getState().select(scopedThreadKey(threadRef), null);
    onContinueFrom(
      answer.modelName,
      responseContextRecord({
        citation: {
          version: 1,
          ...threadRef,
          messageId: ref.messageId,
          ...opening,
          artifact: { fence: ref.fence, digest: ref.digest, view: "code" },
        },
        itemId: answer.itemId,
        subagents: [],
      }),
    );
  };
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
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-(--speaker-color)">
                  {answer.modelName}
                </span>
                {answer.entry?.owner ? (
                  <AgentOwnerBadge owner={answer.entry.owner} size="xs" />
                ) : null}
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
              disabled={!canContinue || !canOperate || saving}
              onClick={() => void choose(answer)}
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

/** Return to the last review separately from the version chosen for the room. */
export function RoomCompareButton({
  threadRef,
  providerInstanceEntries,
  canContinue,
  onContinueFrom,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly canContinue: boolean;
  readonly onContinueFrom: (text: string, response: ResponseContextRecord) => boolean;
}) {
  const gt = useGT();
  const compareEnabled = useRoomStore((state) => state.compareEnabled);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const working = projection?.thread.workingArtifact;
  if (!threadRef) return null;
  const lastQuote = projection?.messages.findLast(
    (message) => message.role === "user" && message.text.includes("[Assistant quote]("),
  );
  const review =
    lastQuote &&
    collectAssistantCitations(lastQuote.text).findLast(
      ({ citation }) =>
        citation.artifact &&
        citation.threadId === threadRef.threadId &&
        citation.environmentId === threadRef.environmentId,
    )?.citation;
  if (!compareEnabled && !working && !review) return null;
  return (
    <>
      <div data-room-compare-bar className="flex flex-wrap gap-1 px-3 pt-2">
        {working ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              useArtifactStore.getState().select(scopedThreadKey(threadRef), null);
              useRightPanelStore.getState().open(threadRef, "artifact");
            }}
          >
            <PinIcon className="size-3" />
            <T>Working version</T>
          </Button>
        ) : null}
        {review ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void navigate(assistantCitationNavigation(review, null))}
          >
            <QuoteIcon className="size-3" />
            <T>Return to passage</T>
          </Button>
        ) : null}
        {compareEnabled ? (
          <Button type="button" size="xs" variant="outline" onClick={() => setOpen(true)}>
            <Columns3Icon className="size-3" />
            <T>Compare answers</T>
          </Button>
        ) : null}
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
                canContinue={canContinue}
                onContinueFrom={(name, response) => {
                  if (
                    onContinueFrom(
                      gt`Continue from the answer of ${{ name }} and set the other answers aside. `,
                      response,
                    )
                  )
                    setOpen(false);
                }}
              />
            ) : null}
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
