# Round Table Single Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep one compact model picker on the right, let ordinary clicks add or remove discussion participants, and put speaking order and settings inside that picker.

**Architecture:** Keep T3's existing provider picker, search and keyboard paths. The composer owns explicit discussion intent for the current target while the existing ordered selections remain the sole roster. A one-person discussion displays one checked model and sends through the ordinary single-model path.

**Tech Stack:** TypeScript, React, Base UI, Tailwind, gt-react, Vite+ browser tests.

---

## Boundaries and files

Base `c1d8bbac8`. The right control is the existing T3 picker with fork-specific wiring. The left RoomControl and persistent speaking strip are local additions. The exclusive callback currently clears the roster. The strip also discards the survivor's identity when removing one of two people.

All component paths below are relative to `apps/web/src/components/`. Run shell blocks from the repository root in one shell.

- `ChatView.handoffCompaction.browser.test.tsx` already mounts the real composer with two providers. Extend its regression coverage without changing the existing solo assertion.
- `chat/ChatComposer.tsx` and `chat/ComposerControlsBar.tsx` scope mode to the current composer and remove duplicate UI.
- `chat/ComposerFooterControls.tsx` owns selection transitions and provides popup controls.
- `chat/ProviderModelPicker.tsx` hosts those controls in both layouts. `chat/ModelPickerContent.tsx` routes clicks and Enter through the same selection rule.
- `chat/RoundTableOrderStrip.tsx` becomes a vertical order editor. `chat/RoomControl.tsx` retains settings and the debate banner.
- `apps/web/src/i18n/translations/en.json` and `he.json` carry localized labels using the project's extraction conventions.
- Read `chat/useComposerSend.ts` around 792 and 1758 as the contract. Two or more selections queue on one thread. Never pass a singleton array to this sender. Leave the queue, debate snapshot, settings scope and stop behavior unchanged.

## Agreed UX decisions

Ship two modes. Shift adds a second model and enters Discussion. The fork already queues multiple models on one thread. Keep upstream parallel worktree dispatch out of this change and preserve its code for a separately scoped future option. No new worktrees from a discussion. Explain this in the picker with localized text "Everyone replies in order in this chat". Hide the mode switch when multiple models are unavailable.

The right picker is the only editor in the composer footer. Its single-line trigger shows model icons and a localized count for two or more seats, with full ordered names in the accessible label and tooltip. One seat shows its model name. Preserve the current accessible model name for one seat. The open picker shows a fixed mode row and replaces the solo effort column with Participants or Settings. A single seat answers alone. Switching to Single keeps the first seat. Disable removal of the last seat. Preserve options on retained selections, including two models from the same provider. No automatic turn or dispatch on edits.

- `ChatView.tsx`, `chat/DraftHeroHeadline.tsx` and `chat/DraftAgentRoster.tsx` retain interactive shortcuts on empty drafts backed by the same ordered selections.
- Create `chat/RoomPanel.tsx` for the two views inside the existing docked column. Use the existing scroll boundary and keyboard focus rules described below.

## Task 1 — Make discussion mode explicit

- [ ] **1. Add a failing browser case.** In the test file above duplicate the first test's setup through the Answer 2 assertion inside a new test named `keeps discussion active through a single survivor`. Keep both resource disposals inside the test. Append this body.

```tsx
await page.getByRole("button", { name: "Claude Opus 4.6", exact: true }).click();
const discussion = page.getByRole("button", { name: "Discussion", exact: true });
await discussion.click();
await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
const gpt = page.getByRole("option", { name: "GPT-5.4", exact: false });
await gpt.click();
const count = () => document.querySelector("[data-room-count]")?.textContent;
await vi.waitFor(() => expect(count()).toBe("2"));
await gpt.click();
await vi.waitFor(() => expect(count()).toBe("1"));
await expect.element(discussion).toHaveAttribute("aria-pressed", "true");
await userEvent.keyboard("{Escape}");
await page.getByRole("button", { name: "Claude Opus 4.6", exact: true }).click();
await expect.element(discussion).toHaveAttribute("aria-pressed", "true");
await userEvent.clear(page.getByPlaceholder("Search models..."));
await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
await userEvent.keyboard("{Enter}");
await vi.waitFor(() => expect(count()).toBe("2"));
```

- [ ] **2. Run and see the missing Discussion button.** Keep this helper for subsequent steps.

