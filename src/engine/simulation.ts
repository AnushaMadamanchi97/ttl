import { parseCidr, type Device, type Network, type NetworkInterface } from "./topology";
import { isSameSubnet, networkAddress } from "./subnet";

export const BROADCAST_MAC = "ff:ff:ff:ff:ff:ff";

export interface TextPayload {
  kind: "text";
  text: string;
}

export interface ArpRequestPayload {
  kind: "arp-request";
  senderMac: string;
  senderIp: string;
  targetIp: string;
}

export interface ArpReplyPayload {
  kind: "arp-reply";
  senderMac: string;
  senderIp: string;
}

export interface Ipv4Payload {
  kind: "ipv4";
  srcIp: string;
  dstIp: string;
  ttl: number;
  data: string;
}

export type FramePayload = TextPayload | ArpRequestPayload | ArpReplyPayload | Ipv4Payload;

export interface Frame {
  srcMac: string;
  dstMac: string;
  payload: FramePayload;
}

export interface RouteEntry {
  network: string;
  prefixLength: number;
  iface: NetworkInterface;
  // undefined = directly connected (the next hop IS the final destination);
  // set = a static/default route, ARP for this IP instead of dstIp.
  nextHopIp?: string;
}

interface PendingPacket {
  from: NetworkInterface;
  srcIp: string;
  dstIp: string;
  ttl: number;
  data: string;
}

interface PendingQueue {
  device: Device;
  ip: string;
  since: number;
  packets: PendingPacket[];
}

// A normal ARP round trip through a couple of switches costs up to ~4 ticks
// (2 each direction). 8 gives comfortable headroom above any legitimately
// resolving case while staying a small, finite, fail-fast bound.
const ARP_TIMEOUT_TICKS = 8;

interface InFlightFrame {
  frame: Frame;
  from: NetworkInterface;
}

interface SimulationEvents {
  "frame-sent": { frame: Frame; from: NetworkInterface; to: NetworkInterface };
  "frame-received": { frame: Frame; device: Device; at: NetworkInterface };
  "frame-ignored": { frame: Frame; device: Device; at: NetworkInterface };
  "frame-dropped": { frame: Frame; from: NetworkInterface };
  "arp-learned": { device: Device; ip: string; mac: string };
  "packet-expired": { device: Device; at: NetworkInterface; frame: Frame };
  "no-route": { device: Device; at: NetworkInterface; frame: Frame };
  "host-unreachable": { device: Device; ip: string; srcIp: string; dstIp: string; data: string };
}

type Listener<E extends keyof SimulationEvents> = (payload: SimulationEvents[E]) => void;
// Internal storage only: lets `on`/`emit` stay generic for callers without
// fighting a mapped type keyed by a generic parameter.
type AnyListener = (payload: unknown) => void;

export class Simulation {
  private inFlight: InFlightFrame[] = [];
  private macTables = new Map<string, Map<string, NetworkInterface>>();
  private inboxes = new Map<string, Frame[]>();
  private arpCaches = new Map<string, Map<string, string>>();
  private staticRoutes = new Map<string, RouteEntry[]>();
  private pendingQueues = new Map<string, PendingQueue>();
  private tickCount = 0;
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
    this.tickCount++;
    this.expireStalePendingQueues();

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

  getArpCache(device: Device): ReadonlyMap<string, string> | undefined {
    return this.arpCaches.get(device.id);
  }

  getRoutingTable(router: Device): RouteEntry[] {
    return [...this.getConnectedRoutes(router), ...(this.staticRoutes.get(router.id) ?? [])];
  }

  addRoute(router: Device, cidr: string, nextHopIp: string): void {
    const { ip, prefixLength } = parseCidr(cidr);
    const network = networkAddress(ip, prefixLength);

    const viaRoute = this.getConnectedRoutes(router).find(
      (route) => networkAddress(nextHopIp, route.prefixLength) === route.network,
    );
    if (!viaRoute) {
      throw new Error(`Router has no directly-connected interface that can reach next hop ${nextHopIp}`);
    }

    const routes = this.staticRoutes.get(router.id) ?? [];
    routes.push({ network, prefixLength, iface: viaRoute.iface, nextHopIp });
    this.staticRoutes.set(router.id, routes);
  }

  sendIp(from: NetworkInterface, dstIp: string, data: string, ttl = 64): void {
    if (from.ip === undefined || from.prefixLength === undefined) {
      throw new Error(`Interface ${from.id} has no IP configuration`);
    }

    const nextHopIp = isSameSubnet(from.ip, dstIp, from.prefixLength) ? dstIp : from.gateway;
    if (nextHopIp === undefined) {
      throw new Error(`Interface ${from.id} has no default gateway for off-subnet traffic`);
    }

    this.sendOrQueueIpv4(from, nextHopIp, { srcIp: from.ip, dstIp, ttl, data });
  }

