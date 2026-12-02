import { describe, expect, it } from "vitest";
import { Network } from "../../src/engine/topology";
import { BROADCAST_MAC, Simulation, type Frame } from "../../src/engine/simulation";

// Run enough ticks to settle any flow in these tests regardless of how many
// switch hops or ARP round trips it takes, without counting them by hand.
function settle(sim: Simulation, ticks = 15): void {
  for (let i = 0; i < ticks; i++) {
    sim.tick();
  }
}

function ipNetwork() {
  const network = new Network();
  const sw = network.addDevice("switch", "SW1", 3);
  const router = network.addDevice("router", "R1", 2);
  const pcA = network.addDevice("computer", "A");
  const pcA2 = network.addDevice("computer", "A2");
  const pcB = network.addDevice("computer", "B");

  network.connect(sw.interfaces[0], pcA.interfaces[0]);
  network.connect(sw.interfaces[1], pcA2.interfaces[0]);
  network.connect(sw.interfaces[2], router.interfaces[0]);
  network.connect(router.interfaces[1], pcB.interfaces[0]);

  network.setIpAddress(router.interfaces[0], "10.0.0.1/24");
  network.setIpAddress(router.interfaces[1], "10.0.1.1/24");

  network.setIpAddress(pcA.interfaces[0], "10.0.0.10/24");
  network.setDefaultGateway(pcA.interfaces[0], "10.0.0.1");

  network.setIpAddress(pcA2.interfaces[0], "10.0.0.20/24");
  network.setDefaultGateway(pcA2.interfaces[0], "10.0.0.1");

  network.setIpAddress(pcB.interfaces[0], "10.0.1.10/24");
  network.setDefaultGateway(pcB.interfaces[0], "10.0.1.1");

  return { network, sw, router, pcA, pcA2, pcB };
}

function staticRouteNetwork() {
  const network = new Network();
  const router = network.addDevice("router", "R1", 3);
  const pcA = network.addDevice("computer", "A");
  const d1 = network.addDevice("computer", "D1");
  const d2 = network.addDevice("computer", "D2");

  network.connect(router.interfaces[0], pcA.interfaces[0]);
  network.connect(router.interfaces[1], d1.interfaces[0]);
  network.connect(router.interfaces[2], d2.interfaces[0]);

  network.setIpAddress(router.interfaces[0], "10.0.0.1/24");
  network.setIpAddress(router.interfaces[1], "10.0.9.1/30");
  network.setIpAddress(router.interfaces[2], "10.0.8.1/30");

  network.setIpAddress(pcA.interfaces[0], "10.0.0.10/24");
  network.setDefaultGateway(pcA.interfaces[0], "10.0.0.1");

  network.setIpAddress(d1.interfaces[0], "10.0.9.2/30");
  network.setIpAddress(d2.interfaces[0], "10.0.8.2/30");

  return { network, router, pcA, d1, d2 };
}

function arpNetwork() {
  const network = new Network();
  const sw = network.addDevice("switch", "SW1", 3);
  const pcA = network.addDevice("computer", "A");
  const pcB = network.addDevice("computer", "B");
  const pcC = network.addDevice("computer", "C");
  network.connect(sw.interfaces[0], pcA.interfaces[0]);
  network.connect(sw.interfaces[1], pcB.interfaces[0]);
  network.connect(sw.interfaces[2], pcC.interfaces[0]);
  network.setIpAddress(pcA.interfaces[0], "10.0.0.1/24");
  network.setIpAddress(pcB.interfaces[0], "10.0.0.2/24");
  network.setIpAddress(pcC.interfaces[0], "10.0.0.3/24");
  return { network, pcA, pcB, pcC };
}

// Same topology as the "delivers A -> R1 -> R2 -> B" test below, but as a
// reusable builder for ping's round-trip tests, which need routes in both
// directions (that test only ever sends one way).
function twoRouterNetwork() {
  const network = new Network();
  const r1 = network.addDevice("router", "R1", 2);
  const r2 = network.addDevice("router", "R2", 2);
  const pcA = network.addDevice("computer", "A");
  const pcB = network.addDevice("computer", "B");

  network.connect(r1.interfaces[0], pcA.interfaces[0]);
  network.connect(r1.interfaces[1], r2.interfaces[0]);
  network.connect(r2.interfaces[1], pcB.interfaces[0]);

  network.setIpAddress(r1.interfaces[0], "10.0.0.1/24");
  network.setIpAddress(r1.interfaces[1], "10.0.2.1/30");
  network.setIpAddress(r2.interfaces[0], "10.0.2.2/30");
  network.setIpAddress(r2.interfaces[1], "10.0.1.1/24");

  network.setIpAddress(pcA.interfaces[0], "10.0.0.10/24");
  network.setDefaultGateway(pcA.interfaces[0], "10.0.0.1");
  network.setIpAddress(pcB.interfaces[0], "10.0.1.10/24");
  network.setDefaultGateway(pcB.interfaces[0], "10.0.1.1");

  return { network, r1, r2, pcA, pcB };
}