```sh
run_room_tests() {
  (cd apps/web && vp test run --maxWorkers=1 src/components/ChatView.handoffCompaction.browser.test.tsx src/components/chat/ProviderModelPicker.composition.browser.test.tsx)
}
run_room_tests
```

- [ ] **3. Scope intent.** Pass `pickerSessionKey={JSON.stringify([environmentId, composerSessionKey])}` at the ChatComposer call that sets multipleModelsEnabled. Declare `pickerSessionKey: string` on ComposerControlsBar props and set `key={props.pickerSessionKey}` on ComposerModelPicker. Keep mode in that mounted wrapper, outside the popup. Restored multi-person rosters enter discussion immediately. A one-person mode resets on target switch.

- [ ] **4. Centralize transitions.** Import useState in ComposerFooterControls. Insert the following after destructuring pickerProps. Retain the existing instance-aware slug resolver and creation of next in toggleModel. Replace its entire final length branch with `applyRoster(next)`. This keeps Shift selection working from solo.

```tsx
const [explicitDiscussion, setExplicitDiscussion] = useState(false);
const discussion =
  multipleModelsEnabled && (explicitDiscussion || (multipleModelSelections?.length ?? 0) > 1);
const roster = multipleModelSelections ?? [selectedModelSelection];
const applyRoster = (next: ReadonlyArray<ModelSelection>) => {
  const first = next[0];
  if (!first || pickerProps.disabled) return;
  setExplicitDiscussion(true);
  if (next.length > 1) {
    onMultipleModelSelectionsChange(next);
    return;
  }
  onMultipleModelSelectionsChange(null);
  onProviderModelSelect(first.instanceId, first.model, { focusComposer: false });
};
const leaveDiscussion = () => {
  const first = roster[0];
  if (!first || pickerProps.disabled) return;
  setExplicitDiscussion(false);
  onMultipleModelSelectionsChange(null);
  onProviderModelSelect(first.instanceId, first.model, { focusComposer: false });
};
```

- [ ] **5. Render the mode controls.** Add `roomControls?: ReactNode` to ProviderModelPicker props with a type import. Render `{props.roomControls}` as the first shrink-0 child of the docked flex column inside DockedPickerContext, before the fixed-height body. The composer always passes effortColumn. Leave undocked callers unchanged. In ComposerModelPicker, import T from gt-react and pass this prop alongside pickerProps. Keep count outside the button's accessible name.

```tsx
roomControls={multipleModelsEnabled ? (
  <fieldset disabled={pickerProps.disabled} data-room-controls
    className="min-w-0 border-b border-border p-2 text-xs">
    <div className="flex items-center gap-2">
      <button type="button" aria-pressed={!discussion} onClick={leaveDiscussion}
        className="rounded px-2 py-1 aria-pressed:bg-muted"><T>Single</T></button>
      <button type="button" aria-pressed={discussion}
        onClick={() => setExplicitDiscussion(true)}
        className="rounded px-2 py-1 aria-pressed:bg-muted"><T>Discussion</T></button>
      {discussion && <output data-room-count>{roster.length}</output>}
    </div>
  </fieldset>
) : undefined}
```

- [ ] **6. Route ordinary selection.** In the enabled spread replace the selectedModels conditional with `...(discussion ? { selectedModels: roster } : {})`. Keep onToggleModel for Shift in solo. In ModelPickerContent change the branch inside handleModelSelect to the following, after disabled and resolution checks. Declare `additiveSelection?: boolean` on ProviderModelPicker and ModelPickerContent. Forward `additiveSelection={discussion}` from ComposerModelPicker and `additiveSelection={props.additiveSelection === true}` to ModelPickerContent.

```tsx
if ((additive || props.additiveSelection) && onToggleModel) {
  onToggleModel(instanceId, resolvedModel);
} else {
  onInstanceModelChange(instanceId, resolvedModel);
}
```

- [ ] **7. Verify and commit.** Run `run_room_tests`. Expect the new click and Enter sequence and existing solo switch to pass. Check the last remaining row ignores removal, disabled choices stay inert and Shift still starts a room.

```sh
components=apps/web/src/components
git add -- "$components/ChatView.handoffCompaction.browser.test.tsx" "$components"/chat/{ChatComposer,ComposerControlsBar,ComposerFooterControls,ProviderModelPicker,ModelPickerContent}.tsx
git diff --cached --check && git commit -m "fix(web): keep discussion selection additive with one participant"
```

