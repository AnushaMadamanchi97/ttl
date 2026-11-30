import { describe, expect, it } from "vitest";
import { Network } from "../../src/engine/topology";
import { BROADCAST_MAC, Simulation, type Frame } from "../../src/engine/simulation";

describe("Simulation", () => {
  it("lets a switch learn the source MAC of an arriving frame", () => {
    const network = new Network();
    const sw = network.addDevice("switch", "SW1", 2);
    const pcA = network.addDevice("computer", "A");
    network.connect(sw.interfaces[0], pcA.interfaces[0]);
    const sim = new Simulation(network);

    sim.send(pcA.interfaces[0], { srcMac: pcA.interfaces[0].mac, dstMac: BROADCAST_MAC, payload: "hi" });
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
    const frame: Frame = { srcMac: pcA.interfaces[0].mac, dstMac: pcC.interfaces[0].mac, payload: "?" };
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
    sim.send(pcA.interfaces[0], { srcMac: pcA.interfaces[0].mac, dstMac: nobody, payload: "a" });
    sim.send(pcB.interfaces[0], { srcMac: pcB.interfaces[0].mac, dstMac: nobody, payload: "b" });
    sim.tick();
    sim.tick();

    const direct: Frame = { srcMac: pcA.interfaces[0].mac, dstMac: pcB.interfaces[0].mac, payload: "hey" };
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

    const frame: Frame = { srcMac: pcA.interfaces[0].mac, dstMac: BROADCAST_MAC, payload: "all" };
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

    const frame: Frame = { srcMac: pcA.interfaces[0].mac, dstMac: "bb:bb:bb:bb:bb:bb", payload: "nope" };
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

    const frame: Frame = { srcMac: pcA.interfaces[0].mac, dstMac: BROADCAST_MAC, payload: "lonely" };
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

    const frame: Frame = { srcMac: pcA.interfaces[0].mac, dstMac: pcB.interfaces[0].mac, payload: "cut" };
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

    const frame: Frame = { srcMac: pcA.interfaces[0].mac, dstMac: pcB.interfaces[0].mac, payload: "hop" };
    sim.send(pcA.interfaces[0], frame);

    sim.tick(); // A -> SW1
    expect(sim.getInbox(pcB)).toEqual([]);

    sim.tick(); // SW1 -> SW2
    expect(sim.getInbox(pcB)).toEqual([]);

    sim.tick(); // SW2 -> B
    expect(sim.getInbox(pcB)).toEqual([frame]);
  });
});
