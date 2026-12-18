import { ProviderInstanceId, type EnvironmentId, type ThreadId } from "@t3tools/contracts";

export const SHARED_ROOM_COLORS = [
  "#38BDF8",
  "#F472B6",
  "#34D399",
  "#FBBF24",
  "#A78BFA",
  "#FB923C",
  "#22D3EE",
  "#A3E635",
] as const;

export interface RoomAgentOwner {
  readonly environmentId: EnvironmentId;
  /** The real ProviderInstanceId on the owner's T3 Code server. */
  readonly rawInstanceId: ProviderInstanceId;
  readonly username: string;
  /** First letter / grapheme of username shown beside the icon and name. */
  readonly initial: string;
  /** Distinct hex color identifying this member's agents. */
  readonly color: string;
  readonly isSelf: boolean;
}

const graphemeSegmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/** Extracts the first visible letter or grapheme of a member's username. */
export function memberInitial(username: string): string {
  const trimmed = username.trim();
  if (trimmed.length === 0) return "?";
  if (graphemeSegmenter) {
    const first = graphemeSegmenter.segment(trimmed)[Symbol.iterator]().next().value;
    if (first?.segment) return first.segment.toUpperCase();
  }
  const [firstChar] = Array.from(trimmed);
  return firstChar ? firstChar.toUpperCase() : "?";
}

export function defaultMemberColor(seed: number | string): string {
  if (typeof seed === "number") {
    return SHARED_ROOM_COLORS[Math.abs(seed) % SHARED_ROOM_COLORS.length]!;
  }
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return SHARED_ROOM_COLORS[hash % SHARED_ROOM_COLORS.length]!;
}

/** Deterministic 8-char alphanumeric slot hash for an EnvironmentId. */
export function environmentSlotHash(environmentId: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < environmentId.length; i += 1) {
    const code = environmentId.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0;
  }
  const combined = (h1.toString(36) + h2.toString(36)).replace(/[^a-z0-9]/g, "");
  return combined.padEnd(8, "0").slice(0, 8);
}

const ROOM_INSTANCE_PREFIX = "rm_";

/**
 * Encodes a member environment's ProviderInstanceId into a schema-valid ProviderInstanceId
 * (`<= 64` chars, `/^[a-zA-Z][a-zA-Z0-9_-]*$/`). Host environment entries keep their native ID.
 */
export function encodeRoomProviderInstanceId(
  hostEnvironmentId: EnvironmentId,
  memberEnvironmentId: EnvironmentId,
  rawInstanceId: ProviderInstanceId,
): ProviderInstanceId {
  if (memberEnvironmentId === hostEnvironmentId) return rawInstanceId;
  const slot = environmentSlotHash(memberEnvironmentId);
  // 3 ("rm_") + 8 (slot) + 1 ("_") = 12 chars, leaving up to 52 chars for rawInstanceId (<= 64).
  const safeRaw = rawInstanceId.slice(0, 52);
  return ProviderInstanceId.make(`${ROOM_INSTANCE_PREFIX}${slot}_${safeRaw}`);
}

export function isEncodedRoomProviderInstanceId(instanceId: string): boolean {
  return /^rm_[a-z0-9]{8}_[a-zA-Z0-9_-]+$/.test(instanceId);
}

/**
 * Decodes a potentially virtual room ProviderInstanceId back to its owning `environmentId`
 * and native `rawInstanceId` for server RPC dispatch.
 */
export function decodeRoomProviderInstanceId(
  instanceId: ProviderInstanceId,
  memberEnvironmentIds: ReadonlyArray<EnvironmentId>,
  hostEnvironmentId: EnvironmentId,
): {
  readonly environmentId: EnvironmentId;
  readonly rawInstanceId: ProviderInstanceId;
} {
  const match = /^rm_([a-z0-9]{8})_([a-zA-Z0-9_-]+)$/.exec(instanceId);
  if (match?.[1] && match[2]) {
    const slot = match[1];
    const ownerEnvId = memberEnvironmentIds.find(
      (candidate) => environmentSlotHash(candidate) === slot,
    );
    if (ownerEnvId) {
      return {
        environmentId: ownerEnvId,
        rawInstanceId: ProviderInstanceId.make(match[2]),
      };
    }
  }
  return {
    environmentId: hostEnvironmentId,
    rawInstanceId: instanceId,
  };
}

export interface SharedRoomInvitePayload {
  readonly kind: "room" | "friend";
  readonly version: 1;
  readonly roomId?: string | undefined;
  readonly title?: string | undefined;
  readonly hostEnvironmentId: string;
  readonly threadId?: string | undefined;
  readonly username: string;
  readonly color: string;
  readonly pairingUrl?: string | undefined;
}

