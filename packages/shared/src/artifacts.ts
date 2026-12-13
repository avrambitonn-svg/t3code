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
  readonly id?: string;
  readonly untitled?: true;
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
  readonly id?: string;
  readonly untitled?: true;
  readonly kind: ArtifactKind;
  readonly title: string;
  /** Oldest first: a later fence with the same key is the next version. */
  readonly versions: ReadonlyArray<ArtifactVersion>;
}

const REACT_LANGUAGES = new Set(["jsx", "tsx", "react"]);
const MIN_HTML_LENGTH = 160;
const TRAILING_VERSION_PATTERN =
  /(?:\s*[-–—·•:|/(]\s*|\s+)(?:v\d+(?:\.\d+)*|ver(?:sion)?\s*\d+(?:\.\d+)*|גרסה\s*\d+(?:\.\d+)*)\s*\)?$/iu;

interface ParsedFence {
  readonly language: string;
  readonly info: string;
  readonly body: string;
  readonly fenceStart: number;
  readonly closed: boolean;
}

/**
 * CommonMark fenced code block scanner shared by both closed-artifact extraction and unclosed
 * fence detection, so a block closed with a longer fence (e.g. 3 opening, 4 closing) is always
 * parsed identically by both.
 */
function scanCodeFences(text: string): ReadonlyArray<ParsedFence> {
  if (!text.includes("```") && !text.includes("~~~")) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const fences: ParsedFence[] = [];
  let open: {
    readonly marker: "`" | "~";
    readonly length: number;
    readonly language: string;
    readonly info: string;
    readonly fenceStart: number;
    readonly bodyLines: string[];
  } | null = null;
  let offset = 0;
  for (const line of lines) {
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
          info,
          fenceStart: offset,
          bodyLines: [],
        };
      }
    } else {
      const close = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1]![0] === open.marker && close[1]!.length >= open.length) {
        fences.push({
          language: open.language,
          info: open.info,
          body: open.bodyLines.join("\n"),
          fenceStart: open.fenceStart,
          closed: true,
        });
        open = null;
      } else {
        open.bodyLines.push(line);
      }
    }
    offset += line.length + 1;
  }
  if (open !== null) {
    fences.push({
      language: open.language,
      info: open.info,
      body: open.bodyLines.join("\n"),
      fenceStart: open.fenceStart,
      closed: false,
    });
  }
  return fences;
}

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

export function normalizeArtifactId(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** Normalizes punctuation, spacing, case, and trailing version labels into a stable comparison key. */
export function normalizeArtifactTitleKey(title: string): string {
  let cleaned = title.normalize("NFKC").trim().toLowerCase();
  for (let i = 0; i < 3; i++) {
    const stripped = cleaned.replace(TRAILING_VERSION_PATTERN, "").trim();
    if (!stripped || stripped === cleaned) break;
    cleaned = stripped;
  }
  const tokens = cleaned.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return tokens || title.normalize("NFKC").trim().toLowerCase();
}

function boundedLevenshtein(a: string, b: string, maxDistance: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDistance) return maxDistance + 1;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  const current = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      current[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > maxDistance) return maxDistance + 1;
    for (let j = 0; j <= b.length; j++) previous[j] = current[j]!;
  }
  return previous[b.length]!;
}

/** True when two normalized title keys differ only by a minor typo/edit (never distinct labels or numbers). */
export function areSimilarArtifactTitles(a: string, b: string): boolean {
  if (a === b) return true;
  const minLen = Math.min(a.length, b.length);
  const maxLen = Math.max(a.length, b.length);
  if (minLen < 6) return false;
  // Never merge distinct numbered titles like "Chart 1" and "Chart 2".
  if (a.replace(/\D+/g, " ").trim() !== b.replace(/\D+/g, " ").trim()) return false;
  // Never merge distinct short-token labels like "Option A" vs "Option B" or "Plan EN" vs "Plan HE".
  const tokensA = a.split(" ");
  const tokensB = b.split(" ");
  if (tokensA.length === tokensB.length && tokensA.length > 1) {
    let diffIndex = -1;
    let diffCount = 0;
    for (let i = 0; i < tokensA.length; i++) {
      if (tokensA[i] !== tokensB[i]) {
        diffIndex = i;
        diffCount += 1;
      }
    }
    if (diffCount === 1 && Math.min(tokensA[diffIndex]!.length, tokensB[diffIndex]!.length) <= 2) {
      return false;
    }
  }
  const distance = boundedLevenshtein(a, b, 2);
  return distance <= 2 && distance / maxLen <= 0.2;
}

export function extractArtifactFenceId(info: string): string | null {
  const match = /(?:^|\s)id\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"']+))/i.exec(info);
  const value = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
  return value || null;
}