## Task 2 — Move order and settings into the same popup

- [ ] **1. Test the survivor and the closed composer.** Add a second case in the same browser file using the first discussion setup through the first count of two. Factor the shared clicks into an async helper while keeping disposal in each test. Append these assertions.

```tsx
expect(document.querySelector("[data-room-control]")).toBeNull();
await expect
  .element(page.getByRole("button", { name: "Participants", exact: true }))
  .toHaveAttribute("aria-pressed", "true");
expect(document.querySelector("[data-room-panel] [data-round-table-order]")).toBeTruthy();
await page.getByRole("button", { name: /Remove Claude.*from the round table/ }).click();
await vi.waitFor(() => expect(count()).toBe("1"));
await userEvent.keyboard("{Escape}");
await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
const editor = page.getByTestId("composer-editor");
await userEvent.click(editor);
await userEvent.type(editor, "survivor");
await userEvent.keyboard("{Enter}");
const sends = () => dispatchedCommands().filter((c) => c.type === "message.dispatch");
await vi.waitFor(() => expect(sends()).toHaveLength(1));
expect(sends()[0]?.modelSelection?.instanceId).toBe(CODEX_PROVIDER.instanceId);
```

- [ ] **2. Run** `run_room_tests`. Expect a failure on the old left trigger or missing Participants view.

- [ ] **3. Extract RoomSettings.** In RoomControl.tsx replace RoomControl with a parameterless exported function named `RoomSettings` using the existing useGT and ten store selectors from lines 48–58 and returning the settings div at lines 186–257 verbatim. Delete the duplicate provider list, trigger and popover imports. Preserve RoomDebateBanner. In ChatComposer remove the two conditional blocks containing RoomControl and RoundTableOrderStrip and their imports. Retain RoomCompareButton and RoomDebateBanner.

- [ ] **4. Make the order editor vertical.** In RoundTableOrderStrip change onChange to accept only ReadonlyArray<ModelSelection>. Replace remove with the code below. Retain move's bounds checks and immutable splice, numbered labels, color and accessible names. Use `flex min-w-0 flex-col gap-1 text-xs` for the list, `flex min-w-0 items-center gap-1` for rows and `min-w-0 flex-1 truncate` for labels. Replace Left and Right icons with ChevronUpIcon and ChevronDownIcon, remove RTL rotation and remove the duplicate heading.

```tsx
const remove = (index: number) => {
  if (selections.length <= 1) return;
  onChange(selections.filter((_, candidate) => candidate !== index));
};
```

- [ ] **5a. Build RoomPanel.** Import useState, T, RoomSettings, RoundTableOrderStrip and ComponentProps. Use ordinary pressed buttons, with native Tab navigation. Reset to Participants on popup mount. Keep the pane mounted when the filter or roster changes.

```tsx
export function RoomPanel(props: ComponentProps<typeof RoundTableOrderStrip>) {
  const [settings, setSettings] = useState(false);
  return (
    <div data-room-panel className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 gap-1 p-1 text-xs">
        <button
          type="button"
          className="rounded p-1 aria-pressed:bg-background"
          aria-pressed={!settings}
          onClick={() => setSettings(false)}
        >
          <T>Participants</T>
        </button>
        <button
          type="button"
          className="rounded p-1 aria-pressed:bg-background"
          aria-pressed={settings}
          onClick={() => setSettings(true)}
        >
          <T>Settings</T>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
        {settings ? <RoomSettings /> : <RoundTableOrderStrip {...props} />}
      </div>
    </div>
  );
}
```

- [ ] **5b. Swap the column.** Destructure effortColumn, triggerSuffix and triggerDetail from ComposerModelPicker props before spreading pickerProps. Pass the following to ProviderModelPicker. Keep its permissions footer. Hide stale effort in the tooltip and accessible label too. Add `multipleTriggerLabel?: string` to ProviderModelPicker and use `props.triggerLabel ?? props.multipleTriggerLabel ?? multipleLabel ?? triggerTitle` for triggerText only. Pass multipleTriggerLabel only for discussion with two or more seats, localized as “דיון · 3” for three. Leave triggerLabel unset to preserve icons, allModelNames and the one-seat accessible name. Do not change the trigger's height.

