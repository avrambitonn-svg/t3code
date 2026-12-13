import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  PinIcon,
  PinOffIcon,
  RotateCwIcon,
  ShapesIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import {
  buildArtifactDocument,
  parseArtifactPreviewErrorMessage,
} from "../../artifacts/artifactPreview";
import {
  artifactFileName,
  extractArtifacts,
  resolveWorkingArtifact,
  workingArtifactRef,
  withDraft,
  type Artifact,
  type ArtifactDraft,
  type ArtifactKind,
} from "../../artifacts/artifacts";
import { artifactVersionErrorKey, useArtifactStore } from "../../artifacts/artifactStore";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useTheme } from "../../hooks/useTheme";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useQuietThreadProjection, useTimelineVisibleTurnItems } from "../../state/entities";
import { useMessageHistory } from "../chat/citationProcedure";
import { ArtifactText } from "./ArtifactText";
import { useWorkingArtifact } from "./useWorkingArtifact";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { ARTIFACT_KIND_ICON, ArtifactKindLabel } from "./ArtifactCard";

function saveText(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The download may start after the click's task.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function draftOf(artifact: Artifact, version: number): ArtifactDraft | null {
  const entry = artifact.versions[version];
  return entry ? { kind: artifact.kind, title: artifact.title, ...entry } : null;
}

type FrameState = { readonly url: string } | { readonly error: string } | null;

/** Runs one version of an artifact in a sandboxed frame. Remount it to run the version again. */
function ArtifactFrame(props: {
  readonly kind: Exclude<ArtifactKind, "markdown">;
  readonly code: string;
  readonly language: string;
  readonly title: string;
  readonly dark: boolean;
  readonly onError?: (message: string) => void;
}) {
  const { kind, code, language, dark, onError } = props;
  const frameToken = useId();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const ownerWindow = useOwnerWindow();
  const reportError = useEffectEvent((message: string) => {
    onError?.(message);
  });
  const [state, setState] = useState<FrameState>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- builds the page from fetched libraries and holds its blob URL for the frame until unmount
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    buildArtifactDocument({ kind, code, language, dark, frameToken }).then(
      (html) => {
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
        setState({ url });
      },
      (cause: unknown) => {
        if (cancelled) return;
        const message = cause instanceof Error ? cause.message : String(cause);
        setState({ error: message });
        reportError(message);
      },
    );
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [kind, code, language, dark, frameToken]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for JS error reports posted from this sandboxed preview iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;
      const reported = parseArtifactPreviewErrorMessage(event.data, frameToken);
      if (reported) reportError(reported);
    };
    ownerWindow.addEventListener("message", handleMessage);
    return () => ownerWindow.removeEventListener("message", handleMessage);
  }, [frameToken, ownerWindow]);

  if (state === null) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        <T>Preparing the preview…</T>
      </div>
    );
  }
  if ("error" in state) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
        <p className="text-sm font-medium">
          <T>This artifact could not be shown</T>
        </p>
        <p className="max-w-md text-xs wrap-anywhere text-muted-foreground">{state.error}</p>
      </div>
    );
  }
  return (
    <iframe
      ref={iframeRef}
      data-artifact-frame
      title={props.title}
      src={state.url}
      sandbox="allow-scripts allow-forms allow-modals"
      className="size-full border-0 bg-white"
    />
  );
}

