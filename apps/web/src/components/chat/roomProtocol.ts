import type { ProviderDriverKind } from "@t3tools/contracts";

/**
 * A room is one thread several models answer in, one after another. Each speaker after the first
 * is handed its turn by a short message from the user's side. Its opening is fixed, not
 * translated, so a hand-off is recognizable in any language and after a reload.
 */
const ROOM_TURN_PATTERN = /^\[Room · (.+?) · round (\d+)\]/;
/** Hand-offs written before rounds existed. */
const LEGACY_ROUND_TABLE_PATTERN = /^Round table: (.+?), your turn\./;

/** A speaker ends a debate turn with this when nothing is left to argue. */
export const ROOM_CONSENSUS_MARK = "[consensus]";

export interface RoomTurn {
  readonly speaker: string;
  readonly round: number;
}

/** The hand-off a message is, or null for a message the user wrote. */
export function parseRoomTurn(text: string): RoomTurn | null {
  const match = ROOM_TURN_PATTERN.exec(text);
  if (match?.[1] !== undefined && match[2] !== undefined) {
    return { speaker: match[1], round: Number(match[2]) };
  }
  const legacy = LEGACY_ROUND_TABLE_PATTERN.exec(text);
  return legacy?.[1] !== undefined ? { speaker: legacy[1], round: 1 } : null;
}

/**
 * The message that hands the room to its next speaker. It is queued in the same thread with that
 * speaker's model, so the speaker sees the question and every answer before its own.
 */
export function roomTurnText(speaker: string, round: number): string {
  const opening = `[Room · ${speaker} · round ${round}]`;
  if (round <= 1) {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- a prompt for the model, not interface copy; one language keeps hand-offs the same everywhere
    return `${opening} Your turn. Answer my last message yourself. The replies after it came from other models in this room: build on them, disagree, or add what they missed, without repeating them.`;
  }
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a prompt for the model, not interface copy; one language keeps hand-offs the same everywhere
  return `${opening} Your turn in the debate. Respond to what the other models said since your last reply: challenge what is weak, concede what convinced you, and move the answer forward. Keep it short. If everyone already agrees and nothing is left to add, say so in one line and end that line with ${ROOM_CONSENSUS_MARK}.`;
}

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
