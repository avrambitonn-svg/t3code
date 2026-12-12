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
  RotateCwIcon,
  ShapesIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { buildArtifactDocument } from "../../artifacts/artifactPreview";
import {
  artifactFileName,
  extractArtifacts,
  withDraft,
  type Artifact,
  type ArtifactDraft,
  type ArtifactKind,
} from "../../artifacts/artifacts";
import { useArtifactStore } from "../../artifacts/artifactStore";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useTheme } from "../../hooks/useTheme";
import { useQuietThreadProjection } from "../../state/entities";
import { cn } from "~/lib/utils";
import ChatMarkdown from "../ChatMarkdown";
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
  readonly kind: ArtifactKind;
  readonly code: string;
  readonly language: string;
  readonly title: string;
  readonly dark: boolean;
}) {
  const { kind, code, language, dark } = props;
  const [state, setState] = useState<FrameState>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- builds the page from fetched libraries and holds its blob URL for the frame until unmount
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    buildArtifactDocument({ kind, code, language, dark }).then(
      (html) => {
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
        setState({ url });
      },
      (cause: unknown) => {
        if (!cancelled) setState({ error: cause instanceof Error ? cause.message : String(cause) });
      },
    );
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [kind, code, language, dark]);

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
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const { resolvedTheme } = useTheme();
  const [view, setView] = useState<"preview" | "code">("preview");
  const [runCount, setRunCount] = useState(0);
  const { copyToClipboard, isCopied } = useCopyToClipboard({ timeout: 1200 });

  const scanned = extractArtifacts(
    (projection?.messages ?? [])
      .filter((message) => message.role === "assistant")
      .map((message) => message.text),
  );
  const newest = scanned.at(-1);
  const draft = selected ?? (newest ? draftOf(newest, newest.versions.length - 1) : null);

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
            Ask for a web page, an SVG image or a React component. It opens here, live, next to the
            conversation.
          </T>
        </p>
      </div>
    );
  }

  const { artifacts, artifact, version } = withDraft(scanned, draft);
  const versionCount = artifact.versions.length;
  const versionNumber = version + 1;
  const Icon = ARTIFACT_KIND_ICON[artifact.kind];
  const step = (next: number) => {
    const target = draftOf(artifact, next);
    if (target) select(threadKey, target);
  };
  const copyLabel = isCopied ? gt`Copied` : gt`Copy code`;

  return (
    <div data-artifact-panel className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-w-0 items-center gap-2 border-b border-border px-3 py-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.7} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{artifact.title}</div>
          <div className="truncate text-2xs text-muted-foreground">
            <ArtifactKindLabel kind={artifact.kind} />
          </div>
        </div>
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
            <T context="show the artifact's source">Code</T>
          </Button>
        </div>
        <div className="flex shrink-0 items-center">
          <SharedTooltipTrigger
            label={gt`Run again`}
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Run again`}
                onClick={() => {
                  setView("preview");
                  setRunCount((count) => count + 1);
                }}
              />
            }
          >
            <RotateCwIcon className="size-3.5" />
          </SharedTooltipTrigger>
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
        {view === "preview" ? (
          <ArtifactFrame
            key={`${artifact.key}:${version}:${runCount}`}
            kind={artifact.kind}
            code={draft.code}
            language={draft.language}
            title={artifact.title}
            dark={resolvedTheme === "dark"}
          />
        ) : (
          <div data-artifact-code className="h-full overflow-auto px-3 py-2">
            <ChatMarkdown
              text={`\`\`\`\`${draft.language}\n${draft.code}\n\`\`\`\``}
              cwd={undefined}
            />
          </div>
        )}
      </div>
    </div>
  );
}
