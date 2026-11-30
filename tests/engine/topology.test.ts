import { describe, expect, it } from "vitest";
import { Network } from "../../src/engine/topology";

describe("Network topology", () => {
  it("makes two connected computers neighbors", () => {
    const network = new Network();
    const pc1 = network.addDevice("computer", "PC1");
    const pc2 = network.addDevice("computer", "PC2");

    network.connect(pc1.interfaces[0], pc2.interfaces[0]);

    expect(network.getNeighbor(pc1.interfaces[0])?.device.id).toBe(pc2.id);
    expect(network.getNeighbor(pc2.interfaces[0])?.device.id).toBe(pc1.id);
  });

  it("does not let an interface take two cables", () => {
    const network = new Network();
    const pc1 = network.addDevice("computer", "PC1");
    const pc2 = network.addDevice("computer", "PC2");
    const pc3 = network.addDevice("computer", "PC3");

    network.connect(pc1.interfaces[0], pc2.interfaces[0]);

    expect(() => network.connect(pc1.interfaces[0], pc3.interfaces[0])).toThrow();
  });

  it("removes the link on disconnect", () => {
    const network = new Network();
    const pc1 = network.addDevice("computer", "PC1");
    const pc2 = network.addDevice("computer", "PC2");

    network.connect(pc1.interfaces[0], pc2.interfaces[0]);
    network.disconnect(pc1.interfaces[0]);

    expect(network.getNeighbor(pc1.interfaces[0])).toBeUndefined();
    expect(network.getNeighbor(pc2.interfaces[0])).toBeUndefined();
  });

  it("assigns unique MAC addresses across devices and interfaces", () => {
    const network = new Network();
    const switch1 = network.addDevice("switch", "SW1", 4);
    const pc1 = network.addDevice("computer", "PC1");

    const macs = [...switch1.interfaces, ...pc1.interfaces].map((iface) => iface.mac);

    expect(new Set(macs).size).toBe(macs.length);
  });

  it("rejects connecting an interface to itself", () => {
    const network = new Network();
    const pc1 = network.addDevice("computer", "PC1");

    expect(() => network.connect(pc1.interfaces[0], pc1.interfaces[0])).toThrow();
  });

  it("rejects connecting two interfaces on the same device", () => {
    const network = new Network();
    const router1 = network.addDevice("router", "R1", 2);

    expect(() => network.connect(router1.interfaces[0], router1.interfaces[1])).toThrow();
  });

  it("lists every added device", () => {
    const network = new Network();
    const pc1 = network.addDevice("computer", "PC1");
    const switch1 = network.addDevice("switch", "SW1", 2);

    expect(network.getDevices().map((device) => device.id)).toEqual([pc1.id, switch1.id]);
  });

  it("returns a fresh array from getDevices so callers can't mutate internal state", () => {
    const network = new Network();
    network.addDevice("computer", "PC1");

    const devices = network.getDevices();
    devices.pop();

    expect(network.getDevices()).toHaveLength(1);
  });

  it("lists each link once, not once per direction", () => {
    const network = new Network();
    const pc1 = network.addDevice("computer", "PC1");
    const pc2 = network.addDevice("computer", "PC2", 2);
    const pc3 = network.addDevice("computer", "PC3");

    network.connect(pc1.interfaces[0], pc2.interfaces[0]);
    network.connect(pc2.interfaces[1], pc3.interfaces[0]);

    expect(network.getLinks()).toHaveLength(2);
  });

  it("reports a link from either endpoint's owning device", () => {
    const network = new Network();
    const pc1 = network.addDevice("computer", "PC1");
    const pc2 = network.addDevice("computer", "PC2");

    network.connect(pc1.interfaces[0], pc2.interfaces[0]);

    const [link] = network.getLinks();
    const devicesInLink = [network.getOwner(link.a).id, network.getOwner(link.b).id];
    expect(devicesInLink.sort()).toEqual([pc1.id, pc2.id].sort());
  });

  it("omits links for devices that aren't connected", () => {
    const network = new Network();
    network.addDevice("computer", "PC1");
    network.addDevice("computer", "PC2");

    expect(network.getLinks()).toHaveLength(0);
  });
});