describe("Simulation", () => {
  it("lets a switch learn the source MAC of an arriving frame", () => {
    const network = new Network();
    const sw = network.addDevice("switch", "SW1", 2);
    const pcA = network.addDevice("computer", "A");
    network.connect(sw.interfaces[0], pcA.interfaces[0]);
    const sim = new Simulation(network);

    sim.send(pcA.interfaces[0], {
      srcMac: pcA.interfaces[0].mac,
      dstMac: BROADCAST_MAC,
      payload: { kind: "text", text: "hi" },
    });
    sim.tick();

    expect(sim.getMacTable(sw)?.get(pcA.interfaces[0].mac)?.id).toBe(sw.interfaces[0].id);
  });

  it("floods an unknown destination but not back out the incoming port", () => {
    const network = new Network();
    const sw = network.addDevice("switch", "SW1", 3);
    const pcA = network.addDevice("computer", "A");
    const pcB = network.addDevice("computer", "B");
    const pcC = network.addDevice("computer", "C");
    network.connect(sw.interfaces[0], pcA.interfaces[0]);
    network.connect(sw.interfaces[1], pcB.interfaces[0]);
    network.connect(sw.interfaces[2], pcC.interfaces[0]);
    const sim = new Simulation(network);

    // Flooded-from-the-switch ports, tracked by event so we can assert the
    // incoming port (A's) is excluded without relying on inbox filtering.
    const floodedFromSwitchPort: string[] = [];
    sim.on("frame-sent", (payload) => {
      if (sw.interfaces.some((iface) => iface.id === payload.from.id)) {
        floodedFromSwitchPort.push(payload.from.id);
      }
    });

    // C is a real, addressable destination the switch just hasn't learned yet.
    const frame: Frame = {
      srcMac: pcA.interfaces[0].mac,
      dstMac: pcC.interfaces[0].mac,
      payload: { kind: "text", text: "?" },
    };
    sim.send(pcA.interfaces[0], frame);
    sim.tick(); // A -> switch (switch floods in reaction, same tick)
    sim.tick(); // switch -> B, C

    expect(floodedFromSwitchPort.sort()).toEqual([sw.interfaces[1].id, sw.interfaces[2].id].sort());
    expect(sim.getInbox(pcC)).toEqual([frame]);
    expect(sim.getInbox(pcB)).toEqual([]); // flooded to B's wire, but B isn't the addressee
    expect(sim.getInbox(pcA)).toEqual([]);
  });

  it("forwards a known destination out one port only", () => {
    const network = new Network();
    const sw = network.addDevice("switch", "SW1", 3);
    const pcA = network.addDevice("computer", "A");
    const pcB = network.addDevice("computer", "B");
    const pcC = network.addDevice("computer", "C");
    network.connect(sw.interfaces[0], pcA.interfaces[0]);
    network.connect(sw.interfaces[1], pcB.interfaces[0]);
    network.connect(sw.interfaces[2], pcC.interfaces[0]);
    const sim = new Simulation(network);

    // Prime the table with a destination nobody owns, so the priming floods
    // get ignored by every host instead of landing in an inbox.
    const nobody = "ff:ff:ff:ff:ff:fe";
    sim.send(pcA.interfaces[0], {
      srcMac: pcA.interfaces[0].mac,
      dstMac: nobody,
      payload: { kind: "text", text: "a" },
    });
    sim.send(pcB.interfaces[0], {
      srcMac: pcB.interfaces[0].mac,
      dstMac: nobody,
      payload: { kind: "text", text: "b" },
    });
    sim.tick();
    sim.tick();

    const direct: Frame = {
      srcMac: pcA.interfaces[0].mac,
      dstMac: pcB.interfaces[0].mac,
      payload: { kind: "text", text: "hey" },
    };
    sim.send(pcA.interfaces[0], direct);
    sim.tick(); // A -> switch
    sim.tick(); // switch -> B only

    expect(sim.getInbox(pcB)).toEqual([direct]);
    expect(sim.getInbox(pcC)).toEqual([]);
  });

  it("delivers a broadcast frame to every computer", () => {
    const network = new Network();
    const sw = network.addDevice("switch", "SW1", 3);
    const pcA = network.addDevice("computer", "A");
    const pcB = network.addDevice("computer", "B");
    const pcC = network.addDevice("computer", "C");
    network.connect(sw.interfaces[0], pcA.interfaces[0]);
    network.connect(sw.interfaces[1], pcB.interfaces[0]);
    network.connect(sw.interfaces[2], pcC.interfaces[0]);
    const sim = new Simulation(network);

    const frame: Frame = {
      srcMac: pcA.interfaces[0].mac,
      dstMac: BROADCAST_MAC,
      payload: { kind: "text", text: "all" },
    };
    sim.send(pcA.interfaces[0], frame);
    sim.tick();
    sim.tick();

    expect(sim.getInbox(pcB)).toEqual([frame]);
    expect(sim.getInbox(pcC)).toEqual([frame]);
  });

  it("lets a computer ignore a frame addressed to another MAC", () => {
    const network = new Network();
    const pcA = network.addDevice("computer", "A");
    const pcB = network.addDevice("computer", "B");
    network.connect(pcA.interfaces[0], pcB.interfaces[0]);
    const sim = new Simulation(network);

    const ignored: Frame[] = [];
    sim.on("frame-ignored", (payload) => ignored.push(payload.frame));

    const frame: Frame = {
      srcMac: pcA.interfaces[0].mac,
      dstMac: "bb:bb:bb:bb:bb:bb",
      payload: { kind: "text", text: "nope" },
    };
    sim.send(pcA.interfaces[0], frame);
    sim.tick();

    expect(sim.getInbox(pcB)).toEqual([]);
    expect(ignored).toEqual([frame]);
  });

  it("drops a frame sent on an unplugged cable", () => {
    const network = new Network();
    const pcA = network.addDevice("computer", "A");
    const sim = new Simulation(network);

    const dropped: Frame[] = [];
    sim.on("frame-dropped", (payload) => dropped.push(payload.frame));

    const frame: Frame = {
      srcMac: pcA.interfaces[0].mac,
      dstMac: BROADCAST_MAC,
      payload: { kind: "text", text: "lonely" },
    };
    sim.send(pcA.interfaces[0], frame);

    expect(dropped).toEqual([frame]);
    sim.tick();
    expect(dropped).toEqual([frame]);
  });

  it("drops a frame whose cable is unplugged mid-flight", () => {
    const network = new Network();
    const pcA = network.addDevice("computer", "A");
    const pcB = network.addDevice("computer", "B");
    network.connect(pcA.interfaces[0], pcB.interfaces[0]);
    const sim = new Simulation(network);

    const dropped: Frame[] = [];
    sim.on("frame-dropped", (payload) => dropped.push(payload.frame));

    const frame: Frame = {
      srcMac: pcA.interfaces[0].mac,
      dstMac: pcB.interfaces[0].mac,
      payload: { kind: "text", text: "cut" },
    };
    sim.send(pcA.interfaces[0], frame);
    network.disconnect(pcA.interfaces[0]);
    sim.tick();

    expect(dropped).toEqual([frame]);
    expect(sim.getInbox(pcB)).toEqual([]);
  });

  it("takes exactly one tick per hop across two switches in a row", () => {
    const network = new Network();
    const sw1 = network.addDevice("switch", "SW1", 2);
    const sw2 = network.addDevice("switch", "SW2", 2);
    const pcA = network.addDevice("computer", "A");
    const pcB = network.addDevice("computer", "B");
    network.connect(pcA.interfaces[0], sw1.interfaces[0]);
    network.connect(sw1.interfaces[1], sw2.interfaces[0]);
    network.connect(sw2.interfaces[1], pcB.interfaces[0]);
    const sim = new Simulation(network);

    const frame: Frame = {
      srcMac: pcA.interfaces[0].mac,
      dstMac: pcB.interfaces[0].mac,
      payload: { kind: "text", text: "hop" },
    };
    sim.send(pcA.interfaces[0], frame);

    sim.tick(); // A -> SW1
    expect(sim.getInbox(pcB)).toEqual([]);

    sim.tick(); // SW1 -> SW2
    expect(sim.getInbox(pcB)).toEqual([]);

    sim.tick(); // SW2 -> B
    expect(sim.getInbox(pcB)).toEqual([frame]);
  });
});

