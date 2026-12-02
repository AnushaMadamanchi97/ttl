import type { Frame } from "../engine/simulation";
import { lerp, type Point } from "./geometry";
import type { PacketKind } from "./packetColors";

export interface PacketTrack {
  id: number;
  frame: Frame;
  fromIfaceId: string;
  toIfaceId: string;
  kind: PacketKind;
  startedAt: number;
  durationMs: number;
  status: "flying" | "arrived" | "dropped";
  // Set once a track becomes "dropped": freezes where it's drawn (frozenT,
  // a progress fraction) and when its flash should expire (frozenAt, a
  // wall-clock time), independent of whatever `now` is at render time.
  frozenT?: number;
  frozenAt?: number;
}

export interface SentEvent {
  id: number;
  frame: Frame;
  fromIfaceId: string;
  toIfaceId: string;
  kind: PacketKind;
}

export interface DroppedEvent {
  id: number;
  frame: Frame;
  fromIfaceId: string;
  kind: PacketKind;
}

export function onSent(tracks: PacketTrack[], event: SentEvent, now: number, durationMs: number): PacketTrack[] {
  return [
    ...tracks,
    {
      id: event.id,
      frame: event.frame,
      fromIfaceId: event.fromIfaceId,
      toIfaceId: event.toIfaceId,
      kind: event.kind,
      startedAt: now,
      durationMs,
      status: "flying",
    },
  ];
}

// Matches by (frame, destination interface) rather than frame identity
// alone, because a single flood sends the *same* Frame object out several
// ports — each port's track must resolve independently.
export function onDelivered(tracks: PacketTrack[], frame: Frame, atIfaceId: string): PacketTrack[] {
  return tracks.map((t) =>
    t.status === "flying" && t.frame === frame && t.toIfaceId === atIfaceId ? { ...t, status: "arrived" } : t,
  );
}

export function onDropped(tracks: PacketTrack[], event: DroppedEvent, now: number): PacketTrack[] {
  const existing = tracks.find(
    (t) => t.status === "flying" && t.frame === event.frame && t.fromIfaceId === event.fromIfaceId,
  );
  if (existing) {
    const progress = Math.min(1, Math.max(0, (now - existing.startedAt) / existing.durationMs));
    return tracks.map((t) =>
      t === existing ? { ...t, status: "dropped" as const, frozenT: progress, frozenAt: now } : t,
    );
  }
  // Dropped with no prior "frame-sent" at all (send() found no neighbor) —
  // a stationary flash at the source, not a glide.
  return [
    ...tracks,
    {
      id: event.id,
      frame: event.frame,
      fromIfaceId: event.fromIfaceId,
      toIfaceId: event.fromIfaceId,
      kind: event.kind,
      startedAt: now,
      durationMs: 1,
      status: "dropped" as const,
      frozenT: 0,
      frozenAt: now,
    },
  ];
}

export function pruneFinished(tracks: PacketTrack[], now: number, dropFlashMs: number): PacketTrack[] {
  return tracks.filter((t) => {
    if (t.status === "dropped") return now - (t.frozenAt ?? now) < dropFlashMs;
    if (t.status === "arrived") return now - t.startedAt < t.durationMs;
    return true;
  });
}

export function pointAt(track: PacketTrack, from: Point, to: Point, now: number): Point {
  const t = track.status === "dropped" ? track.frozenT ?? 1 : (now - track.startedAt) / track.durationMs;
  return lerp(from, to, t);
}
