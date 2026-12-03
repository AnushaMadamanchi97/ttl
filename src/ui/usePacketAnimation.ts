import { useEffect, useMemo, useRef, useState } from "react";
import type { Network, NetworkInterface } from "../engine/topology";
import type { Frame, Simulation } from "../engine/simulation";
import { linkEndpoints, type Point } from "./geometry";
import { DEVICE_SIZES } from "./deviceVisuals";
import { classifyFrame, type PacketKind } from "./packetColors";
import { onDelivered, onDropped, onSent, pointAt, pruneFinished, type PacketTrack } from "./packetTracks";

const DROPPED_FLASH_MS = 400;

export interface PacketView {
  id: number;
  point: Point;
  kind: PacketKind;
  dropped: boolean;
  frame: Frame;
}

export function usePacketAnimation(
  simulation: Simulation,
  network: Network,
  positions: Map<string, Point>,
  tickIntervalMs: number,
): { packets: PacketView[] } {
  const [tracks, setTracks] = useState<PacketTrack[]>([]);
  const [now, setNow] = useState(() => performance.now());
  const nextId = useRef(1);
  // Read via a ref inside the handlers below so changing Speed mid-flight
  // doesn't need to be a dependency of the subscribe effect below — it
  // only affects the duration given to the *next* track that's created.
  const tickIntervalMsRef = useRef(tickIntervalMs);
  tickIntervalMsRef.current = tickIntervalMs;
  const timeoutsRef = useRef(new Set<ReturnType<typeof setTimeout>>());

  // Subscribes once per `simulation` instance. Deliberately NOT keyed on
  // `network`/`positions`: handlers only store ids and the frame itself,
  // never resolved screen points, so turning a track into a point (below)
  // can use whatever `positions` currently is without this effect ever
  // needing to re-subscribe. React StrictMode mounts, cleans up, and
  // remounts every effect specifically to catch a missing cleanup —
  // without off() undoing on() here, dev mode would double-subscribe and
  // every frame would animate/flash twice.
  useEffect(() => {
    // Captured once per effect run, not read fresh in the cleanup below —
    // the ref's current Set could in principle be swapped out, and the
    // lint rule wants the exact Set this run's timeouts were added to.
    const timeouts = timeoutsRef.current;

    function handleSent(payload: { frame: Frame; from: NetworkInterface; to: NetworkInterface }) {
      const id = nextId.current++;
      setTracks((prev) =>
        onSent(
          prev,
          {
            id,
            frame: payload.frame,
            fromIfaceId: payload.from.id,
            toIfaceId: payload.to.id,
            kind: classifyFrame(payload.frame),
          },
          performance.now(),
          tickIntervalMsRef.current,
        ),
      );
    }
    function handleDelivered(payload: { frame: Frame; at: NetworkInterface }) {
      setTracks((prev) => onDelivered(prev, payload.frame, payload.at.id));
    }
    function handleDropped(payload: { frame: Frame; from: NetworkInterface }) {
      const id = nextId.current++;
      setTracks((prev) =>
        onDropped(
          prev,
          { id, frame: payload.frame, fromIfaceId: payload.from.id, kind: classifyFrame(payload.frame) },
          performance.now(),
        ),
      );
      // Guarantees a dropped-only track (nothing else animating, so the
      // rAF loop below never starts) still gets cleaned up.
      const timeoutId = setTimeout(() => {
        timeouts.delete(timeoutId);
        setTracks((prev) => pruneFinished(prev, performance.now(), DROPPED_FLASH_MS));
      }, DROPPED_FLASH_MS);
      timeouts.add(timeoutId);
    }

    simulation.on("frame-sent", handleSent);
    simulation.on("frame-received", handleDelivered);
    simulation.on("frame-ignored", handleDelivered);
    simulation.on("frame-dropped", handleDropped);
    return () => {
      simulation.off("frame-sent", handleSent);
      simulation.off("frame-received", handleDelivered);
      simulation.off("frame-ignored", handleDelivered);
      simulation.off("frame-dropped", handleDropped);
      timeouts.forEach(clearTimeout);
      timeouts.clear();
    };
  }, [simulation]);

  const isAnyMoving = tracks.some((t) => t.status === "flying" || t.status === "arrived");

  // Only runs while something is actually animating — an idle network
  // holds no requestAnimationFrame loop at all, and this is also what lets
  // Step glide smoothly even though no tick interval is running.
  useEffect(() => {
    if (!isAnyMoving) return;
    let frameId: number;
    const loop = () => {
      const current = performance.now();
      setNow(current);
      setTracks((prev) => pruneFinished(prev, current, DROPPED_FLASH_MS));
      frameId = requestAnimationFrame(loop);
    };
    frameId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frameId);
  }, [isAnyMoving]);

  // Network has no id -> NetworkInterface lookup of its own (only
  // getOwner(iface), which needs the actual object), so build one here.
  const ifaceById = useMemo(() => {
    const map = new Map<string, NetworkInterface>();
    for (const device of network.getDevices()) {
      for (const iface of device.interfaces) {
        map.set(iface.id, iface);
      }
    }
    return map;
  }, [network]);

  const packets: PacketView[] = [];
  for (const track of tracks) {
    const fromIface = ifaceById.get(track.fromIfaceId);
    const toIface = ifaceById.get(track.toIfaceId);
    if (!fromIface || !toIface) continue;
    const fromDevice = network.getOwner(fromIface);
    const toDevice = network.getOwner(toIface);
    const fromCenter = positions.get(fromDevice.id);
    const toCenter = positions.get(toDevice.id);
    if (!fromCenter || !toCenter) continue;
    const endpoints = linkEndpoints(fromCenter, DEVICE_SIZES[fromDevice.type], toCenter, DEVICE_SIZES[toDevice.type]);
    packets.push({
      id: track.id,
      point: pointAt(track, endpoints.from, endpoints.to, now),
      kind: track.kind,
      dropped: track.status === "dropped",
      frame: track.frame,
    });
  }

  return { packets };
}
