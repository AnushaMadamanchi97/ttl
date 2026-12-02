import { describe, expect, it } from "vitest";
import type { Frame } from "../../src/engine/simulation";
import {
  onDelivered,
  onDropped,
  onSent,
  pointAt,
  pruneFinished,
  type PacketTrack,
} from "../../src/ui/packetTracks";

function frame(): Frame {
  return { srcMac: "aa:aa:aa:aa:aa:aa", dstMac: "ff:ff:ff:ff:ff:ff", payload: { kind: "text", text: "hi" } };
}

describe("onSent", () => {
  it("appends a flying track with the given start time and duration", () => {
    const f = frame();
    const tracks = onSent([], { id: 1, frame: f, fromIfaceId: "a", toIfaceId: "b", kind: "text" }, 100, 600);

    expect(tracks).toEqual([
      { id: 1, frame: f, fromIfaceId: "a", toIfaceId: "b", kind: "text", startedAt: 100, durationMs: 600, status: "flying" },
    ]);
  });
});

describe("onDelivered", () => {
  it("flips only the track matching (frame, destination interface)", () => {
    const f = frame();
    const other = frame();
    let tracks = onSent([], { id: 1, frame: f, fromIfaceId: "a", toIfaceId: "b", kind: "text" }, 0, 600);
    tracks = onSent(tracks, { id: 2, frame: other, fromIfaceId: "a", toIfaceId: "b", kind: "text" }, 0, 600);

    tracks = onDelivered(tracks, f, "b");

    expect(tracks.find((t) => t.id === 1)?.status).toBe("arrived");
    expect(tracks.find((t) => t.id === 2)?.status).toBe("flying");
  });

  it("keeps two tracks independent when one frame is flooded to two ports", () => {
    // A switch flooding reuses the *same* Frame object for every port it
    // sends out, so delivery at one port must not resolve the other.
    const flooded = frame();
    let tracks = onSent([], { id: 1, frame: flooded, fromIfaceId: "sw-out-1", toIfaceId: "b-in", kind: "text" }, 0, 600);
    tracks = onSent(tracks, { id: 2, frame: flooded, fromIfaceId: "sw-out-2", toIfaceId: "c-in", kind: "text" }, 0, 600);

    tracks = onDelivered(tracks, flooded, "b-in");

    expect(tracks.find((t) => t.id === 1)?.status).toBe("arrived");
    expect(tracks.find((t) => t.id === 2)?.status).toBe("flying");
  });
});

describe("onDropped", () => {
  it("freezes a matching flying track in place instead of appending a new one", () => {
    const f = frame();
    let tracks = onSent([], { id: 1, frame: f, fromIfaceId: "a", toIfaceId: "b", kind: "text" }, 0, 600);

    tracks = onDropped(tracks, { id: 2, frame: f, fromIfaceId: "a", kind: "text" }, 300);

    expect(tracks).toHaveLength(1);
    expect(tracks[0].id).toBe(1);
    expect(tracks[0].status).toBe("dropped");
    expect(tracks[0].frozenT).toBeCloseTo(0.5);
    expect(tracks[0].frozenAt).toBe(300);
  });

  it("appends a stationary dropped track when nothing was in flight", () => {
    const f = frame();
    const tracks = onDropped([], { id: 1, frame: f, fromIfaceId: "a", kind: "text" }, 50);

    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({ fromIfaceId: "a", toIfaceId: "a", status: "dropped", frozenT: 0, frozenAt: 50 });
  });
});

describe("pruneFinished", () => {
  function track(overrides: Partial<PacketTrack>): PacketTrack {
    return {
      id: 1,
      frame: frame(),
      fromIfaceId: "a",
      toIfaceId: "b",
      kind: "text",
      startedAt: 0,
      durationMs: 100,
      status: "flying",
      ...overrides,
    };
  }

  it("always keeps flying tracks", () => {
    const tracks = [track({ status: "flying" })];
    expect(pruneFinished(tracks, 10_000, 400)).toEqual(tracks);
  });

  it("removes an arrived track once its duration has elapsed", () => {
    const notYet = track({ id: 1, status: "arrived", startedAt: 0, durationMs: 100 });
    const done = track({ id: 2, status: "arrived", startedAt: 0, durationMs: 100 });

    expect(pruneFinished([notYet], 50, 400)).toEqual([notYet]);
    expect(pruneFinished([done], 150, 400)).toEqual([]);
  });

  it("removes a dropped track once its flash duration has elapsed", () => {
    const notYet = track({ id: 1, status: "dropped", frozenAt: 0 });
    const done = track({ id: 2, status: "dropped", frozenAt: 0 });

    expect(pruneFinished([notYet], 399, 400)).toEqual([notYet]);
    expect(pruneFinished([done], 400, 400)).toEqual([]);
  });
});

describe("pointAt", () => {
  const from = { x: 0, y: 0 };
  const to = { x: 10, y: 0 };

  it("interpolates a flying track by elapsed time over duration", () => {
    const flying: PacketTrack = {
      id: 1,
      frame: frame(),
      fromIfaceId: "a",
      toIfaceId: "b",
      kind: "text",
      startedAt: 0,
      durationMs: 100,
      status: "flying",
    };
    expect(pointAt(flying, from, to, 50)).toEqual({ x: 5, y: 0 });
  });

  it("ignores live `now` and renders the frozen position for a dropped track", () => {
    const dropped: PacketTrack = {
      id: 1,
      frame: frame(),
      fromIfaceId: "a",
      toIfaceId: "b",
      kind: "text",
      startedAt: 0,
      durationMs: 100,
      status: "dropped",
      frozenT: 0.3,
      frozenAt: 30,
    };
    expect(pointAt(dropped, from, to, 999)).toEqual({ x: 3, y: 0 });
  });
});
