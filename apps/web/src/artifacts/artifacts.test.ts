import { MessageId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  answerDraft,
  artifactFileName,
  artifactFromFence,
  extractArtifacts,
  resolveWorkingArtifact,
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
