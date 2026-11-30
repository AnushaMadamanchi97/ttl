import { describe, expect, it } from "vitest";
import { Network } from "../../src/engine/topology";
import { BROADCAST_MAC, Simulation, type Frame } from "../../src/engine/simulation";

function arpNetwork() {
  const network = new Network();
  const sw = network.addDevice("switch", "SW1", 3);
  const pcA = network.addDevice("computer", "A");
  const pcB = network.addDevice("computer", "B");
  const pcC = network.addDevice("computer", "C");
  network.connect(sw.interfaces[0], pcA.interfaces[0]);
  network.connect(sw.interfaces[1], pcB.interfaces[0]);
  network.connect(sw.interfaces[2], pcC.interfaces[0]);
  network.setIpAddress(pcA.interfaces[0], "10.0.0.1");
  network.setIpAddress(pcB.interfaces[0], "10.0.0.2");
  network.setIpAddress(pcC.interfaces[0], "10.0.0.3");
  return { network, pcA, pcB, pcC };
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

  it("rejects invalid IPv4 addresses", () => {
    const network = new Network();
    const pcA = network.addDevice("computer", "A");

    expect(() => network.setIpAddress(pcA.interfaces[0], "999.1.1.1")).toThrow();
    expect(() => network.setIpAddress(pcA.interfaces[0], "abc")).toThrow();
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
