export type DeviceType = "computer" | "switch" | "router";

export interface NetworkInterface {
  id: string;
  mac: string;
  ip?: string;
  prefixLength?: number;
  gateway?: string;
}

function isValidIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) {
    return false;
  }
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

// Exported so Simulation's addRoute (static routes) can parse a route's
// CIDR the same way an interface's own address is parsed.
export function parseCidr(cidr: string): { ip: string; prefixLength: number } {
  const [ip, prefixText] = cidr.split("/");
  if (ip === undefined || prefixText === undefined || !isValidIpv4(ip)) {
    throw new Error(`Invalid IPv4 CIDR address: ${cidr}`);
  }
  if (!/^\d{1,2}$/.test(prefixText)) {
    throw new Error(`Invalid IPv4 CIDR address: ${cidr}`);
  }
  const prefixLength = Number(prefixText);
  if (prefixLength > 32) {
    throw new Error(`Invalid IPv4 CIDR address: ${cidr}`);
  }
  return { ip, prefixLength };
}

export interface Device {
  id: string;
  name: string;
  type: DeviceType;
  interfaces: NetworkInterface[];
}

export interface Neighbor {
  device: Device;
  interface: NetworkInterface;
}

export interface Link {
  a: NetworkInterface;
  b: NetworkInterface;
}

interface InterfaceEntry {
  device: Device;
  interface: NetworkInterface;
}

// First byte 0x02 marks a "locally administered" MAC — the same convention
// real virtual NICs (e.g. Docker, VMs) use for generated addresses.
function formatMac(counter: number): string {
  const bytes = [0x02, 0x00, 0x00, (counter >> 16) & 0xff, (counter >> 8) & 0xff, counter & 0xff];
  return bytes.map((byte) => byte.toString(16).padStart(2, "0")).join(":");
}

export class Network {
  private devices = new Map<string, Device>();
  private interfaces = new Map<string, InterfaceEntry>();
  private links = new Map<string, string>();
  private nextDeviceId = 1;
  private nextInterfaceId = 1;
  private nextMac = 1;

  addDevice(type: DeviceType, name: string, interfaceCount = 1): Device {
    const device: Device = {
      id: `device-${this.nextDeviceId++}`,
      name,
      type,
      interfaces: [],
    };

    for (let i = 0; i < interfaceCount; i++) {
      const iface: NetworkInterface = {
        id: `iface-${this.nextInterfaceId++}`,
        mac: formatMac(this.nextMac++),
      };
      device.interfaces.push(iface);
      this.interfaces.set(iface.id, { device, interface: iface });
    }

    this.devices.set(device.id, device);
    return device;
  }

  connect(a: NetworkInterface, b: NetworkInterface): void {
    const entryA = this.requireEntry(a);
    const entryB = this.requireEntry(b);

    if (a.id === b.id) {
      throw new Error("Cannot connect an interface to itself");
    }
    if (entryA.device.id === entryB.device.id) {
      throw new Error("Cannot connect two interfaces on the same device");
    }
    if (this.links.has(a.id)) {
      throw new Error(`Interface ${a.id} is already connected`);
    }
    if (this.links.has(b.id)) {
      throw new Error(`Interface ${b.id} is already connected`);
    }

    this.links.set(a.id, b.id);
    this.links.set(b.id, a.id);
  }

  disconnect(iface: NetworkInterface): void {
    this.requireEntry(iface);

    const otherId = this.links.get(iface.id);
    if (otherId === undefined) {
      return;
    }

    this.links.delete(iface.id);
    this.links.delete(otherId);
  }

  getNeighbor(iface: NetworkInterface): Neighbor | undefined {
    this.requireEntry(iface);

    const otherId = this.links.get(iface.id);
    if (otherId === undefined) {
      return undefined;
    }

    return this.interfaces.get(otherId);
  }

  setIpAddress(iface: NetworkInterface, cidr: string): void {
    const entry = this.requireEntry(iface);
    if (entry.device.type === "switch") {
      throw new Error("Switches don't have IP addresses");
    }
    const { ip, prefixLength } = parseCidr(cidr);
    iface.ip = ip;
    iface.prefixLength = prefixLength;
  }

  setDefaultGateway(iface: NetworkInterface, gatewayIp: string): void {
    const entry = this.requireEntry(iface);
    if (entry.device.type !== "computer") {
      throw new Error("Only computers have a default gateway in this simulation");
    }
    if (!isValidIpv4(gatewayIp)) {
      throw new Error(`Invalid IPv4 address: ${gatewayIp}`);
    }
    iface.gateway = gatewayIp;
  }

  getOwner(iface: NetworkInterface): Device {
    return this.requireEntry(iface).device;
  }

  getDevices(): Device[] {
    return [...this.devices.values()];
  }

  // Each cable is stored twice internally (once per direction, for O(1)
  // neighbor lookup) but should surface once here.
  getLinks(): Link[] {
    const seen = new Set<string>();
    const links: Link[] = [];
    for (const [aId, bId] of this.links) {
      if (seen.has(aId)) {
        continue;
      }
      seen.add(aId);
      seen.add(bId);
      links.push({ a: this.interfaces.get(aId)!.interface, b: this.interfaces.get(bId)!.interface });
    }
    return links;
  }

  private requireEntry(iface: NetworkInterface): InterfaceEntry {
    const entry = this.interfaces.get(iface.id);
    if (!entry) {
      throw new Error(`Unknown interface ${iface.id}`);
    }
    return entry;
  }
}