export function ArtifactPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const threadKey = scopedThreadKey(threadRef);
  const selected = useArtifactStore((state) => state.selected[threadKey] ?? null);
  const select = useArtifactStore((state) => state.select);
  const previewErrors = useArtifactStore((state) => state.errors);
  const setPreviewError = useArtifactStore((state) => state.setError);
  const items = useTimelineVisibleTurnItems(threadRef);
  const working = useQuietThreadProjection(threadRef)?.projection.thread.workingArtifact;
  const { canOperate, saving, save } = useWorkingArtifact(threadRef);
  const { resolvedTheme } = useTheme();
  const [runCount, setRunCount] = useState(0);
  const { copyToClipboard, isCopied } = useCopyToClipboard({ timeout: 1200 });
  const request = selected && "citation" in selected ? selected : null;
  const [mode, setMode] = useState<{ key: string | undefined; view: "preview" | "code" } | null>(
    null,
  );
  const setView = (view: "preview" | "code") => setMode({ key: request?.key, view });
  const citation = request?.citation;
  const ref = citation?.artifact
    ? { messageId: citation.messageId, ...citation.artifact }
    : selected
      ? null
      : working;
  const messages = items.flatMap(({ item }) =>
    item.type === "assistant_message" && !item.streaming
      ? [{ id: item.messageId, text: item.text }]
      : [],
  );
  const resolved = ref ? resolveWorkingArtifact(messages, ref) : null;
  const history = useMessageHistory(
    ref && !resolved
      ? {
          ...threadRef,
          key: request?.key ?? "working",
          messageId: ref.messageId,
        }
      : null,
  );

  // Never fall back to a lookalike or the latest reply when asked for a specific version.
  if (ref && !resolved) {
    return (
      <div
        data-artifact-panel
        role="status"
        className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-sm"
      >
        {history._tag === "loading" ? (
          <Spinner className="size-4" />
        ) : (
          <>
            <T>This version is unavailable or its source has changed.</T>
            {request ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => select(threadKey, null)}
              >
                <T>Back to artifacts</T>
              </Button>
            ) : canOperate ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={saving}
                onClick={() => void save(null)}
              >
                <T>Unpin version</T>
              </Button>
            ) : null}
          </>
        )}
      </div>
    );
  }

  const chosen = selected && "code" in selected ? selected : resolved;
  const scanned = extractArtifacts(messages, chosen ?? undefined);
  const newest = scanned.at(-1);
  const draft = chosen ?? (newest ? draftOf(newest, newest.versions.length - 1) : null);

  if (!draft) {
    return (
      <div
        data-artifact-panel
        className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center"
      >
        <ShapesIcon className="size-7 text-muted-foreground" strokeWidth={1.4} />
        <p className="text-sm font-medium">
          <T>No artifacts yet</T>
        </p>
        <p className="max-w-xs text-xs text-muted-foreground">
          <T>
            Open an answer as a document or ask for a web page, an SVG image or a React component.
          </T>
        </p>
      </div>
    );
  }

  const { artifacts, artifact, version } = withDraft(scanned, draft);
  const versionErrorKey = artifactVersionErrorKey(threadKey, draft);
  const versionError = previewErrors[versionErrorKey] ?? null;
  const versionErrorSummary = versionError?.split("\n", 1)[0] ?? null;
  const source = workingArtifactRef(draft);
  const bound = source && (resolved || resolveWorkingArtifact(messages, source)) ? source : null;
  const pinned =
    bound &&
    working &&
    bound.messageId === working.messageId &&
    bound.fence === working.fence &&
    bound.digest === working.digest;
  // A citation can show a document or source, never run an executable preview on arrival.
  const view =
    mode && mode.key === request?.key
      ? mode.view
      : citation?.artifact && artifact.kind !== "markdown"
        ? "code"
        : (citation?.artifact?.view ?? "preview");
  const versionCount = artifact.versions.length;
  const versionNumber = version + 1;
  const Icon = ARTIFACT_KIND_ICON[artifact.kind];
  const step = (next: number) => {
    const target = draftOf(artifact, next);
    if (target) select(threadKey, target);
  };
  const copyLabel = isCopied
    ? gt`Copied`
    : artifact.kind === "markdown"
      ? gt`Copy text`
      : gt`Copy code`;

  return (
    <div data-artifact-panel className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.7} />
        <div className="min-w-0 flex-1">
          <div dir="auto" className="truncate text-sm font-medium">
            {artifact.title}
          </div>
          <div className="truncate text-2xs text-muted-foreground">
            <ArtifactKindLabel kind={artifact.kind} />
          </div>
        </div>
        {versionErrorSummary ? (
          <SharedTooltipTrigger
            label={versionErrorSummary}
            render={<Badge variant="error" size="sm" data-artifact-error-badge />}
          >
            <TriangleAlertIcon />
            <T context="badge when an artifact preview throws a JavaScript error">Error</T>
          </SharedTooltipTrigger>
        ) : null}
        {versionCount > 1 ? (
          <div
            data-artifact-versions
            className="flex shrink-0 items-center rounded-lg border border-border"
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={version === 0}
              aria-label={gt`Previous version`}
              onClick={() => step(version - 1)}
            >
              <ChevronLeftIcon className="rtl:rotate-180" />
            </Button>
            <span className="px-1 text-2xs tabular-nums text-muted-foreground">
              <T context="version 2 of 3 of an artifact">
                v<Var>{versionNumber}</Var> of <Var>{versionCount}</Var>
              </T>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={version === versionCount - 1}
              aria-label={gt`Next version`}
              onClick={() => step(version + 1)}
            >
              <ChevronRightIcon className="rtl:rotate-180" />
            </Button>
          </div>
        ) : null}
        {bound && canOperate ? (
          <Button
            type="button"
            size="xs"
            variant={pinned ? "secondary" : "outline"}
            aria-pressed={Boolean(pinned)}
            disabled={saving}
            onClick={() =>
              void save(pinned ? null : bound).then((saved) => {
                if (
                  saved &&
                  (useArtifactStore.getState().selected[threadKey] ?? null) === selected
                ) {
                  select(threadKey, pinned ? draft : null);
                }
              })
            }
          >
            {pinned ? (
              <>
                <PinOffIcon className="size-3.5" />
                <T>Unpin version</T>
              </>
            ) : (
              <>
                <PinIcon className="size-3.5" />
                <T>Pin version</T>
              </>
            )}
          </Button>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-border px-2 py-1.5">
        <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-input/40 p-0.5">
          <Button
            type="button"
            size="xs"
            variant={view === "preview" ? "secondary" : "ghost"}
            aria-pressed={view === "preview"}
            onClick={() => setView("preview")}
          >
            <EyeIcon className="size-3.5" />
            <T context="show the running artifact">Preview</T>
          </Button>
          <Button
            type="button"
            size="xs"
            variant={view === "code" ? "secondary" : "ghost"}
            aria-pressed={view === "code"}
            onClick={() => setView("code")}
          >
            <CodeIcon className="size-3.5" />
            {artifact.kind === "markdown" ? (
              <T>Source</T>
            ) : (
              <T context="show the artifact's source">Code</T>
            )}
          </Button>
        </div>
        <div className="flex shrink-0 items-center">
          {artifact.kind !== "markdown" ? (
            <SharedTooltipTrigger
              label={gt`Run again`}
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gt`Run again`}
                  onClick={() => {
                    setPreviewError(versionErrorKey, null);
                    setView("preview");
                    setRunCount((count) => count + 1);
                  }}
                />
              }
            >
              <RotateCwIcon className="size-3.5" />
            </SharedTooltipTrigger>
          ) : null}
          <SharedTooltipTrigger
            label={copyLabel}
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={copyLabel}
                onClick={() => copyToClipboard(draft.code)}
              />
            }
          >
            {isCopied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={gt`Download`}
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Download`}
                onClick={() =>
                  saveText(
                    draft.code,
                    artifactFileName(artifact, draft.language),
                    artifact.kind === "html"
                      ? "text/html"
                      : artifact.kind === "svg"
                        ? "image/svg+xml"
                        : "text/plain",
                  )
                }
              />
            }
          >
            <DownloadIcon className="size-3.5" />
          </SharedTooltipTrigger>
        </div>
      </div>
      {artifacts.length > 1 ? (
        <div
          data-artifact-list
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-2 py-1.5"
        >
          {artifacts.map((candidate) => {
            const CandidateIcon = ARTIFACT_KIND_ICON[candidate.kind];
            const active = candidate.key === artifact.key;
            return (
              <button
                key={candidate.key}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  const target = draftOf(candidate, candidate.versions.length - 1);
                  if (target) select(threadKey, target);
                }}
                className={cn(
                  "inline-flex max-w-48 shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  active ? "bg-accent text-foreground" : "text-muted-foreground",
                )}
              >
                <CandidateIcon className="size-3.5 shrink-0" strokeWidth={1.7} />
                <span className="truncate">{candidate.title}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        {view === "preview" && artifact.kind !== "markdown" ? (
          <ArtifactFrame
            key={`${artifact.key}:${version}:${runCount}`}
            kind={artifact.kind}
            code={draft.code}
            language={draft.language}
            title={artifact.title}
            dark={resolvedTheme === "dark"}
            onError={(message) => setPreviewError(versionErrorKey, message)}
          />
        ) : (
          <ArtifactText
            key={`${source?.messageId}:${source?.fence}:${source?.digest}:${view}:${request?.key}`}
            threadRef={threadRef}
            version={canOperate ? bound : null}
            text={draft.code}
            language={draft.language}
            view={view}
            citation={citation?.artifact?.view === view ? citation : null}
          />
        )}
      </div>
    </div>
  );
}
