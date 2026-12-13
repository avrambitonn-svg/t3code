/**
 * Artifacts: self-contained things a model wrote that are worth opening beside the chat, such as a
 * document, web page, SVG image or React component. A document can also be a complete answer.
 */
import type { WorkingArtifact } from "@t3tools/contracts";
import {
  answerDraft,
  areSimilarArtifactTitles,
  artifactFileName,
  artifactFromFence as sharedArtifactFromFence,
  artifactKey,
  extractArtifacts as sharedExtractArtifacts,
  hasUnclosedCodeFence,
  matchesWorkingArtifact,
  normalizeArtifactId,
  normalizeArtifactTitleKey,
  resolveWorkingArtifact as sharedResolveWorkingArtifact,
  unclosedCodeFence,
  withDraft,
  workingArtifactRef,
  type Artifact,
  type ArtifactDraft,
  type ArtifactKind,
  type ArtifactMessage,
  type ArtifactOrigin,
  type ArtifactTitleFallbacks,
  type ArtifactVersion,
  type UnclosedCodeFence,
} from "@t3tools/shared/artifacts";
import { msg } from "gt-react";

import { m } from "../i18n/messages";

export {
  answerDraft,
  areSimilarArtifactTitles,
  artifactFileName,
  artifactKey,
  hasUnclosedCodeFence,
  matchesWorkingArtifact,
  normalizeArtifactId,
  normalizeArtifactTitleKey,
  unclosedCodeFence,
  withDraft,
  workingArtifactRef,
  type Artifact,
  type ArtifactDraft,
  type ArtifactKind,
  type ArtifactMessage,
  type ArtifactOrigin,
  type ArtifactVersion,
  type UnclosedCodeFence,
};

function localizedTitleFallbacks(): ArtifactTitleFallbacks {
  return {
    svg: m(msg("SVG image")),
    html: m(msg("Web page")),
    react: m(msg("React component")),
  };
}

/** The artifact a closed code fence holds, or null when it is ordinary code. */
export function artifactFromFence(
  language: string,
  rawCode: string,
  fenceTitle: string | null,
  fenceId: string | null = null,
): ArtifactDraft | null {
  return sharedArtifactFromFence(language, rawCode, fenceTitle, localizedTitleFallbacks(), fenceId);
}

export function resolveWorkingArtifact(
  messages: ReadonlyArray<ArtifactMessage>,
  ref: WorkingArtifact,
): ArtifactDraft | null {
  return sharedResolveWorkingArtifact(messages, ref, localizedTitleFallbacks());
}

/** Only explicit answer documents join the tab list. A later reply never selects itself. */
export function extractArtifacts(
  messages: ReadonlyArray<ArtifactMessage>,
  answer?: ArtifactDraft,
): ReadonlyArray<Artifact> {
  return sharedExtractArtifacts(messages, answer, localizedTitleFallbacks());
}