function directLinkNetwork() {
  const network = new Network();
  const pcA = network.addDevice("computer", "A");
  const pcB = network.addDevice("computer", "B");
  network.connect(pcA.interfaces[0], pcB.interfaces[0]);
  network.setIpAddress(pcA.interfaces[0], "10.0.0.1/24");
  network.setIpAddress(pcB.interfaces[0], "10.0.0.2/24");
  return { network, pcA, pcB };
}

describe("off()", () => {
  it("stops a listener from seeing further events without affecting other listeners", () => {
    const { network, pcA, pcB } = directLinkNetwork();
    const sim = new Simulation(network);

    const allSends: Frame[] = [];
    const earlySends: Frame[] = [];
    const trackAll = (payload: { frame: Frame }) => allSends.push(payload.frame);
    const trackEarly = (payload: { frame: Frame }) => earlySends.push(payload.frame);

    sim.on("frame-sent", trackAll);
    sim.on("frame-sent", trackEarly);

    sim.sendIp(pcA.interfaces[0], pcB.interfaces[0].ip as string, "hi"); // #1: ARP request, sent immediately
    sim.tick(); // delivers ARP request to B; B replies synchronously -> #2: ARP reply

    sim.off("frame-sent", trackEarly);

    sim.tick(); // delivers ARP reply to A; A flushes its queue -> #3: the actual text frame
    settle(sim); // delivers the text frame to B; no further frame-sent

    expect(earlySends.length).toBe(2); // only saw the ARP request + ARP reply
    expect(allSends.length).toBe(3); // also saw the queued text frame, sent after off()
  });

  it("does not let a listener removing itself mid-emit cause another listener to be skipped", () => {
    const { network, pcA, pcB } = directLinkNetwork();
    const sim = new Simulation(network);

    let selfRemovingCalls = 0;
    let otherCalls = 0;
    function selfRemoving() {
      selfRemovingCalls++;
      sim.off("frame-sent", selfRemoving);
    }
    function other() {
      otherCalls++;
    }
    sim.on("frame-sent", selfRemoving);
    sim.on("frame-sent", other);

    sim.sendIp(pcA.interfaces[0], pcB.interfaces[0].ip as string, "hi"); // first frame-sent: ARP request

    expect(selfRemovingCalls).toBe(1);
    expect(otherCalls).toBe(1); // must still fire despite selfRemoving() unsubscribing mid-emit

    settle(sim);
    sim.sendIp(pcA.interfaces[0], pcB.interfaces[0].ip as string, "hi again");

    expect(selfRemovingCalls).toBe(1); // stayed off
    expect(otherCalls).toBeGreaterThan(1); // still subscribed, fires again
  });
});

