/**
 * Shared artifact parsing, versioning, and working-version resolution used by both server and clients.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { MessageId, WorkingArtifact } from "@t3tools/contracts";

export type ArtifactKind = "html" | "svg" | "react" | "markdown";

export type ArtifactOrigin = Pick<WorkingArtifact, "messageId" | "fence">;

export interface ArtifactMessage {
  readonly id: MessageId;
  readonly text: string;
  readonly author?: string;
}

export interface ArtifactTitleFallbacks {
  readonly svg: string;
  readonly html: string;
  readonly react: string;
}

export const DEFAULT_ARTIFACT_TITLE_FALLBACKS: ArtifactTitleFallbacks = {
  svg: "SVG image",
  html: "Web page",
  react: "React component",
};

export interface ArtifactVersion {
  readonly origin?: ArtifactOrigin;
  readonly code: string;
  readonly language: string;
  readonly author?: string;
}

export interface ArtifactDraft extends ArtifactVersion {
  readonly kind: ArtifactKind;
  readonly title: string;
}

export interface Artifact {
  readonly key: string;
  readonly kind: ArtifactKind;
  readonly title: string;
  /** Oldest first: a later fence with the same key is the next version. */
  readonly versions: ReadonlyArray<ArtifactVersion>;
}

const REACT_LANGUAGES = new Set(["jsx", "tsx", "react"]);
const MIN_HTML_LENGTH = 160;
const FENCE_PATTERN = /^[ \t]{0,3}(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n[ \t]{0,3}\1[ \t]*$/gm;

function normalizeCode(code: string): string {
  return code.replace(/\r\n/g, "\n").replace(/\n+$/, "");
}

function titleFromHtml(code: string): string | null {
  const title = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(code)?.[1]?.trim();
  if (title) return title;
  const heading = /<h1[^>]*>([^<]{1,120})<\/h1>/i.exec(code)?.[1]?.trim();
  return heading || null;
}

function titleFromSvg(code: string): string | null {
  return /<title[^>]*>([^<]{1,120})<\/title>/i.exec(code)?.[1]?.trim() || null;
}

function componentName(code: string): string | null {
  return (
    /export\s+default\s+function\s+([A-Z]\w*)/.exec(code)?.[1] ??
    /export\s+default\s+(?:class\s+)?([A-Z]\w*)/.exec(code)?.[1] ??
    /(?:function|const)\s+([A-Z]\w*)/.exec(code)?.[1] ??
    null
  );
}

function spacedName(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
}

function looksLikeReactComponent(code: string): boolean {
  return (
    /<[A-Za-z][\w.]*[\s/>]/.test(code) &&
    (/export\s+default/.test(code) || /(?:function|const)\s+[A-Z]\w*/.test(code))
  );
}

function titleFromInfo(info: string): string | null {
  const quoted = /title\s*=\s*"([^"]+)"|title\s*=\s*'([^']+)'/.exec(info);
  if (quoted) return (quoted[1] ?? quoted[2] ?? "").trim() || null;
  const rest = info.trim().split(/\s+/).slice(1).join(" ").trim();
  return rest.length > 0 && !rest.includes("=") && !rest.startsWith("{") ? rest : null;
}