function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64UrlUtf8(encoded: string): string | null {
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function encodeSharedRoomInvite(payload: SharedRoomInvitePayload): string {
  const prefix = payload.kind === "room" ? "T3ROOM1:" : "T3FRIEND1:";
  return `${prefix}${encodeBase64UrlUtf8(JSON.stringify(payload))}`;
}

export function parseSharedRoomInvite(raw: string): SharedRoomInvitePayload | null {
  const trimmed = raw.trim();
  const roomPrefix = "T3ROOM1:";
  const friendPrefix = "T3FRIEND1:";
  const encoded = trimmed.startsWith(roomPrefix)
    ? trimmed.slice(roomPrefix.length)
    : trimmed.startsWith(friendPrefix)
      ? trimmed.slice(friendPrefix.length)
      : null;
  if (encoded === null) return null;
  const json = decodeBase64UrlUtf8(encoded);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<SharedRoomInvitePayload>;
    if (
      parsed.version !== 1 ||
      (parsed.kind !== "room" && parsed.kind !== "friend") ||
      typeof parsed.hostEnvironmentId !== "string" ||
      !parsed.hostEnvironmentId.trim() ||
      typeof parsed.username !== "string" ||
      typeof parsed.color !== "string"
    ) {
      return null;
    }
    return {
      kind: parsed.kind,
      version: 1,
      roomId: typeof parsed.roomId === "string" ? parsed.roomId : undefined,
      title: typeof parsed.title === "string" ? parsed.title : undefined,
      hostEnvironmentId: parsed.hostEnvironmentId.trim(),
      threadId: typeof parsed.threadId === "string" ? parsed.threadId : undefined,
      username: parsed.username.trim() || "Friend",
      color: /^#[0-9a-fA-F]{6}$/.test(parsed.color)
        ? parsed.color
        : defaultMemberColor(parsed.hostEnvironmentId),
      pairingUrl:
        typeof parsed.pairingUrl === "string" && parsed.pairingUrl.trim().length > 0
          ? parsed.pairingUrl.trim()
          : undefined,
    };
  } catch {
    return null;
  }
}

export const SHARED_ROOM_CONTEXT_OPEN = "[SharedRoomContext]";
export const SHARED_ROOM_CONTEXT_CLOSE = "[/SharedRoomContext]";

export interface SharedRoomRosterStamp {
  readonly roomId: string;
  readonly title: string;
  readonly hostEnvironmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly members: ReadonlyArray<{
    readonly environmentId: string;
    readonly username: string;
    readonly color: string;
  }>;
}

const ROSTER_STAMP_PREFIX = "<!--t3room:";
const ROSTER_STAMP_SUFFIX = "-->";

export function formatSharedRoomContextBlock(input: {
  readonly transcriptLines: ReadonlyArray<string>;
  readonly roster?: SharedRoomRosterStamp | undefined;
}): string {
  const stamp = input.roster
    ? `${ROSTER_STAMP_PREFIX}${encodeBase64UrlUtf8(JSON.stringify(input.roster))}${ROSTER_STAMP_SUFFIX}\n`
    : "";
  const transcript =
    input.transcriptLines.length > 0
      ? `Shared room conversation so far (from other participants and agents in this room):\n${input.transcriptLines.join("\n")}\n`
      : "";
  if (!stamp && !transcript) return "";
  return `${SHARED_ROOM_CONTEXT_OPEN}\n${stamp}${transcript}${SHARED_ROOM_CONTEXT_CLOSE}\n`;
}

/** Extracts any embedded SharedRoomRosterStamp from a message's raw text. */
export function extractSharedRoomRosterStamp(text: string): SharedRoomRosterStamp | null {
  const start = text.indexOf(ROSTER_STAMP_PREFIX);
  if (start < 0) return null;
  const contentStart = start + ROSTER_STAMP_PREFIX.length;
  const end = text.indexOf(ROSTER_STAMP_SUFFIX, contentStart);
  if (end < 0) return null;
  const decoded = decodeBase64UrlUtf8(text.slice(contentStart, end));
  if (!decoded) return null;
  try {
    const parsed = JSON.parse(decoded) as Partial<SharedRoomRosterStamp>;
    if (
      typeof parsed.roomId !== "string" ||
      typeof parsed.hostEnvironmentId !== "string" ||
      typeof parsed.threadId !== "string" ||
      !Array.isArray(parsed.members)
    ) {
      return null;
    }
    return parsed as SharedRoomRosterStamp;
  } catch {
    return null;
  }
}

/** Removes the hidden `[SharedRoomContext]...[/SharedRoomContext]` prefix for UI display. */
export function stripSharedRoomContext(text: string): string {
  if (!text.startsWith(SHARED_ROOM_CONTEXT_OPEN)) return text;
  const closeIdx = text.indexOf(SHARED_ROOM_CONTEXT_CLOSE);
  if (closeIdx < 0) return text;
  const after = text.slice(closeIdx + SHARED_ROOM_CONTEXT_CLOSE.length);
  return after.startsWith("\n") ? after.slice(1) : after;
}
