import { MessageId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  ARTIFACT_PREVIEW_ERROR_MESSAGE_TYPE,
  parseArtifactPreviewErrorMessage,
} from "./artifactPreview";
import { artifactVersionErrorKey, useArtifactStore } from "./artifactStore";
import {
  answerDraft,
  artifactFileName,
  artifactFromFence,
  extractArtifacts,
  hasUnclosedCodeFence,
  resolveWorkingArtifact,
  unclosedCodeFence,
  withDraft,
  workingArtifactRef,
} from "./artifacts";

const message = (id: string, text: string) => ({ id: MessageId.make(id), text });

describe("working versions", () => {
  it("keeps a selected answer across newer drafts, duplicate text and older pages", () => {
    const original = message("first", "# הצעה\n\nהנוסח של Claude");
    const draft = answerDraft(original);
    const ref = workingArtifactRef(draft)!;
    const later = message("second", "# הצעה\n\nנוסח חדש");
    const identical = message("third", original.text);
    const history = [message("older", "# הצעה\n\nישן"), original, later, identical];
    expect(extractArtifacts(history)).toHaveLength(0);
    const list = extractArtifacts(history, draft);
    expect(withDraft(list, draft).version).toBe(1);
    expect(withDraft(list, answerDraft(identical)).version).toBe(3);
    expect(resolveWorkingArtifact(history, ref)).toEqual(draft);
    expect(resolveWorkingArtifact([later, identical], ref)).toBeNull();
    expect(resolveWorkingArtifact([{ ...original, text: later.text }, identical], ref)).toBeNull();
    expect(artifactFileName(draft, draft.language)).toBe("הצעה.md");
  });

  it("distinguishes identical fences in the same response, even after line ending normalization", () => {
    const fence = ['~~~markdown title="Notes"', "# Notes", "text", "~~~"].join("\n");
    const text = "Intro\n" + fence + "\n" + fence;
    const response = message("first", text.replaceAll("\n", "\r\n"));
    const [notes] = extractArtifacts([response]);
    const [first, second] = notes!.versions;
    const ref = workingArtifactRef(second!)!;
    expect(ref.fence).toEqual(text.lastIndexOf("~~~markdown"));
    expect(workingArtifactRef(first!)?.digest).toBe(ref.digest);
    expect(workingArtifactRef(first!)?.fence).not.toBe(ref.fence);
    expect(resolveWorkingArtifact([{ ...response, text }], ref)).toMatchObject(second!);
    expect(
      resolveWorkingArtifact([{ ...response, text: text.slice(0, ref.fence!) }], ref),
    ).toBeNull();
  });

  it("does not assign a message to a detached library preview or an unfinished fence", () => {
    const draft = artifactFromFence("md", "Plain text", null)!;
    expect(workingArtifactRef(draft)).toBeNull();
    expect(extractArtifacts([message("first", "~~~md\nDraft")])).toHaveLength(0);
    expect(artifactFromFence("md", "  ", null)).toBeNull();
  });

  it("keeps a full answer and the enclosed document separate even with the same title", () => {
    const reply = message("first", "# Notes\n\n~~~md\n# Notes\n\nDraft\n~~~");
    const answer = answerDraft(reply);
    const artifacts = extractArtifacts([reply], answer);
    expect(artifacts.map((artifact) => artifact.key)).toEqual(["markdown:notes", "answer:notes"]);
    expect(resolveWorkingArtifact([reply], workingArtifactRef(answer)!)).toEqual(answer);
  });
});

describe("unclosed code fences", () => {
  it("detects messages cut off mid-code block and ignores closed or inline fences", () => {
    expect(hasUnclosedCodeFence("Intro\n```html\n<div>cut off")).toBe(true);
    expect(unclosedCodeFence('Intro\n~~~html title="Picker"\n<div>cut off')).toEqual({
      language: "html",
      title: "Picker",
      fenceStart: 6,
    });
    expect(hasUnclosedCodeFence("Intro\n```html\n<div>done</div>\n```")).toBe(false);
    expect(hasUnclosedCodeFence("Inline ```code``` stays prose")).toBe(false);
    expect(hasUnclosedCodeFence("````md\n```html\n<div>nested</div>\n```\nstill open")).toBe(true);
    expect(hasUnclosedCodeFence("````md\n```html\n<div>nested</div>\n```\n````")).toBe(false);
  });
});

describe("preview error reporting", () => {
  it("accepts only error messages carrying the matching frame token and tracks errors per version", () => {
    expect(
      parseArtifactPreviewErrorMessage(
        { type: ARTIFACT_PREVIEW_ERROR_MESSAGE_TYPE, token: "tok-1", message: "ReferenceError: x" },
        "tok-1",
      ),
    ).toBe("ReferenceError: x");
    expect(
      parseArtifactPreviewErrorMessage(
        { type: ARTIFACT_PREVIEW_ERROR_MESSAGE_TYPE, token: "tok-2", message: "ReferenceError: x" },
        "tok-1",
      ),
    ).toBeNull();
    expect(
      parseArtifactPreviewErrorMessage({ type: "other", token: "tok-1", message: "err" }, "tok-1"),
    ).toBeNull();

    const v1 = artifactFromFence("html", "<!doctype html><html><body>v1</body></html>", "Demo")!;
    const v2 = artifactFromFence("html", "<!doctype html><html><body>v2</body></html>", "Demo")!;
    const k1 = artifactVersionErrorKey("env:thread", v1);
    const k2 = artifactVersionErrorKey("env:thread", v2);
    expect(k1).not.toBe(k2);
    useArtifactStore.getState().setError(k1, "TypeError: boom");
    expect(useArtifactStore.getState().errors[k1]).toBe("TypeError: boom");
    expect(useArtifactStore.getState().errors[k2]).toBeUndefined();
    useArtifactStore.getState().setError(k1, null);
    expect(useArtifactStore.getState().errors[k1]).toBeUndefined();
  });
});