```tsx
effortColumn={discussion ? (
  <RoomPanel selections={roster} providerInstanceEntries={instanceEntries}
    onChange={applyRoster} />
) : effortColumn}
{...(discussion ? {} : { triggerSuffix, triggerDetail: triggerDetail ?? null })}
```

- [ ] **5c. Protect keyboard access.** In ProviderModelPicker focusEffort, handle the room before querying effort levels. Leave the permissions shortcut intact. Suppress the column ArrowLeft override inside settings inputs and switches so they retain native controls. Keep the existing data-model-picker-effort container for wheel and touch handling. When a row disappears move focus to the adjacent row or Participants. Show localized role labels only when enabled with two or more seats, deriving them from `roomRoleForSeat(index, selections.length)` in `chat/roomProtocol.ts` after every move.

```tsx
const activeView = column?.querySelector<HTMLButtonElement>(
  "[data-room-panel] button[aria-pressed='true']",
);
if (activeView) {
  activeView.focus({ preventScroll: true });
  return true;
}
```

- [ ] **5d. Explain scope.** Show “חל על כל החדרים” above the Settings switches. In Participants show “השינוי ייכנס לתוקף בהודעה הבאה” only when the current thread has an active debate. Reuse RoomDebateBanner's scoped debate lookup in ChatComposer, pass the boolean through ComposerControlsBar and ComposerModelPicker to RoomPanel, and keep it out of the order editor props. Localize both strings. Test a running room and a second idle room, then stop the debate and verify the notice disappears. Check two seats show icons and the count with both names accessible, and one seat retains its exact model name.

- [ ] **5e. Bound the popup.** Use the existing desktop body height for both modes, keeping the mode row and footer fixed while the body shrinks. Below sm use the existing stacked layout, with min-h-0 and independently scrollable list and panel. Test at 360×640 and 640×360 with keyboard visible. For short viewports below sm with less than 280px of body space use one pane at a time with a Models / Room switch, preserving search and restoring focus. Keep the first pane on Models by default. Verify mode changes never expand the composer or obscure Send after closing.

- [ ] **6. Localize and verify.** Run `(cd apps/web && vp run i18n:generate)` and inspect the diff for generated keys. Match the corresponding English keys in he.json to יחיד, דיון משותף, משתתפים and הגדרות. Include role labels, count and the same-chat hint. Reuse existing keys where present. Exclude unrelated catalog churn. Run `run_room_tests` and expect all cases green.

- [ ] **7. Commit only reviewed hunks.**

```sh
git add -- "$components/chat/RoomPanel.tsx"
git add -p -- "$components/ChatView.handoffCompaction.browser.test.tsx" "$components"/chat/{ChatComposer,ComposerControlsBar,ComposerFooterControls,RoomControl,RoundTableOrderStrip,ProviderModelPicker}.tsx apps/web/src/i18n/translations/{en,he}.json
git diff --cached --check && git commit -m "feat(web): move discussion order and settings into the model picker"
```

## Task 3 — Verify the order actually sent

- [ ] **1. Add a dispatch regression.** Use the two-person setup from Task 2. Leave debate disabled in the fixture. Start with Claude first. Initially omit the move click below to prove the expectation catches the reverse order.

```tsx
await expect
  .element(page.getByRole("button", { name: "Participants", exact: true }))
  .toHaveAttribute("aria-pressed", "true");
await page.getByRole("button", { name: /Move GPT-5.4.*earlier/ }).click();
await userEvent.keyboard("{Escape}");
await vi.waitFor(() => expect(document.querySelector("[data-round-table-order]")).toBeNull());
const editor = page.getByTestId("composer-editor");
await userEvent.click(editor);
await userEvent.type(editor, "order check");
await userEvent.keyboard("{Enter}");
const sent = () => dispatchedCommands().filter((c) => c.type === "message.dispatch");
await vi.waitFor(() => expect(sent()).toHaveLength(2), { timeout: 5000 });
expect(sent().map((c) => c.threadId)).toEqual([thread.id, thread.id]);
expect(sent().map((c) => c.modelSelection?.instanceId)).toEqual([
  CODEX_PROVIDER.instanceId,
  CLAUDE_PROVIDER.instanceId,
]);
```

- [ ] **2. Run** `run_room_tests` **without the move**, expect Claude first. Restore the move click and rerun. Expect Codex first and Claude second in the same thread. Check the second command's queue mode against the dispatch contract. Keep the expected order fixed if a callback loses the move.

