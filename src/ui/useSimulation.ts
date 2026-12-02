import { useCallback, useEffect, useState } from "react";
import { Simulation } from "../engine/simulation";
import type { Device } from "../engine/topology";
import { createDemoNetwork } from "./demoNetwork";
import { createDemoLayout } from "./layout";
import type { Point } from "./geometry";
import { usePacketAnimation } from "./usePacketAnimation";
import { TICK_INTERVAL_MS, type Speed } from "./speed";

export interface DeviceLink {
  a: Device;
  b: Device;
}

// Builds the Network + Simulation exactly once per mount via a lazy
// useState initializer: re-running createDemoNetwork/new Simulation() on
// every render would silently reset all simulated state (MAC tables, ARP
// caches, in-flight frames) each time this component re-renders.
export function useSimulation() {
  const [demo] = useState(() => {
    const network = createDemoNetwork();
    return { network, simulation: new Simulation(network) };
  });
  const [positions, setPositions] = useState<Map<string, Point>>(() =>
    createDemoLayout(demo.network.getDevices()),
  );

  const devices = demo.network.getDevices();
  const links: DeviceLink[] = demo.network.getLinks().map((link) => ({
    a: demo.network.getOwner(link.a),
    b: demo.network.getOwner(link.b),
  }));

  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>("normal");

  // Drives the model clock: ticks the engine on a timer while playing.
  // `demo.simulation` never actually changes identity, so this only
  // re-runs (tearing down the old interval, starting a new one) when
  // Play/Pause or Speed actually change.
  useEffect(() => {
    if (!isPlaying) return;
    const id = setInterval(() => demo.simulation.tick(), TICK_INTERVAL_MS[speed]);
    return () => clearInterval(id);
  }, [isPlaying, speed, demo.simulation]);

  const play = useCallback(() => setIsPlaying(true), []);
  const pause = useCallback(() => setIsPlaying(false), []);
  const step = useCallback(() => demo.simulation.tick(), [demo.simulation]);

  const pingPcCFromPcA = useCallback(() => {
    const pcA = devices.find((device) => device.name === "PC-A");
    const pcC = devices.find((device) => device.name === "PC-C");
    const dstIp = pcC?.interfaces[0]?.ip;
    if (!pcA || !dstIp) return;
    demo.simulation.ping(pcA.interfaces[0], dstIp);
  }, [devices, demo.simulation]);

  // Replaces the whole Map (never mutates in place) so React's Object.is
  // identity check sees a new reference and re-renders; positions.set(...)
  // followed by setPositions(positions) would be a no-op to React.
  const movePosition = useCallback((deviceId: string, point: Point) => {
    setPositions((prev) => {
      const next = new Map(prev);
      next.set(deviceId, point);
      return next;
    });
  }, []);

  const { packets } = usePacketAnimation(demo.simulation, demo.network, positions, TICK_INTERVAL_MS[speed]);

  return {
    network: demo.network,
    simulation: demo.simulation,
    devices,
    links,
    positions,
    packets,
    isPlaying,
    speed,
    play,
    pause,
    step,
    setSpeed,
    pingPcCFromPcA,
    movePosition,
  };
}