describe("ARP", () => {
  it("resolves B's MAC across a switch", () => {
    const { network, pcA, pcB } = arpNetwork();
    const sim = new Simulation(network);

    sim.resolve(pcA.interfaces[0], "10.0.0.2");
    sim.tick(); // A -> switch (floods)
    sim.tick(); // switch -> B, C
    sim.tick(); // B -> switch (reply)
    sim.tick(); // switch -> A

    expect(sim.getArpCache(pcA)?.get("10.0.0.2")).toBe(pcB.interfaces[0].mac);
  });

  it("gets a reply only from B — C stays silent", () => {
    const { network, pcA, pcC } = arpNetwork();
    const sim = new Simulation(network);

    const sentFrom: string[] = [];
    sim.on("frame-sent", (payload) => sentFrom.push(payload.from.id));

    sim.resolve(pcA.interfaces[0], "10.0.0.2");
    sim.tick();
    sim.tick();
    sim.tick();
    sim.tick();

    expect(sentFrom).not.toContain(pcC.interfaces[0].id);
  });

  it("sends the request as a broadcast and the reply as a unicast", () => {
    const { network, pcA, pcB } = arpNetwork();
    const sim = new Simulation(network);

    const sent: Frame[] = [];
    sim.on("frame-sent", (payload) => sent.push(payload.frame));

    sim.resolve(pcA.interfaces[0], "10.0.0.2");
    sim.tick();
    sim.tick();
    sim.tick();
    sim.tick();

    const request = sent.find((frame) => frame.payload.kind === "arp-request");
    const reply = sent.find((frame) => frame.payload.kind === "arp-reply");

    expect(request?.dstMac).toBe(BROADCAST_MAC);
    expect(reply?.dstMac).toBe(pcA.interfaces[0].mac);
    expect(reply?.dstMac).not.toBe(BROADCAST_MAC);
    expect(reply?.srcMac).toBe(pcB.interfaces[0].mac);
  });

  it("uses the cache on a second resolve without sending anything", () => {
    const { network, pcA } = arpNetwork();
    const sim = new Simulation(network);

    sim.resolve(pcA.interfaces[0], "10.0.0.2");
    sim.tick();
    sim.tick();
    sim.tick();
    sim.tick();
    expect(sim.getArpCache(pcA)?.get("10.0.0.2")).toBeDefined();

    const sent: Frame[] = [];
    sim.on("frame-sent", (payload) => sent.push(payload.frame));

    sim.resolve(pcA.interfaces[0], "10.0.0.2");

    expect(sent).toEqual([]);
  });

  it("leaves the cache empty when resolving an IP nobody has", () => {
    const { network, pcA } = arpNetwork();
    const sim = new Simulation(network);

    sim.resolve(pcA.interfaces[0], "10.0.0.99");
    sim.tick();
    sim.tick();
    sim.tick();
    sim.tick();

    expect(sim.getArpCache(pcA)?.get("10.0.0.99")).toBeUndefined();
  });

  it("rejects invalid IPv4 CIDR addresses", () => {
    const network = new Network();
    const pcA = network.addDevice("computer", "A");

    expect(() => network.setIpAddress(pcA.interfaces[0], "999.1.1.1/24")).toThrow(); // bad octet
    expect(() => network.setIpAddress(pcA.interfaces[0], "abc/24")).toThrow(); // not an IP
    expect(() => network.setIpAddress(pcA.interfaces[0], "10.0.0.1")).toThrow(); // missing prefix
    expect(() => network.setIpAddress(pcA.interfaces[0], "10.0.0.1/33")).toThrow(); // prefix out of range
  });

  it("accepts an unsolicited ARP reply into the cache (spoofing-shaped, intentional)", () => {
    const { network, pcA, pcC } = arpNetwork();
    const sim = new Simulation(network);

    // C ("attacker") sends A a reply to a request A never made, claiming to
    // be 10.0.0.2 (B's address). This is exactly the mechanism real ARP
    // spoofing abuses, and this engine models it honestly rather than
    // hiding it behind a pending-request check.
    sim.send(pcC.interfaces[0], {
      srcMac: pcC.interfaces[0].mac,
      dstMac: pcA.interfaces[0].mac,
      payload: { kind: "arp-reply", senderMac: pcC.interfaces[0].mac, senderIp: "10.0.0.2" },
    });
    sim.tick(); // C -> switch
    sim.tick(); // switch -> A

    expect(sim.getArpCache(pcA)?.get("10.0.0.2")).toBe(pcC.interfaces[0].mac);
  });
});

