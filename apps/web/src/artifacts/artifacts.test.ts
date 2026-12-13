import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, MessageId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { extractFenceId } from "../components/chat/MarkdownCodeBlock.logic";
import {
  ARTIFACT_PREVIEW_ERROR_MESSAGE_TYPE,
  parseArtifactPreviewErrorMessage,
} from "./artifactPreview";
import { useArtifactLibraryStore as library } from "./artifactLibraryStore";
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

describe("stable artifact identity", () => {
  it("groups versions across separator, case, version suffix, and minor title edits", () => {
    const history = [
      message(
        "m1",
        "```html\n<!doctype html><html><head><title>Round Table · בורר מודלים</title></head><body>v1</body></html>\n```",
      ),
      message(
        "m2",
        "```html\n<!doctype html><html><head><title>Round Table - בורר מודלים (v2)</title></head><body>v2</body></html>\n```",
      ),
      message(
        "m3",
        "```html\n<!doctype html><html><head><title>Round Table — בורר המודלים · גרסה 3</title></head><body>v3</body></html>\n```",
      ),
    ];
    const artifacts = extractArtifacts(history);
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]!.versions).toHaveLength(3);
    expect(artifacts[0]!.key).toBe("html:round table בורר מודלים");
    // Clicking the v3 card resolves inside the same artifact rather than creating a duplicate.
    const v3CardDraft = artifactFromFence(
      "html",
      "<!doctype html><html><head><title>Round Table — בורר המודלים · גרסה 3</title></head><body>v3</body></html>",
      null,
    )!;
    const opened = withDraft(artifacts, v3CardDraft);
    expect(opened.artifacts).toHaveLength(1);
    expect(opened.version).toBe(2);
  });

  it("keeps distinct numbered artifacts separate while honoring explicit artifact ids across renames", () => {
    const numbered = extractArtifacts([
      message(
        "n1",
        "```html\n<!doctype html><html><head><title>Chart 1</title></head><body>a</body></html>\n```",
      ),
      message(
        "n2",
        "```html\n<!doctype html><html><head><title>Chart 2</title></head><body>b</body></html>\n```",
      ),
    ]);
    expect(numbered).toHaveLength(2);

    const renamed = extractArtifacts([
      message(
        "r1",
        '```html id="model-picker"\n<!doctype html><html><head><title>Old Picker</title></head><body>v1</body></html>\n```',
      ),
      message(
        "r2",
        '```html\n<!doctype html><html><head><meta name="artifact-id" content="model-picker"><title>Completely Renamed Selector</title></head><body>v2</body></html>\n```',
      ),
    ]);
    expect(renamed).toHaveLength(1);
    expect(renamed[0]!.key).toBe("html:id:model-picker");
    expect(renamed[0]!.title).toBe("Completely Renamed Selector");
    expect(renamed[0]!.versions).toHaveLength(2);

    const transitioned = extractArtifacts([
      message(
        "t1",
        "```html\n<!doctype html><html><head><title>Model Picker</title></head><body>v1</body></html>\n```",
      ),
      message(
        "t2",
        '```html id="picker"\n<!doctype html><html><head><title>Model Picker</title></head><body>v2</body></html>\n```',
      ),
      message(
        "t3",
        '```html id="picker"\n<!doctype html><html><head><title>Brand New Name</title></head><body>v3</body></html>\n```',
      ),
      message(
        "t4",
        "```html\n<!doctype html><html><head><title>Brand New Name</title></head><body>v4</body></html>\n```",
      ),
      message(
        "t5",
        '```html id="other-widget"\n<!doctype html><html><head><title>Brand New Name</title></head><body>other</body></html>\n```',
      ),
    ]);
    expect(transitioned).toHaveLength(2);
    expect(transitioned[0]!.versions).toHaveLength(4);
    expect(transitioned[1]!.key).toBe("html:id:other-widget");

    // When two explicit-id siblings share a title, an un-id'd block must not guess one of them.
    const ambiguous = extractArtifacts([
      message(
        "a1",
        '```html id="left"\n<!doctype html><html><head><title>Dashboard</title></head><body>L</body></html>\n```',
      ),
      message(
        "a2",
        '```html id="right"\n<!doctype html><html><head><title>Dashboard</title></head><body>R</body></html>\n```',
      ),
      message(
        "a3",
        "```html\n<!doctype html><html><head><title>Dashboard</title></head><body>?</body></html>\n```",
      ),
    ]);
    expect(ambiguous.map((item) => [item.key, item.versions.length])).toEqual([
      ["html:id:left", 1],
      ["html:id:right", 1],
      ["html:dashboard", 1],
    ]);

    // Spaces around `id = ...` parse identically in markdown fence metadata and shared extraction.
    expect(extractFenceId('id = "spaced-id" title="Demo"')).toBe("spaced-id");
    expect(extractFenceId("id = bare-id")).toBe("bare-id");

    // Distinct short distinguishing labels like "Option A" vs "Option B" must not merge.
    const options = extractArtifacts([
      message(
        "o1",
        "```html\n<!doctype html><html><head><title>Option A</title></head><body>a</body></html>\n```",
      ),
      message(
        "o2",
        "```html\n<!doctype html><html><head><title>Option B</title></head><body>b</body></html>\n```",
      ),
    ]);
    expect(options).toHaveLength(2);

    // Untitled fallback artifacts keep a locale-independent key and do not collide with "Web page".
    const untitledAndNamed = extractArtifacts([
      message("u1", "```html\n<!doctype html><html><body>untitled</body></html>\n```"),
      message(
        "u2",
        "```html\n<!doctype html><html><head><title>Web page</title></head><body>named</body></html>\n```",
      ),
    ]);
    expect(untitledAndNamed.map((item) => item.key)).toEqual(["html:(untitled)", "html:web page"]);
    const untitledAndExplicitUntitled = extractArtifacts([
      message("u3", "```html\n<!doctype html><html><body>no title</body></html>\n```"),
      message(
        "u4",
        '```html title="Untitled"\n<!doctype html><html><body>explicit untitled</body></html>\n```',
      ),
    ]);
    expect(untitledAndExplicitUntitled.map((item) => item.key)).toEqual([
      "html:(untitled)",
      "html:untitled",
    ]);

    // A fence opened with 3 backticks and closed with 4 backticks is both closed and extractable.
    const longerCloser = message(
      "lc1",
      '```html title="Longer"\n<!doctype html><html><body>ok</body></html>\n````',
    );
    expect(hasUnclosedCodeFence(longerCloser.text)).toBe(false);
    expect(extractArtifacts([longerCloser])).toHaveLength(1);

    // A title-keyed artifact that later adopts `id=left` must not absorb an un-id'd block once `id=right` exists.
    const promotedSiblingAmbiguity = extractArtifacts([
      message("p0", '```html title="Dashboard"\n<!doctype html><html><body>0</body></html>\n```'),
      message(
        "p1",
        '```html title="Dashboard" id=left\n<!doctype html><html><body>1</body></html>\n```',
      ),
      message(
        "p2",
        '```html title="Dashboard" id=right\n<!doctype html><html><body>2</body></html>\n```',
      ),
      message("p3", '```html title="Dashboard"\n<!doctype html><html><body>3</body></html>\n```'),
    ]);
    expect(
      promotedSiblingAmbiguity.map((item) => item.versions.map((v) => v.origin?.messageId)),
    ).toEqual([["p0", "p1"], ["p2"], ["p3"]]);

    // Opening a detached library draft (lacking `id`) still lands in its original artifact by origin.
    const { id: _strippedId, ...withoutId } = {
      kind: ambiguous[1]!.kind,
      title: ambiguous[1]!.title,
      ...ambiguous[1]!.versions[0]!,
    };
    const openedByOrigin = withDraft(ambiguous, withoutId);
    expect(openedByOrigin.artifact.key).toBe("html:id:right");
    expect(openedByOrigin.version).toBe(0);
  });
});