  resolve(from: NetworkInterface, targetIp: string): void {
    const device = this.network.getOwner(from);
    if (this.arpCaches.get(device.id)?.has(targetIp)) {
      return;
    }
    if (from.ip === undefined) {
      throw new Error(`Interface ${from.id} has no IP address assigned`);
    }

    this.send(from, {
      srcMac: from.mac,
      dstMac: BROADCAST_MAC,
      payload: { kind: "arp-request", senderMac: from.mac, senderIp: from.ip, targetIp },
    });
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

    // Computers and routers alike: this slice has no IP routing behavior, so
    // a router just listens for its own MAC like any other host.
    if (frame.dstMac !== at.mac && frame.dstMac !== BROADCAST_MAC) {
      this.emit("frame-ignored", { frame, device, at });
      return;
    }

    const { payload } = frame;
    if (payload.kind === "text") {
      const inbox = this.inboxes.get(device.id) ?? [];
      inbox.push(frame);
      this.inboxes.set(device.id, inbox);
      this.emit("frame-received", { frame, device, at });
      return;
    }

    if (payload.kind === "arp-request") {
      // Every host on the segment sees a broadcast ARP request; only the one
      // whose IP matches replies. A non-match is normal, not a drop.
      if (payload.targetIp === at.ip) {
        this.send(at, {
          srcMac: at.mac,
          dstMac: payload.senderMac,
          payload: { kind: "arp-reply", senderMac: at.mac, senderIp: at.ip },
        });
      }
      return;
    }

    if (payload.kind === "arp-reply") {
      // Accepted unconditionally, even if this device never asked. This is
      // the real weakness ARP spoofing exploits — intentional here, and not
      // something to "fix" with a pending-request check.
      const cache = this.arpCaches.get(device.id) ?? new Map<string, string>();
      cache.set(payload.senderIp, payload.senderMac);
      this.arpCaches.set(device.id, cache);
      this.emit("arp-learned", { device, ip: payload.senderIp, mac: payload.senderMac });

      const key = this.queueKey(device.id, payload.senderIp);
      const queue = this.pendingQueues.get(key);
      if (queue) {
        this.pendingQueues.delete(key);
        queue.packets.forEach((packet) => this.sendIpv4Frame(packet, payload.senderMac));
      }
      return;
    }

    // payload.kind === "ipv4"
    const ownsDestination = device.interfaces.some((iface) => iface.ip === payload.dstIp);
    if (device.type === "router" && !ownsDestination) {
      this.forwardIpv4(device, at, frame, payload);
      return;
    }

    // Final destination: a computer, or a router receiving a packet
    // addressed to one of its own interface IPs — keep it, don't forward.
    const inbox = this.inboxes.get(device.id) ?? [];
    inbox.push(frame);
    this.inboxes.set(device.id, inbox);
    this.emit("frame-received", { frame, device, at });
  }

  private forwardIpv4(router: Device, at: NetworkInterface, frame: Frame, payload: Ipv4Payload): void {
    const ttl = payload.ttl - 1;
    if (ttl <= 0) {
      this.emit("packet-expired", { device: router, at, frame });
      return;
    }

    const route = this.findRoute(router, payload.dstIp);
    if (!route) {
      this.emit("no-route", { device: router, at, frame });
      return;
    }

    // A connected route's next hop IS the final destination (it's on that
    // interface's wire); a static/default route's next hop is whatever was
    // configured in addRoute.
    const nextHopIp = route.nextHopIp ?? payload.dstIp;
    this.sendOrQueueIpv4(route.iface, nextHopIp, {
      srcIp: payload.srcIp,
      dstIp: payload.dstIp,
      ttl,
      data: payload.data,
    });
  }

  private findRoute(router: Device, dstIp: string): RouteEntry | undefined {
    const matches = this.getRoutingTable(router).filter(
      (route) => networkAddress(dstIp, route.prefixLength) === route.network,
    );
    if (matches.length === 0) {
      return undefined;
    }
    // Longest-prefix match: the most specific route wins.
    return matches.reduce((best, route) => (route.prefixLength > best.prefixLength ? route : best));
  }

  private getConnectedRoutes(router: Device): RouteEntry[] {
    return router.interfaces
      .filter((iface) => iface.ip !== undefined && iface.prefixLength !== undefined)
      .map((iface) => ({
        network: networkAddress(iface.ip as string, iface.prefixLength as number),
        prefixLength: iface.prefixLength as number,
        iface,
      }));
  }

  private sendOrQueueIpv4(from: NetworkInterface, nextHopIp: string, packet: Omit<PendingPacket, "from">): void {
    const device = this.network.getOwner(from);
    const knownMac = this.arpCaches.get(device.id)?.get(nextHopIp);
    if (knownMac) {
      this.sendIpv4Frame({ from, ...packet }, knownMac);
      return;
    }

    const key = this.queueKey(device.id, nextHopIp);
    const queue = this.pendingQueues.get(key);
    if (queue) {
      queue.packets.push({ from, ...packet });
      return;
    }

    this.pendingQueues.set(key, {
      device,
      ip: nextHopIp,
      since: this.tickCount,
      packets: [{ from, ...packet }],
    });
    // Only the first packet queued for a given device+ip triggers an ARP
    // request; anything queued behind it rides along on the same resolution.
    this.resolve(from, nextHopIp);
  }

  private sendIpv4Frame(packet: PendingPacket, dstMac: string): void {
    this.send(packet.from, {
      srcMac: packet.from.mac,
      dstMac,
      payload: { kind: "ipv4", srcIp: packet.srcIp, dstIp: packet.dstIp, ttl: packet.ttl, data: packet.data },
    });
  }

  private expireStalePendingQueues(): void {
    for (const [key, queue] of this.pendingQueues) {
      if (this.tickCount - queue.since < ARP_TIMEOUT_TICKS) {
        continue;
      }
      this.pendingQueues.delete(key);
      for (const packet of queue.packets) {
        this.emit("host-unreachable", {
          device: queue.device,
          ip: queue.ip,
          srcIp: packet.srcIp,
          dstIp: packet.dstIp,
          data: packet.data,
        });
      }
    }
  }

  private queueKey(deviceId: string, ip: string): string {
    return `${deviceId}:${ip}`;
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
