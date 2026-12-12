import type { ProviderDriverKind } from "@t3tools/contracts";

/**
 * A room is one thread several models answer in, one after another. Each speaker after the first
 * is handed its turn by a short message from the user's side. Its opening is fixed, not
 * translated, so a hand-off is recognizable in any language and after a reload.
 */
const ROOM_TURN_PATTERN =
  /^\[Room · (.+?) · (?:round (\d+)|(summary))(?: · (proposer|critic|judge))?\]/;
/** Hand-offs written before rounds existed. */
const LEGACY_ROUND_TABLE_PATTERN = /^Round table: (.+?), your turn\./;

/** A speaker ends a debate turn with this when nothing is left to argue. */
export const ROOM_CONSENSUS_MARK = "[consensus]";
/** A room summary opens with this line, so the chat can draw it as the summary card. */
export const ROOM_SUMMARY_MARK = "[Room summary]";

/** The part a speaker plays when the room gives out roles, by its seat. */
export type RoomRole = "proposer" | "critic" | "judge";

export interface RoomTurn {
  readonly speaker: string;
  readonly round: number;
  readonly role: RoomRole | null;
  /** The closing turn that sums the room up for the user. */
  readonly summary: boolean;
}

/** The role of a seat: the first proposes, the last of three or more rules, the rest attack. */
export function roomRoleForSeat(index: number, seats: number): RoomRole {
  if (index === 0) return "proposer";
  if (seats >= 3 && index === seats - 1) return "judge";
  return "critic";
}

/** The hand-off a message is, or null for a message the user wrote. */
export function parseRoomTurn(text: string): RoomTurn | null {
  const match = ROOM_TURN_PATTERN.exec(text);
  if (match?.[1] !== undefined) {
    return {
      speaker: match[1],
      round: match[2] === undefined ? 0 : Number(match[2]),
      role: (match[4] as RoomRole | undefined) ?? null,
      summary: match[3] !== undefined,
    };
  }
  const legacy = LEGACY_ROUND_TABLE_PATTERN.exec(text);
  return legacy?.[1] !== undefined
    ? { speaker: legacy[1], round: 1, role: null, summary: false }
    : null;
}

/** Removes the summary mark a summary reply opens with. */
export function stripRoomSummaryMark(text: string): string | null {
  const trimmed = text.trimStart();
  return trimmed.startsWith(ROOM_SUMMARY_MARK)
    ? trimmed.slice(ROOM_SUMMARY_MARK.length).trimStart()
    : null;
}

// oxlint-disable t3code/no-untranslated-copy -- prompts for the model, not interface copy; one language keeps hand-offs the same everywhere
const ROLE_BRIEF: Record<RoomRole, string> = {
  proposer:
    "Your role in this room is the Proposer: own the proposal. Fix what was rightly attacked, defend what still stands, and restate the improved proposal.",
  critic:
    "Your role in this room is the Critic: do not write a full answer of your own. Name the weakest points, the risks and what is missing in the proposal, concretely, and say what would fix each.",
  judge:
    "Your role in this room is the Judge: weigh the proposal against the criticism and rule. Say what stands, what must change, and give the final recommendation.",
};

/**
 * The message that hands the room to its next speaker. It is queued in the same thread with that
 * speaker's model, so the speaker sees the question and every answer before its own.
 */
export function roomTurnText(speaker: string, round: number, role: RoomRole | null = null): string {
  const opening = role
    ? `[Room · ${speaker} · round ${round} · ${role}]`
    : `[Room · ${speaker} · round ${round}]`;
  if (round <= 1) {
    return role
      ? `${opening} Your turn. ${ROLE_BRIEF[role]} The replies after my last message came from other models in this room.`
      : `${opening} Your turn. Answer my last message yourself. The replies after it came from other models in this room: build on them, disagree, or add what they missed, without repeating them.`;
  }
  const closing = `Keep it short. If everyone already agrees and nothing is left to add, say so in one line and end that line with ${ROOM_CONSENSUS_MARK}.`;
  return role
    ? `${opening} Your turn in the debate. ${ROLE_BRIEF[role]} ${closing}`
    : `${opening} Your turn in the debate. Respond to what the other models said since your last reply: challenge what is weak, concede what convinced you, and move the answer forward. ${closing}`;
}

/** The closing hand-off: one speaker sums the room up for the user who was away. */
export function roomSummaryText(speaker: string): string {
  return `[Room · ${speaker} · summary] The discussion is over. Sum it up for me in the language I wrote in. Start your reply with the line ${ROOM_SUMMARY_MARK} and then give exactly three short parts: what everyone agreed on, where they still disagree (or that nothing is left), and the one recommendation to act on. No preamble and nothing else.`;
}
// oxlint-enable t3code/no-untranslated-copy

const SPEAKER_COLOR_BY_DRIVER: Record<string, string> = {
  claudeAgent: "#E0805F",
  anthropic: "#E0805F",
  codex: "#35C9A5",
  openai: "#35C9A5",
  antigravity: "#6FA0F6",
  cursor: "#B9A4FF",
  opencode: "#F0B74A",
  kiro: "#9D7BFF",
  pi: "#F27FB2",
  muse: "#55CFC4",
  fx: "#A8DD4B",
  openrouter: "#8FA3BF",
  ollama: "#C9C5BA",
};

const FALLBACK_SPEAKER_COLORS = ["#E0805F", "#35C9A5", "#6FA0F6", "#F0B74A", "#B9A4FF", "#F27FB2"];

/**
 * The color a provider speaks in. Each lab keeps one hue everywhere, so a glance at the chat tells
 * who said what. A color the user gave the provider instance wins.
 */
export function speakerColor(
  driverKind: ProviderDriverKind | string,
  accentColor?: string | undefined,
): string {
  if (accentColor) return accentColor;
  const known = SPEAKER_COLOR_BY_DRIVER[driverKind];
  if (known) return known;
  let hash = 0;
  for (const character of driverKind) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return FALLBACK_SPEAKER_COLORS[hash % FALLBACK_SPEAKER_COLORS.length]!;
}