describe("persisted artifact library", () => {
  const ref = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("discussion"));
  const prefix = scopedThreadKey(ref) + "::";
  const legacy = (title: string, seenAt: number) => ({
    ...ref,
    id: prefix + "html:" + title.toLowerCase(),
    title,
    seenAt,
    kind: "html",
    language: "html",
    code: "<html>" + seenAt + "</html>",
    origin: { messageId: MessageId.make("reply-" + seenAt), fence: 0 },
  });
  async function restore(items: unknown[]) {
    const { storage, name } = library.persist.getOptions();
    expect(name).toBe("t3code:artifact-library:v1");
    await storage!.setItem(name!, { version: 0, state: { items } as never });
    await library.persist.rehydrate();
  }

  it("rekeys old titles once, keeping the newest complete draft per scope and kind", async () => {
    const latest = legacy("Round Table · בורר מודלים · v12", 12);
    const older = legacy("Round Table: בורר מודלים", 7);
    const titleKey = prefix + "html:round table בורר מודלים";
    await restore([
      older,
      { ...older, threadId: ThreadId.make("other") },
      latest,
      { ...older, environmentId: EnvironmentId.make("remote") },
      { ...older, kind: "svg" },
      { ...older, id: titleKey, seenAt: 8 },
      null,
    ]);
    const rows = library.getState().items;
    expect(rows.map((row) => row.id)).toEqual([
      titleKey,
      "local:other::html:round table בורר מודלים",
      "remote:discussion::html:round table בורר מודלים",
      prefix + "svg:round table בורר מודלים",
    ]);
    expect(rows[0]).toMatchObject({
      seenAt: 12,
      draft: { title: latest.title, code: latest.code, origin: latest.origin },
    });
    expect(rows[0]!.draft.id).toBeUndefined();
    await library.persist.rehydrate();
    expect(library.getState().items).toEqual(rows);
    library.getState().remember(ref, rows[0]!.draft);
    expect(library.getState().items).toEqual(rows);
    library.getState().forget(titleKey);
    await library.persist.rehydrate();
    expect(library.getState().items).toHaveLength(3);
  });

  it("keeps fence IDs distinct from row IDs and replaces old aliases on redisplay", async () => {
    const left = legacy("Picker", 4);
    const right = legacy("Picker", 5);
    await restore([left, { ...right, id: prefix + "html:id:right" }]);
    const draft = artifactFromFence("html", left.code, left.title, "Left")!;
    library.getState().remember(ref, { ...draft, origin: left.origin });
    library.getState().remember(ref, { ...draft, title: "Renamed", code: "<html>changed</html>" });
    await library.persist.rehydrate();
    expect(library.getState().items.map((row) => [row.id, row.draft.id, row.draft.title])).toEqual([
      [prefix + "html:id:left", "left", "Renamed"],
      [prefix + "html:id:right", "right", "Picker"],
    ]);
  });

  it("upgrades a localized fallback by origin without merging an explicitly named page", async () => {
    const old = legacy("דף אינטרנט", 2);
    await restore([old]);
    library
      .getState()
      .remember(ref, { ...artifactFromFence("html", old.code, null)!, origin: old.origin });
    library.getState().remember(ref, artifactFromFence("html", old.code, "Web page")!);
    expect(library.getState().items.map((row) => row.id)).toEqual([
      prefix + "html:web page",
      prefix + "html:(untitled)",
    ]);
  });
});