function idFromMarkup(code: string): string | null {
  const metaFirst =
    /<meta[^>]*\bname\s*=\s*["']artifact-id["'][^>]*\bcontent\s*=\s*["']([^"']{1,120})["']/i.exec(
      code,
    )?.[1];
  if (metaFirst?.trim()) return metaFirst.trim();
  const contentFirst =
    /<meta[^>]*\bcontent\s*=\s*["']([^"']{1,120})["'][^>]*\bname\s*=\s*["']artifact-id["']/i.exec(
      code,
    )?.[1];
  if (contentFirst?.trim()) return contentFirst.trim();
  const dataAttr = /\bdata-artifact-id\s*=\s*["']([^"']{1,120})["']/i.exec(code)?.[1];
  return dataAttr?.trim() || null;
}

function titleFromInfo(info: string): string | null {
  const quoted = /title\s*=\s*"([^"]+)"|title\s*=\s*'([^']+)'/.exec(info);
  if (quoted) return (quoted[1] ?? quoted[2] ?? "").trim() || null;
  const withoutId = info.replace(/(?:^|\s)id\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"']+)/gi, " ");
  const rest = withoutId.trim().split(/\s+/).slice(1).join(" ").trim();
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
  fenceId: string | null = null,
): ArtifactDraft | null {
  const code = normalizeCode(rawCode);
  const lang = language.toLowerCase();
  const named = fenceTitle?.trim() || null;
  const rawId = fenceId?.trim() || idFromMarkup(code);
  const normalizedId = rawId ? normalizeArtifactId(rawId) : "";
  const idProp = normalizedId ? { id: normalizedId } : {};
  if ((lang === "md" || lang === "markdown") && code.trim()) {
    return {
      kind: "markdown",
      language: "md",
      code,
      title: named ?? documentTitle(code),
      ...idProp,
    };
  }
  if (lang === "svg" || (lang === "xml" && /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(code))) {
    if (!/<svg[\s>]/i.test(code) || !/<\/svg>\s*$/i.test(code)) return null;
    const explicitTitle = named ?? titleFromSvg(code);
    return {
      kind: "svg",
      language: "svg",
      code,
      title: explicitTitle ?? fallbacks.svg,
      ...(explicitTitle ? {} : { untitled: true as const }),
      ...idProp,
    };
  }
  if (lang === "html" || lang === "htm") {
    const isDocument = /<!doctype html|<html[\s>]|<body[\s>]/i.test(code);
    if (!isDocument && code.length < MIN_HTML_LENGTH) return null;
    if (!/<[a-z][\s\S]*>/i.test(code)) return null;
    const explicitTitle = named ?? titleFromHtml(code);
    return {
      kind: "html",
      language: "html",
      code,
      title: explicitTitle ?? fallbacks.html,
      ...(explicitTitle ? {} : { untitled: true as const }),
      ...idProp,
    };
  }
  if (REACT_LANGUAGES.has(lang)) {
    if (!looksLikeReactComponent(code)) return null;
    const name = componentName(code);
    const explicitTitle = named ?? (name ? spacedName(name) : null);
    return {
      kind: "react",
      language: lang === "react" ? "jsx" : lang,
      code,
      title: explicitTitle ?? fallbacks.react,
      ...(explicitTitle ? {} : { untitled: true as const }),
      ...idProp,
    };
  }
  return null;
}

export const UNTITLED_ARTIFACT_KEY_SEGMENT = "(untitled)";

