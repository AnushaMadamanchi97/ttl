import type { Device, Network, NetworkInterface } from "./topology";

export const BROADCAST_MAC = "ff:ff:ff:ff:ff:ff";

export interface Frame {
  srcMac: string;
  dstMac: string;
  payload: string;
}

interface InFlightFrame {
  frame: Frame;
  from: NetworkInterface;
}

interface SimulationEvents {
  "frame-sent": { frame: Frame; from: NetworkInterface; to: NetworkInterface };
  "frame-received": { frame: Frame; device: Device; at: NetworkInterface };
  "frame-ignored": { frame: Frame; device: Device; at: NetworkInterface };
  "frame-dropped": { frame: Frame; from: NetworkInterface };
}

type Listener<E extends keyof SimulationEvents> = (payload: SimulationEvents[E]) => void;
// Internal storage only: lets `on`/`emit` stay generic for callers without
// fighting a mapped type keyed by a generic parameter.
type AnyListener = (payload: unknown) => void;

export class Simulation {
  private inFlight: InFlightFrame[] = [];
  private macTables = new Map<string, Map<string, NetworkInterface>>();
  private inboxes = new Map<string, Frame[]>();
  private listeners: Partial<Record<keyof SimulationEvents, AnyListener[]>> = {};

  constructor(private network: Network) {}

  send(from: NetworkInterface, frame: Frame): void {
    const neighbor = this.network.getNeighbor(from);
    if (!neighbor) {
      this.emit("frame-dropped", { frame, from });
      return;
    }

    // Store the departure interface, not the resolved neighbor: the link is
    // re-resolved in tick(), so a cable pulled mid-flight drops the frame
    // instead of letting it arrive anyway.
    this.inFlight.push({ frame, from });
    this.emit("frame-sent", { frame, from, to: neighbor.interface });
  }

  tick(): void {
    const toDeliver = this.inFlight;
    this.inFlight = [];

    for (const { frame, from } of toDeliver) {
      const neighbor = this.network.getNeighbor(from);
      if (!neighbor) {
        this.emit("frame-dropped", { frame, from });
        continue;
      }
      this.deliver(neighbor.device, neighbor.interface, frame);
    }
  }

  getInbox(device: Device): Frame[] {
    return this.inboxes.get(device.id) ?? [];
  }

  getMacTable(device: Device): ReadonlyMap<string, NetworkInterface> | undefined {
    return this.macTables.get(device.id);
  }

  on<E extends keyof SimulationEvents>(event: E, listener: Listener<E>): void {
    const list = (this.listeners[event] as AnyListener[] | undefined) ?? [];
    list.push(listener as unknown as AnyListener);
    this.listeners[event] = list;
  }

  private emit<E extends keyof SimulationEvents>(event: E, payload: SimulationEvents[E]): void {
    this.listeners[event]?.forEach((listener) => listener(payload));
  }

  private deliver(device: Device, at: NetworkInterface, frame: Frame): void {
    if (device.type === "switch") {
      this.deliverToSwitch(device, at, frame);
      return;
    }

    // Computers and routers alike: this slice has no IP/L3 behavior, so a
    // router just listens for its own MAC like any other host.
    if (frame.dstMac === at.mac || frame.dstMac === BROADCAST_MAC) {
      const inbox = this.inboxes.get(device.id) ?? [];
      inbox.push(frame);
      this.inboxes.set(device.id, inbox);
      this.emit("frame-received", { frame, device, at });
    } else {
      this.emit("frame-ignored", { frame, device, at });
    }
  }

  private deliverToSwitch(device: Device, at: NetworkInterface, frame: Frame): void {
    const table = this.macTables.get(device.id) ?? new Map<string, NetworkInterface>();
    table.set(frame.srcMac, at);
    this.macTables.set(device.id, table);

    const knownPort = frame.dstMac !== BROADCAST_MAC ? table.get(frame.dstMac) : undefined;

    if (knownPort) {
      // Learned port is the port it arrived on: already local, don't loop it back.
      if (knownPort.id !== at.id) {
        this.send(knownPort, frame);
      }
      return;
    }

    for (const iface of device.interfaces) {
      if (iface.id !== at.id) {
        this.send(iface, frame);
      }
    }
  }
}
