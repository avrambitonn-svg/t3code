/**
 * Artifacts: self-contained things a model wrote that are worth opening beside the chat, such as a
 * web page, an SVG image or a React component. They are found in the fenced code of the replies.
 */
import { msg } from "gt-react";

import { m } from "../i18n/messages";

export type ArtifactKind = "html" | "svg" | "react";

export interface ArtifactVersion {
  readonly code: string;
  readonly language: string;
}

export interface ArtifactDraft extends ArtifactVersion {
  readonly kind: ArtifactKind;
  readonly title: string;
}

export interface Artifact {
  readonly key: string;
  readonly kind: ArtifactKind;
  readonly title: string;
  /** Oldest first: a later fence with the same title is the next version. */
  readonly versions: ReadonlyArray<ArtifactVersion>;
}

const REACT_LANGUAGES = new Set(["jsx", "tsx", "react"]);
const MIN_HTML_LENGTH = 160;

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

/** The artifact a closed code fence holds, or null when it is ordinary code. */
export function artifactFromFence(
  language: string,
  rawCode: string,
  fenceTitle: string | null,
): ArtifactDraft | null {
  const code = normalizeCode(rawCode);
  const lang = language.toLowerCase();
  const named = fenceTitle?.trim() || null;
  if (lang === "svg" || (lang === "xml" && /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(code))) {
    if (!/<svg[\s>]/i.test(code) || !/<\/svg>\s*$/i.test(code)) return null;
    return {
      kind: "svg",
      language: "svg",
      code,
      title: named ?? titleFromSvg(code) ?? m(msg("SVG image")),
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
      title: named ?? titleFromHtml(code) ?? m(msg("Web page")),
    };
  }
  if (REACT_LANGUAGES.has(lang)) {
    if (!looksLikeReactComponent(code)) return null;
    const name = componentName(code);
    return {
      kind: "react",
      language: lang === "react" ? "jsx" : lang,
      code,
      title: named ?? (name ? spacedName(name) : m(msg("React component"))),
    };
  }
  return null;
}

export function artifactKey(draft: Pick<ArtifactDraft, "kind" | "title">): string {
  return `${draft.kind}:${draft.title.toLowerCase()}`;
}

const FENCE_PATTERN = /^[ \t]{0,3}(`{3,}|~{3,})([^\n`]*)\n([\s\S]*?)\n[ \t]{0,3}\1[ \t]*$/gm;

function titleFromInfo(info: string): string | null {
  const quoted = /title\s*=\s*"([^"]+)"|title\s*=\s*'([^']+)'/.exec(info);
  if (quoted) return (quoted[1] ?? quoted[2] ?? "").trim() || null;
  const rest = info.trim().split(/\s+/).slice(1).join(" ").trim();
  return rest.length > 0 && !rest.includes("=") && !rest.startsWith("{") ? rest : null;
}

/** Every artifact in a conversation, in the order first written, each with all of its versions. */
export function extractArtifacts(texts: ReadonlyArray<string>): ReadonlyArray<Artifact> {
  const byKey = new Map<
    string,
    { kind: ArtifactKind; title: string; versions: ArtifactVersion[] }
  >();
  for (const text of texts) {
    if (!text.includes("```") && !text.includes("~~~")) continue;
    for (const match of text.replace(/\r\n/g, "\n").matchAll(FENCE_PATTERN)) {
      const info = match[2] ?? "";
      const language = info.trim().split(/[\s{:]/)[0] ?? "";
      const draft = artifactFromFence(language, match[3] ?? "", titleFromInfo(info));
      if (!draft) continue;
      const key = artifactKey(draft);
      const existing = byKey.get(key);
      const version = { code: draft.code, language: draft.language };
      if (!existing) {
        byKey.set(key, { kind: draft.kind, title: draft.title, versions: [version] });
      } else if (existing.versions.at(-1)?.code !== draft.code) {
        existing.versions.push(version);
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
    const version = found.versions.findIndex((candidate) => candidate.code === draft.code);
    if (version >= 0) return { artifacts, artifact: found, version };
    const grown = {
      ...found,
      versions: [...found.versions, { code: draft.code, language: draft.language }],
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
    versions: [{ code: draft.code, language: draft.language }],
  };
  return { artifacts: [...artifacts, alone], artifact: alone, version: 0 };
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