- [ ] **3. Check compactness and input behavior.** In English and Hebrew, at 360 px and desktop width, verify a closed room with four people uses the same footer height as solo and has exactly one model trigger. Switch between Participants and Settings on a short viewport. Check that the search result remains selected, the footer stays reachable and the solo effort value returns only in Single. Scroll to the last seat by touch and wheel, move up and down in RTL, and confirm focus stays inside the popup until Escape. Verify search across providers, two instances with the same slug, alias matching, disabled models and a Shift shortcut. Single keeps the first speaker. A new target starts solo, and a supplied existing roster displays in its stored order.

- [ ] **4. Check settings.** Toggle roles, comparison, debate, round limit and summary, close and reopen the picker, and confirm the existing values survive. Confirm Stop remains visible during an active debate. Editing the next roster must leave the running debate snapshot intact. Reset fixture settings after each case.

- [ ] **5. Commit the regression.**

```sh
git add -p -- "$components/ChatView.handoffCompaction.browser.test.tsx"
git diff --cached --check && git commit -m "test(web): verify reordered speakers dispatch on one thread"
```

## Task 4 — Keep interactive draft cards synchronized

- [ ] **1. Add a failing regression** in the composer browser suite using the existing fake providers and a new draft with multi-model support. Select GPT-5.5, Claude Opus 4.6 and GPT-5.4 in that order through the right picker. Assert the same provider card shows both positions.

```tsx
const positions = () =>
  Array.from(
    document.querySelectorAll("[data-agent-roster-card] [data-seat-positions]"),
    (node) => node.textContent,
  );
await vi.waitFor(() => expect(positions()).toEqual(expect.arrayContaining(["1, 3", "2"])));
```

- [ ] **2. Run** `run_room_tests`. Expect no position badges before the change.

- [ ] **3. Update chat/DraftAgentRoster.tsx.** Keep the existing controls and callbacks from ChatView and DraftHeroHeadline. Compute every seat number inside the provider map directly from seated. Display these positions on the card and include them in its localized accessible name. Explain visibly that clicking a selected provider removes all its models. Disable removal when it would empty the room. Preserve the existing single-model fallback when multi-selection is unavailable.

```tsx
const positions = seated.flatMap((selection, index) =>
  selection.instanceId === entry.instanceId ? [index + 1] : [],
);
const wouldEmpty = positions.length > 0 && positions.length === seated.length;
```

```tsx
{
  positions.length > 0 && <bdi data-seat-positions>{positions.join(", ")}</bdi>;
}
```

- [ ] **4. Verify both directions.** Reorder in the picker and check the numbers immediately. Remove the two-model provider by card and verify Claude survives as seat 1. Re-add a provider by card and verify it appears last in the picker. Check that a sole provider with two seats cannot clear the room. Restore solo behavior when multi-selection is unavailable. Run `run_room_tests` and expect all cases green.

- [ ] **5. Review and commit.**

```sh
git add -p -- "$components/ChatView.handoffCompaction.browser.test.tsx" "$components/chat/DraftAgentRoster.tsx" apps/web/src/i18n/translations/{en,he}.json
git diff --cached --check && git commit -m "feat(web): show ordered seats on interactive draft cards"
```

## Follow-up scope

Keep the first release independently usable. Separate planning is needed for per-environment and per-thread persistence, migration from global settings, live speaker status from actual queue events, moving comparison into the header, and individual effort editing. Until then, retain the existing stop and comparison actions and check composer height with those actions in the same state. Do not infer speaker completion from timers. Future parallel execution requires an explicit destination choice and Git eligibility checks before creating any worktrees.

One implementer owns edits. Reviewers check the same commit for selection and dispatch integrity, then keyboard, touch and Hebrew layout. Block release on lost seats, duplicate sends, wrong destination or inaccessible controls.

### Note for a future release — room role templates

Let users choose Discussion, Development, Research or Custom in room settings and see each participant’s role before sending. Discussion keeps the existing proposer, critic and judge roles. Custom lets users assign their own instructions to each participant.

In Development, designate one implementer (for example, GPT) and reviewers (Claude and Gemini). Only the implementer edits files and commits. After each commit, pause for both reviewers to inspect the same revision. The implementer addresses findings before starting the next step. Make clear whether the app enforces read-only access and review pauses or simply asks agents to follow these rules.