function documentTitle(text: string): string {
  return text
    .trimStart()
    .split("\n", 1)[0]!
    .replace(/^#{1,6}\s+/, "")
    .trim()
    .slice(0, 80);
}

/** The artifact a closed code fence holds, or null when it is ordinary code. */
export function artifactFromFence(
  language: string,
  rawCode: string,
  fenceTitle: string | null,
  fallbacks: ArtifactTitleFallbacks = DEFAULT_ARTIFACT_TITLE_FALLBACKS,
): ArtifactDraft | null {
  const code = normalizeCode(rawCode);
  const lang = language.toLowerCase();
  const named = fenceTitle?.trim() || null;
  if ((lang === "md" || lang === "markdown") && code.trim()) {
    return { kind: "markdown", language: "md", code, title: named ?? documentTitle(code) };
  }
  if (lang === "svg" || (lang === "xml" && /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(code))) {
    if (!/<svg[\s>]/i.test(code) || !/<\/svg>\s*$/i.test(code)) return null;
    return {
      kind: "svg",
      language: "svg",
      code,
      title: named ?? titleFromSvg(code) ?? fallbacks.svg,
    };
  }
  if (lang === "html" || lang === "htm") {
    const isDocument = /<!doctype html|<html[\s>]|<body[\s>]/i.test(code);
    if (!isDocument && code.length < MIN_HTML_LENGTH) return null;
    if (!/<[a-z][\s\S]*>/i.test(code)) return null;
    return {
      kind: "html",
      language: "html",
      code,
      title: named ?? titleFromHtml(code) ?? fallbacks.html,
    };
  }
  if (REACT_LANGUAGES.has(lang)) {
    if (!looksLikeReactComponent(code)) return null;
    const name = componentName(code);
    return {
      kind: "react",
      language: lang === "react" ? "jsx" : lang,
      code,
      title: named ?? (name ? spacedName(name) : fallbacks.react),
    };
  }
  return null;
}

export function artifactKey(draft: Pick<ArtifactDraft, "kind" | "title" | "origin">): string {
  if (draft.origin?.fence === null) return `answer:${draft.title.toLowerCase()}`;
  return `${draft.kind}:${draft.title.toLowerCase()}`;
}

export function answerDraft(message: ArtifactMessage): ArtifactDraft {
  return {
    kind: "markdown",
    language: "md",
    title: documentTitle(message.text),
    code: message.text,
    origin: { messageId: message.id, fence: null },
    ...(message.author === undefined ? {} : { author: message.author }),
  };
}

export function workingArtifactRef(draft: ArtifactVersion): WorkingArtifact | null {
  if (!draft.origin) return null;
  return { ...draft.origin, digest: bytesToHex(sha256(utf8ToBytes(draft.code))) };
}

export function matchesWorkingArtifact(version: ArtifactVersion, ref: WorkingArtifact): boolean {
  return (
    version.origin?.messageId === ref.messageId &&
    version.origin.fence === ref.fence &&
    workingArtifactRef(version)?.digest === ref.digest
  );
}

function messageFences(
  message: ArtifactMessage,
  fallbacks: ArtifactTitleFallbacks,
): ArtifactDraft[] {
  const drafts: ArtifactDraft[] = [];
  if (!message.text.includes("```") && !message.text.includes("~~~")) return drafts;
  for (const match of message.text.replace(/\r\n/g, "\n").matchAll(FENCE_PATTERN)) {
    const info = match[2] ?? "";
    const language = info.trim().split(/[\s{:]/)[0] ?? "";
    const draft = artifactFromFence(language, match[3] ?? "", titleFromInfo(info), fallbacks);
    if (draft) {
      drafts.push({
        ...draft,
        origin: { messageId: message.id, fence: match.index },
        ...(message.author === undefined ? {} : { author: message.author }),
      });
    }
  }
  return drafts;
}

export function resolveWorkingArtifact(
  messages: ReadonlyArray<ArtifactMessage>,
  ref: WorkingArtifact,
  fallbacks: ArtifactTitleFallbacks = DEFAULT_ARTIFACT_TITLE_FALLBACKS,
): ArtifactDraft | null {
  const message = messages.find((candidate) => candidate.id === ref.messageId);
  if (!message) return null;
  const draft =
    ref.fence === null
      ? answerDraft(message)
      : messageFences(message, fallbacks).find(
          (candidate) => candidate.origin?.fence === ref.fence,
        );
  return draft && matchesWorkingArtifact(draft, ref) ? draft : null;
}

/** Only explicit answer documents join the tab list. A later reply never selects itself. */
export function extractArtifacts(
  messages: ReadonlyArray<ArtifactMessage>,
  answer?: ArtifactDraft,
  fallbacks: ArtifactTitleFallbacks = DEFAULT_ARTIFACT_TITLE_FALLBACKS,
): ReadonlyArray<Artifact> {
  const byKey = new Map<
    string,
    { kind: ArtifactKind; title: string; versions: ArtifactVersion[] }
  >();
  for (const message of messages) {
    const drafts = messageFences(message, fallbacks);
    if (answer?.origin?.fence === null && documentTitle(message.text) === answer.title) {
      drafts.push(answerDraft(message));
    }
    for (const draft of drafts) {
      const key = artifactKey(draft);
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, { kind: draft.kind, title: draft.title, versions: [draft] });
      } else {
        existing.versions.push(draft);
      }
    }
  }
  return [...byKey.entries()].map(([key, value]) => ({ key, ...value }));
}

