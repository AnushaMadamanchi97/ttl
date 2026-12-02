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

export interface IcmpEchoRequest {
  kind: "echo-request";
  id: number;
  sequence: number;
}

export interface IcmpEchoReply {
  kind: "echo-reply";
  id: number;
  sequence: number;
}

export interface IcmpTimeExceeded {
  kind: "time-exceeded";
  // The packet that got dropped, carried back so a ping can find the
  // id/sequence to correlate — mirrors real ICMP embedding the original
  // datagram inside its error payload.
  original: Ipv4Data;
}

export interface IcmpDestinationUnreachable {
  kind: "destination-unreachable";
  original: Ipv4Data;
}

export type IcmpMessage =
  IcmpEchoRequest | IcmpEchoReply | IcmpTimeExceeded | IcmpDestinationUnreachable;

export interface IcmpPayload {
  kind: "icmp";
  message: IcmpMessage;
}

// What an IPv4 packet carries: plain data, or an ICMP control message.
export type Ipv4Data = TextPayload | IcmpPayload;

export interface Ipv4Payload {
  kind: "ipv4";
  srcIp: string;
  dstIp: string;
  ttl: number;
  data: Ipv4Data;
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
  data: Ipv4Data;
}

interface PendingQueue {
  device: Device;
  ip: string;
  since: number;
  packets: PendingPacket[];
}

interface PendingPing {
  from: NetworkInterface;
  dstIp: string;
  // sequence -> tick it was sent; an entry is removed as soon as that
  // sequence resolves (reply, ICMP error, local failure, or timeout).
  sentAtTick: Map<number, number>;
}

// A normal ARP round trip through a couple of switches costs up to ~4 ticks
// (2 each direction). 8 gives comfortable headroom above any legitimately
// resolving case while staying a small, finite, fail-fast bound.
const ARP_TIMEOUT_TICKS = 8;

