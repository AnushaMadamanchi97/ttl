import { useState } from "react";
import { Simulation } from "../engine/simulation";
import type { Device } from "../engine/topology";
import { createDemoNetwork } from "./demoNetwork";
import { createDemoLayout } from "./layout";
import type { Point } from "./geometry";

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
  const [positions] = useState<Map<string, Point>>(() =>
    createDemoLayout(demo.network.getDevices()),
  );

  const devices = demo.network.getDevices();
  const links: DeviceLink[] = demo.network.getLinks().map((link) => ({
    a: demo.network.getOwner(link.a),
    b: demo.network.getOwner(link.b),
  }));

  return { network: demo.network, simulation: demo.simulation, devices, links, positions };
}