/** The artifact list with `draft` in it, so a fence the scan missed still opens. */
export function withDraft(
  artifacts: ReadonlyArray<Artifact>,
  draft: ArtifactDraft,
): {
  readonly artifacts: ReadonlyArray<Artifact>;
  readonly artifact: Artifact;
  readonly version: number;
} {
  const key = artifactKey(draft);
  const found = artifacts.find((artifact) => artifact.key === key);
  if (found) {
    const version = found.versions.findIndex(
      (candidate) =>
        candidate.code === draft.code &&
        (!draft.origin ||
          (candidate.origin?.messageId === draft.origin.messageId &&
            candidate.origin.fence === draft.origin.fence)),
    );
    if (version >= 0) return { artifacts, artifact: found, version };
    const grown = {
      ...found,
      versions: [...found.versions, draft],
    };
    return {
      artifacts: artifacts.map((artifact) => (artifact === found ? grown : artifact)),
      artifact: grown,
      version: grown.versions.length - 1,
    };
  }
  const alone: Artifact = {
    key,
    kind: draft.kind,
    title: draft.title,
    versions: [draft],
  };
  return { artifacts: [...artifacts, alone], artifact: alone, version: 0 };
}

export interface UnclosedCodeFence {
  readonly language: string;
  readonly title: string | null;
  readonly fenceStart: number;
}

/** Returns the trailing unclosed fenced code block when a message was cut off mid-code. */
export function unclosedCodeFence(text: string): UnclosedCodeFence | null {
  if (!text.includes("```") && !text.includes("~~~")) return null;
  const normalized = text.replace(/\r\n/g, "\n");
  let open: {
    readonly marker: "`" | "~";
    readonly length: number;
    readonly language: string;
    readonly title: string | null;
    readonly fenceStart: number;
  } | null = null;
  let offset = 0;
  for (const line of normalized.split("\n")) {
    if (open === null) {
      const match = /^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
      if (match) {
        const markerRun = match[1]!;
        const info = match[2] ?? "";
        const marker = markerRun[0] as "`" | "~";
        // CommonMark: a backtick fence info string cannot contain backticks.
        if (marker === "`" && info.includes("`")) {
          offset += line.length + 1;
          continue;
        }
        const language = info.trim().split(/[\s{:]/)[0] ?? "";
        open = {
          marker,
          length: markerRun.length,
          language,
          title: titleFromInfo(info),
          fenceStart: offset,
        };
      }
    } else {
      const close = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1]![0] === open.marker && close[1]!.length >= open.length) {
        open = null;
      }
    }
    offset += line.length + 1;
  }
  return open ? { language: open.language, title: open.title, fenceStart: open.fenceStart } : null;
}

export function hasUnclosedCodeFence(text: string): boolean {
  return unclosedCodeFence(text) !== null;
}

export function artifactFileName(artifact: Pick<Artifact, "kind" | "title">, language: string) {
  const base =
    artifact.title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "artifact";
  const extension = artifact.kind === "html" ? "html" : artifact.kind === "svg" ? "svg" : language;
  return `${base}.${extension}`;
}