export function artifactKey(
  draft: Pick<ArtifactDraft, "kind" | "title" | "origin" | "id" | "untitled">,
): string {
  if (draft.origin?.fence === null) return `answer:${normalizeArtifactTitleKey(draft.title)}`;
  if (draft.id) {
    const normalized = normalizeArtifactId(draft.id);
    if (normalized) return `${draft.kind}:id:${normalized}`;
  }
  if (draft.untitled) return `${draft.kind}:${UNTITLED_ARTIFACT_KEY_SEGMENT}`;
  return `${draft.kind}:${normalizeArtifactTitleKey(draft.title)}`;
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
  for (const fence of scanCodeFences(message.text)) {
    if (!fence.closed) continue;
    const draft = artifactFromFence(
      fence.language,
      fence.body,
      titleFromInfo(fence.info),
      fallbacks,
      extractArtifactFenceId(fence.info),
    );
    if (draft) {
      drafts.push({
        ...draft,
        origin: { messageId: message.id, fence: fence.fenceStart },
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
  type ArtifactBucket = {
    id?: string;
    untitled?: true;
    kind: ArtifactKind;
    title: string;
    normalizedTitle: string;
    isAnswer: boolean;
    versions: ArtifactVersion[];
  };
  const byKey = new Map<string, ArtifactBucket>();
  const answerTitleKey =
    answer?.origin?.fence === null ? normalizeArtifactTitleKey(answer.title) : null;
  for (const message of messages) {
    const drafts = messageFences(message, fallbacks);
    if (
      answerTitleKey !== null &&
      normalizeArtifactTitleKey(documentTitle(message.text)) === answerTitleKey
    ) {
      drafts.push(answerDraft(message));
    }
    for (const draft of drafts) {
      const key = artifactKey(draft);
      const isAnswer = draft.origin?.fence === null;
      const normalizedTitle = normalizeArtifactTitleKey(draft.title);
      const directByKey = byKey.get(key);
      // Only take the direct key match unconditionally when the explicit id matches too; if an
      // earlier title-keyed bucket later adopted an id, fall through to check sibling ambiguity.
      let existing =
        directByKey &&
        (isAnswer ||
          (directByKey.id === draft.id &&
            Boolean(directByKey.untitled) === Boolean(draft.untitled)))
          ? directByKey
          : undefined;
      if (!existing && !isAnswer) {
        if (draft.id) {
          for (const candidate of byKey.values()) {
            if (!candidate.isAnswer && candidate.kind === draft.kind && candidate.id === draft.id) {
              existing = candidate;
              break;
            }
          }
        }
        if (!existing && !draft.untitled) {
          const similarMatches: ArtifactBucket[] = [];
          for (const candidate of byKey.values()) {
            if (
              !candidate.isAnswer &&
              !candidate.untitled &&
              candidate.kind === draft.kind &&
              !(candidate.id && draft.id && candidate.id !== draft.id) &&
              areSimilarArtifactTitles(candidate.normalizedTitle, normalizedTitle)
            ) {
              similarMatches.push(candidate);
            }
          }
          // Merge by title only when unambiguous; two siblings sharing a title stay separate.
          if (similarMatches.length === 1) {
            existing = similarMatches[0];
          }
        }
      }
      if (!existing) {
        let mapKey = key;
        if (byKey.has(mapKey)) {
          let suffix = 2;
          while (byKey.has(`${key}#${suffix}`)) suffix += 1;
          mapKey = `${key}#${suffix}`;
        }
        byKey.set(mapKey, {
          ...(draft.id ? { id: draft.id } : {}),
          ...(draft.untitled ? { untitled: true as const } : {}),
          kind: draft.kind,
          title: draft.title,
          normalizedTitle,
          isAnswer,
          versions: [draft],
        });
      } else {
        existing.versions.push(draft);
        existing.title = draft.title;
        existing.normalizedTitle = normalizedTitle;
        if (!existing.id && draft.id) existing.id = draft.id;
        if (!draft.untitled) delete existing.untitled;
      }
    }
  }
  return [...byKey.entries()].map(([key, value]) => ({
    key,
    ...(value.id ? { id: value.id } : {}),
    ...(value.untitled ? { untitled: true as const } : {}),
    kind: value.kind,
    title: value.title,
    versions: value.versions,
  }));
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
  const isAnswer = draft.origin?.fence === null;
  const draftNormalizedTitle = normalizeArtifactTitleKey(draft.title);
  // Match exact origin first so a detached/library draft without `id` still lands in its own artifact.
  const byOrigin = draft.origin
    ? artifacts.find((artifact) =>
        artifact.versions.some(
          (candidate) =>
            candidate.origin?.messageId === draft.origin?.messageId &&
            candidate.origin?.fence === draft.origin?.fence &&
            candidate.code === draft.code,
        ),
      )
    : undefined;
  const byExplicitId =
    !byOrigin && !isAnswer && draft.id
      ? artifacts.find(
          (artifact) =>
            !artifact.key.startsWith("answer:") &&
            artifact.kind === draft.kind &&
            artifact.id === draft.id,
        )
      : undefined;
  const byExactKey =
    !byOrigin && !byExplicitId
      ? artifacts.find(
          (artifact) =>
            artifact.key === key &&
            (isAnswer ||
              (artifact.id === draft.id && Boolean(artifact.untitled) === Boolean(draft.untitled))),
        )
      : undefined;
  const bySimilarTitle =
    !byOrigin && !byExplicitId && !byExactKey && !isAnswer && !draft.untitled
      ? (() => {
          const similarMatches = artifacts.filter(
            (artifact) =>
              !artifact.key.startsWith("answer:") &&
              !artifact.untitled &&
              artifact.kind === draft.kind &&
              !(artifact.id && draft.id && artifact.id !== draft.id) &&
              areSimilarArtifactTitles(
                normalizeArtifactTitleKey(artifact.title),
                draftNormalizedTitle,
              ),
          );
          return similarMatches.length === 1 ? similarMatches[0] : undefined;
        })()
      : undefined;
  const found = byOrigin ?? byExplicitId ?? byExactKey ?? bySimilarTitle;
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
      title: draft.title,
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
    ...(draft.id ? { id: draft.id } : {}),
    ...(draft.untitled ? { untitled: true as const } : {}),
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
  const last = scanCodeFences(text).at(-1);
  if (!last || last.closed) return null;
  return {
    language: last.language,
    title: titleFromInfo(last.info),
    fenceStart: last.fenceStart,
  };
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