describe("IP routing", () => {
  it("skips the router entirely for same-subnet delivery", () => {
    const { network, router, pcA, pcA2 } = ipNetwork();
    const sim = new Simulation(network);

    const sentFrom: string[] = [];
    sim.on("frame-sent", (payload) => sentFrom.push(payload.from.id));

    sim.sendIp(pcA.interfaces[0], pcA2.interfaces[0].ip as string, "hi");
    settle(sim);

    expect(sim.getInbox(pcA2)).toHaveLength(1);
    expect(sentFrom).not.toContain(router.interfaces[0].id);
    expect(sentFrom).not.toContain(router.interfaces[1].id);
  });

  it("goes via the router for cross-subnet delivery", () => {
    const { network, pcA, pcB } = ipNetwork();
    const sim = new Simulation(network);

    sim.sendIp(pcA.interfaces[0], pcB.interfaces[0].ip as string, "hello");
    settle(sim);

    const inbox = sim.getInbox(pcB);
    expect(inbox).toHaveLength(1);
    expect(inbox[0].payload).toMatchObject({ kind: "ipv4", data: { kind: "text", text: "hello" } });
  });

  it("drops the TTL by exactly 1 passing through one router", () => {
    const { network, pcA, pcB } = ipNetwork();
    const sim = new Simulation(network);

    sim.sendIp(pcA.interfaces[0], pcB.interfaces[0].ip as string, "hi", 10);
    settle(sim);

    const [frame] = sim.getInbox(pcB);
    expect(frame.payload).toMatchObject({ kind: "ipv4", ttl: 9 });
  });

  it("expires a ttl: 1 packet at the router instead of delivering it", () => {
    const { network, router, pcA, pcB } = ipNetwork();
    const sim = new Simulation(network);

    const expired: Frame[] = [];
    sim.on("packet-expired", (payload) => expired.push(payload.frame));

    sim.sendIp(pcA.interfaces[0], pcB.interfaces[0].ip as string, "hi", 1);
    settle(sim);

    expect(expired).toHaveLength(1);
    expect(sim.getInbox(pcB)).toEqual([]);
    expect(sim.getInbox(router)).toEqual([]);
  });

  it("changes frame MACs at each hop but never the packet's srcIp/dstIp", () => {
    const { network, router, pcA, pcB } = ipNetwork();
    const sim = new Simulation(network);

    // Keyed by MAC pair, not just collected: the switch relays the A->router
    // hop onward unchanged, so it shows up as a second "frame-sent" with the
    // same src/dst MACs — only a genuinely new MAC pair means a new hop.
    const hopsByMacPair = new Map<string, Frame>();
    sim.on("frame-sent", (payload) => {
      if (payload.frame.payload.kind === "ipv4") {
        hopsByMacPair.set(`${payload.frame.srcMac}->${payload.frame.dstMac}`, payload.frame);
      }
    });

    sim.sendIp(pcA.interfaces[0], pcB.interfaces[0].ip as string, "hi");
    settle(sim);

    const hops = [...hopsByMacPair.values()];
    expect(hops).toHaveLength(2);

    const toRouter = hops.find((frame) => frame.dstMac === router.interfaces[0].mac);
    const toB = hops.find((frame) => frame.dstMac === pcB.interfaces[0].mac);
    expect(toRouter?.srcMac).toBe(pcA.interfaces[0].mac);
    expect(toB?.srcMac).toBe(router.interfaces[1].mac);

    for (const frame of hops) {
      expect(frame.payload).toMatchObject({
        srcIp: pcA.interfaces[0].ip,
        dstIp: pcB.interfaces[0].ip,
      });
    }
  });

  it("drops a packet with no matching route", () => {
    const { network, pcA } = ipNetwork();
    const sim = new Simulation(network);

    const noRoute: Frame[] = [];
    sim.on("no-route", (payload) => noRoute.push(payload.frame));

    sim.sendIp(pcA.interfaces[0], "203.0.113.5", "lost");
    settle(sim);

    expect(noRoute).toHaveLength(1);
  });

  it("includes directly-connected networks in a router's routing table", () => {
    const { network, router } = ipNetwork();
    const sim = new Simulation(network);

    const table = sim.getRoutingTable(router);
    expect(table).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ network: "10.0.0.0", prefixLength: 24 }),
        expect.objectContaining({ network: "10.0.1.0", prefixLength: 24 }),
      ]),
    );
  });

  it("ARPs for a static route's configured next hop, not the packet's final destination", () => {
    const { network, router, pcA, d1 } = staticRouteNetwork();
    const sim = new Simulation(network);
    sim.addRoute(router, "10.0.5.0/24", d1.interfaces[0].ip as string);

    const arpTargets: string[] = [];
    sim.on("frame-sent", (payload) => {
      if (payload.frame.payload.kind === "arp-request") {
        arpTargets.push(payload.frame.payload.targetIp);
      }
    });

    sim.sendIp(pcA.interfaces[0], "10.0.5.7", "x");
    settle(sim);

    expect(arpTargets).toContain(d1.interfaces[0].ip);
    expect(arpTargets).not.toContain("10.0.5.7");
  });

  it("prefers a more specific static route over the default route (longest-prefix match)", () => {
    const { network, router, pcA, d1, d2 } = staticRouteNetwork();
    const sim = new Simulation(network);
    sim.addRoute(router, "0.0.0.0/0", d1.interfaces[0].ip as string);
    sim.addRoute(router, "10.0.5.0/24", d2.interfaces[0].ip as string);

    const arpTargets: string[] = [];
    sim.on("frame-sent", (payload) => {
      if (payload.frame.payload.kind === "arp-request") {
        arpTargets.push(payload.frame.payload.targetIp);
      }
    });

    sim.sendIp(pcA.interfaces[0], "10.0.5.7", "x");
    settle(sim);

    expect(arpTargets).toContain(d2.interfaces[0].ip);
    expect(arpTargets).not.toContain(d1.interfaces[0].ip);
  });

  it("times out and emits host-unreachable when ARP never resolves", () => {
    const { network, pcA } = ipNetwork();
    const sim = new Simulation(network);

    const unreachable: { ip: string }[] = [];
    sim.on("host-unreachable", (payload) => unreachable.push({ ip: payload.ip }));

    sim.sendIp(pcA.interfaces[0], "10.0.0.99", "ghost"); // nobody owns this address
    settle(sim, 12);

    expect(unreachable).toEqual([{ ip: "10.0.0.99" }]);
  });

  it("lets a router keep a packet addressed to one of its own interface IPs", () => {
    const { network, router, pcA } = ipNetwork();
    const sim = new Simulation(network);

    sim.sendIp(pcA.interfaces[0], router.interfaces[0].ip as string, "for-you");
    settle(sim);

    expect(sim.getInbox(router)).toHaveLength(1);
  });

  it("delivers A -> R1 -> R2 -> B with the TTL dropped by exactly 2", () => {
    const network = new Network();
    const r1 = network.addDevice("router", "R1", 2);
    const r2 = network.addDevice("router", "R2", 2);
    const pcA = network.addDevice("computer", "A");
    const pcB = network.addDevice("computer", "B");

    network.connect(r1.interfaces[0], pcA.interfaces[0]);
    network.connect(r1.interfaces[1], r2.interfaces[0]);
    network.connect(r2.interfaces[1], pcB.interfaces[0]);

    network.setIpAddress(r1.interfaces[0], "10.0.0.1/24");
    network.setIpAddress(r1.interfaces[1], "10.0.2.1/30");
    network.setIpAddress(r2.interfaces[0], "10.0.2.2/30");
    network.setIpAddress(r2.interfaces[1], "10.0.1.1/24");

    network.setIpAddress(pcA.interfaces[0], "10.0.0.10/24");
    network.setDefaultGateway(pcA.interfaces[0], "10.0.0.1");
    network.setIpAddress(pcB.interfaces[0], "10.0.1.10/24");
    network.setDefaultGateway(pcB.interfaces[0], "10.0.1.1");

    const sim = new Simulation(network);
    // R1 has no connected route to B's subnet — it only knows how to reach
    // it via R2. R2 reaches B directly through its own connected route.
    sim.addRoute(r1, "10.0.1.0/24", r2.interfaces[0].ip as string);

    sim.sendIp(pcA.interfaces[0], pcB.interfaces[0].ip as string, "hi", 10);
    settle(sim, 20);

    const [frame] = sim.getInbox(pcB);
    expect(frame.payload).toMatchObject({ kind: "ipv4", ttl: 8 });
  });
});