// Generous enough to cover a full ping round trip across a couple of
// routers, each direction potentially needing a fresh ARP resolution, while
// staying a small, finite, fail-fast bound — same rationale as above.
const PING_TIMEOUT_TICKS = 24;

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
  "host-unreachable": { device: Device; ip: string; srcIp: string; dstIp: string; data: Ipv4Data };
  "ping-reply": {
    from: NetworkInterface;
    dstIp: string;
    sequence: number;
    roundTripTicks: number;
    replyFromIp: string;
  };
  "ping-failed": {
    from: NetworkInterface;
    dstIp: string;
    sequence: number;
    reason: "time-exceeded" | "destination-unreachable" | "timeout";
    // No one answered for "timeout" — there's no IP to attribute it to.
    replyFromIp?: string;
  };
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
  private pendingPings = new Map<number, PendingPing>();
  private nextPingId = 1;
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
    this.expireStalePings();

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
      throw new Error(
        `Router has no directly-connected interface that can reach next hop ${nextHopIp}`,
      );
    }

    const routes = this.staticRoutes.get(router.id) ?? [];
    routes.push({ network, prefixLength, iface: viaRoute.iface, nextHopIp });
    this.staticRoutes.set(router.id, routes);
  }

  sendIp(from: NetworkInterface, dstIp: string, data: string, ttl = 64): void {
    this.sendIpv4Data(from, dstIp, { kind: "text", text: data }, ttl);
  }

  ping(fromInterface: NetworkInterface, dstIp: string, count = 1, ttl = 64): void {
    const id = this.nextPingId++;
    const sentAtTick = new Map<number, number>();
    for (let sequence = 1; sequence <= count; sequence++) {
      sentAtTick.set(sequence, this.tickCount);
      this.sendIcmpFromHost(fromInterface, dstIp, { kind: "echo-request", id, sequence }, ttl);
    }
    this.pendingPings.set(id, { from: fromInterface, dstIp, sentAtTick });
  }

  private sendIpv4Data(from: NetworkInterface, dstIp: string, data: Ipv4Data, ttl = 64): void {
    if (from.ip === undefined || from.prefixLength === undefined) {
      throw new Error(`Interface ${from.id} has no IP configuration`);
    }

    const nextHopIp = isSameSubnet(from.ip, dstIp, from.prefixLength) ? dstIp : from.gateway;
    if (nextHopIp === undefined) {
      throw new Error(`Interface ${from.id} has no default gateway for off-subnet traffic`);
    }

    this.sendOrQueueIpv4(from, nextHopIp, { srcIp: from.ip, dstIp, ttl, data });
  }

  private sendIcmpFromHost(
    from: NetworkInterface,
    dstIp: string,
    message: IcmpMessage,
    ttl = 64,
  ): void {
    this.sendIpv4Data(from, dstIp, { kind: "icmp", message }, ttl);
  }

  // Routers never have a default gateway (Network.setDefaultGateway only
  // allows computers), so replying to or erroring about a packet must go
  // through the router's own routing table instead — same lookup forwardIpv4 uses.
  private sendIcmpFromRouter(
    router: Device,
    srcIp: string,
    dstIp: string,
    message: IcmpMessage,
    ttl = 64,
  ): void {
    const route = this.findRoute(router, dstIp);
    if (!route) {
      return; // No path back to the sender — the error is itself undeliverable.
    }
    const nextHopIp = route.nextHopIp ?? dstIp;
    this.sendOrQueueIpv4(route.iface, nextHopIp, {
      srcIp,
      dstIp,
      ttl,
      data: { kind: "icmp", message },
    });
  }

  private isIcmpError(data: Ipv4Data): boolean {
    return (
      data.kind === "icmp" &&
      (data.message.kind === "time-exceeded" || data.message.kind === "destination-unreachable")
    );
  }

  private resolvePendingPing(id: number, sequence: number, replyFromIp: string): void {
    const pending = this.pendingPings.get(id);
    const sentTick = pending?.sentAtTick.get(sequence);
    if (!pending || sentTick === undefined) {
      return;
    }
    pending.sentAtTick.delete(sequence);
    this.emit("ping-reply", {
      from: pending.from,
      dstIp: pending.dstIp,
      sequence,
      roundTripTicks: this.tickCount - sentTick,
      replyFromIp,
    });
    if (pending.sentAtTick.size === 0) {
      this.pendingPings.delete(id);
    }
  }

  // Handles both a received ICMP error's embedded original packet, and a
  // locally-queued packet that never got ARP-resolved — either way, only
  // acts if that packet turns out to have been a ping we originated.
  private failPendingPingFor(
    original: Ipv4Data,
    reason: "time-exceeded" | "destination-unreachable",
    replyFromIp: string,
  ): void {
    if (original.kind !== "icmp" || original.message.kind !== "echo-request") {
      return;
    }
    const { id, sequence } = original.message;
    const pending = this.pendingPings.get(id);
    if (!pending || !pending.sentAtTick.has(sequence)) {
      return;
    }
    pending.sentAtTick.delete(sequence);
    this.emit("ping-failed", {
      from: pending.from,
      dstIp: pending.dstIp,
      sequence,
      reason,
      replyFromIp,
    });
    if (pending.sentAtTick.size === 0) {
      this.pendingPings.delete(id);
    }
  }

  private expireStalePings(): void {
    for (const [id, pending] of this.pendingPings) {
      for (const [sequence, sentTick] of pending.sentAtTick) {
        if (this.tickCount - sentTick < PING_TIMEOUT_TICKS) {
          continue;
        }
        pending.sentAtTick.delete(sequence);
        this.emit("ping-failed", {
          from: pending.from,
          dstIp: pending.dstIp,
          sequence,
          reason: "timeout",
        });
      }
      if (pending.sentAtTick.size === 0) {
        this.pendingPings.delete(id);
      }
    }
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

  off<E extends keyof SimulationEvents>(event: E, listener: Listener<E>): void {
    const list = this.listeners[event] as AnyListener[] | undefined;
    if (!list) return;
    const index = list.indexOf(listener as unknown as AnyListener);
    if (index === -1) return;
    list.splice(index, 1);
  }

  private emit<E extends keyof SimulationEvents>(event: E, payload: SimulationEvents[E]): void {
    const listeners = this.listeners[event];
    if (!listeners) return;
    // Snapshot before iterating: a listener that calls off() (even on
    // itself) during this loop must not cause another listener to be
    // skipped because the live array shifted underneath a plain forEach.
    [...listeners].forEach((listener) => listener(payload));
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

    if (payload.data.kind === "icmp") {
      this.handleIcmpAtDestination(device, at, payload, payload.data.message);
    }
  }

  private handleIcmpAtDestination(
    device: Device,
    at: NetworkInterface,
    payload: Ipv4Payload,
    message: IcmpMessage,
  ): void {
    switch (message.kind) {
      case "echo-request": {
        const reply: IcmpMessage = {
          kind: "echo-reply",
          id: message.id,
          sequence: message.sequence,
        };
        if (device.type === "router") {
          this.sendIcmpFromRouter(device, at.ip as string, payload.srcIp, reply);
        } else {
          this.sendIcmpFromHost(at, payload.srcIp, reply);
        }
        return;
      }
      case "echo-reply":
        this.resolvePendingPing(message.id, message.sequence, payload.srcIp);
        return;
      case "time-exceeded":
      case "destination-unreachable":
        this.failPendingPingFor(message.original, message.kind, payload.srcIp);
        return;
    }
  }

  private forwardIpv4(
    router: Device,
    at: NetworkInterface,
    frame: Frame,
    payload: Ipv4Payload,
  ): void {
    const ttl = payload.ttl - 1;
    if (ttl <= 0) {
      this.emit("packet-expired", { device: router, at, frame });
      if (!this.isIcmpError(payload.data)) {
        this.sendIcmpFromRouter(router, at.ip as string, payload.srcIp, {
          kind: "time-exceeded",
          original: payload.data,
        });
      }
      return;
    }

    const route = this.findRoute(router, payload.dstIp);
    if (!route) {
      this.emit("no-route", { device: router, at, frame });
      if (!this.isIcmpError(payload.data)) {
        this.sendIcmpFromRouter(router, at.ip as string, payload.srcIp, {
          kind: "destination-unreachable",
          original: payload.data,
        });
      }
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

  private sendOrQueueIpv4(
    from: NetworkInterface,
    nextHopIp: string,
    packet: Omit<PendingPacket, "from">,
  ): void {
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
      payload: {
        kind: "ipv4",
        srcIp: packet.srcIp,
        dstIp: packet.dstIp,
        ttl: packet.ttl,
        data: packet.data,
      },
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

        if (this.isIcmpError(packet.data)) {
          continue;
        }
        // Did this device originate the packet itself (its own send that
        // failed to ARP-resolve), as opposed to forwarding someone else's?
        // A real OS reports its own unreachable destinations instantly,
        // without ever putting a packet on the wire — sending a
        // self-addressed ICMP packet here would need the device to
        // ARP-resolve itself, which it can never observe (a switch never
        // floods a frame back out its ingress port), so it would retry
        // forever instead of failing. This applies equally to a router
        // pinging its own directly-connected subnet, not just to hosts.
        const isOwnPacket = queue.device.interfaces.some((iface) => iface.ip === packet.srcIp);
        if (isOwnPacket) {
          this.failPendingPingFor(packet.data, "destination-unreachable", packet.from.ip as string);
        } else {
          this.sendIcmpFromRouter(queue.device, packet.from.ip as string, packet.srcIp, {
            kind: "destination-unreachable",
            original: packet.data,
          });
        }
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