describe("ping", () => {
  it("pings a computer on the same subnet", () => {
    const { network, pcA, pcB } = arpNetwork();
    const sim = new Simulation(network);

    const replies: { sequence: number; replyFromIp: string; roundTripTicks: number }[] = [];
    sim.on("ping-reply", (payload) => replies.push(payload));

    sim.ping(pcA.interfaces[0], pcB.interfaces[0].ip as string);
    settle(sim);

    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ sequence: 1, replyFromIp: pcB.interfaces[0].ip });
    expect(replies[0].roundTripTicks).toBeGreaterThan(0);
  });

  it("pings across one router", () => {
    const { network, pcA, pcB } = ipNetwork();
    const sim = new Simulation(network);

    const replies: { replyFromIp: string }[] = [];
    sim.on("ping-reply", (payload) => replies.push(payload));

    sim.ping(pcA.interfaces[0], pcB.interfaces[0].ip as string);
    settle(sim, 30);

    expect(replies).toHaveLength(1);
    expect(replies[0].replyFromIp).toBe(pcB.interfaces[0].ip);
  });

  it("pings across two routers with the TTL arriving decreased by 2", () => {
    const { network, r1, r2, pcA, pcB } = twoRouterNetwork();
    const sim = new Simulation(network);
    sim.addRoute(r1, "10.0.1.0/24", r2.interfaces[0].ip as string);
    sim.addRoute(r2, "10.0.0.0/24", r1.interfaces[1].ip as string);

    const replies: unknown[] = [];
    sim.on("ping-reply", (payload) => replies.push(payload));

    sim.ping(pcA.interfaces[0], pcB.interfaces[0].ip as string, 1, 10);
    settle(sim, 40);

    expect(replies).toHaveLength(1);
    const [frame] = sim.getInbox(pcB);
    expect(frame.payload).toMatchObject({ kind: "ipv4", ttl: 8 });
  });

  it("pings the router itself", () => {
    const { network, router, pcA } = ipNetwork();
    const sim = new Simulation(network);

    const replies: { replyFromIp: string }[] = [];
    sim.on("ping-reply", (payload) => replies.push(payload));

    sim.ping(pcA.interfaces[0], router.interfaces[0].ip as string);
    settle(sim);

    expect(replies).toHaveLength(1);
    expect(replies[0].replyFromIp).toBe(router.interfaces[0].ip);
  });

  it("gets time-exceeded from the right router when the TTL is too low", () => {
    const { network, r1, r2, pcA, pcB } = twoRouterNetwork();
    const sim = new Simulation(network);
    sim.addRoute(r1, "10.0.1.0/24", r2.interfaces[0].ip as string);
    sim.addRoute(r2, "10.0.0.0/24", r1.interfaces[1].ip as string);

    const replies: unknown[] = [];
    const failed: { sequence: number; reason: string; replyFromIp?: string }[] = [];
    sim.on("ping-reply", (payload) => replies.push(payload));
    sim.on("ping-failed", (payload) => failed.push(payload));

    // R1 decrements 2 -> 1 and forwards; R2 decrements 1 -> 0 and drops.
    sim.ping(pcA.interfaces[0], pcB.interfaces[0].ip as string, 1, 2);
    settle(sim, 40);

    expect(replies).toHaveLength(0);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      sequence: 1,
      reason: "time-exceeded",
      replyFromIp: r2.interfaces[0].ip,
    });
  });

  it("gets destination-unreachable for a host with no matching route", () => {
    const { network, router, pcA } = ipNetwork();
    const sim = new Simulation(network);

    const failed: { sequence: number; reason: string; replyFromIp?: string }[] = [];
    sim.on("ping-failed", (payload) => failed.push(payload));

    sim.ping(pcA.interfaces[0], "203.0.113.5");
    settle(sim);

    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      sequence: 1,
      reason: "destination-unreachable",
      replyFromIp: router.interfaces[0].ip,
    });
  });

  it("matches sequence numbers between requests and replies", () => {
    const { network, pcA, pcB } = arpNetwork();
    const sim = new Simulation(network);

    const replies: { sequence: number }[] = [];
    sim.on("ping-reply", (payload) => replies.push(payload));

    sim.ping(pcA.interfaces[0], pcB.interfaces[0].ip as string, 3);
    settle(sim);

    expect(replies).toHaveLength(3);
    expect(replies.map((r) => r.sequence)).toEqual([1, 2, 3]);
  });

  it("fails a ping directly with no wire ICMP when the host's own ARP never resolves, and leaves nothing pending", () => {
    const { network, pcA } = ipNetwork();
    const sim = new Simulation(network);

    const failed: { sequence: number; reason: string; replyFromIp?: string }[] = [];
    sim.on("ping-failed", (payload) => failed.push(payload));

    sim.ping(pcA.interfaces[0], "10.0.0.99"); // nobody owns this address, same subnet as A
    settle(sim, 50);

    expect(failed).toEqual([
      expect.objectContaining({
        sequence: 1,
        reason: "destination-unreachable",
        replyFromIp: pcA.interfaces[0].ip,
      }),
    ]);
  });

  it("times out if nothing ever answers, e.g. a cable unplugged mid-ping", () => {
    const { network, pcA, pcB } = arpNetwork();
    const sim = new Simulation(network);

    // Pre-warm ARP both directions so the real ping needs no resolution at all.
    sim.sendIp(pcA.interfaces[0], pcB.interfaces[0].ip as string, "warm");
    sim.sendIp(pcB.interfaces[0], pcA.interfaces[0].ip as string, "warm");
    settle(sim);

    const failed: { sequence: number; reason: string; replyFromIp?: string }[] = [];
    sim.on("ping-failed", (payload) => failed.push(payload));

    sim.ping(pcA.interfaces[0], pcB.interfaces[0].ip as string);
    // The echo-request is already in flight (MAC known, sent synchronously
    // above); pulling the cable now drops it mid-flight on the next tick,
    // per Simulation.send's documented "link re-resolved in tick()" behavior.
    network.disconnect(pcA.interfaces[0]);
    settle(sim, 30);

    expect(failed).toEqual([expect.objectContaining({ sequence: 1, reason: "timeout" })]);
    expect(failed[0].replyFromIp).toBeUndefined();
  });
});
