import { describe, expect, it } from "vitest";
import { isSameSubnet, networkAddress } from "../../src/engine/subnet";

describe("networkAddress", () => {
  it("computes a typical /24 network", () => {
    expect(networkAddress("192.168.1.10", 24)).toBe("192.168.1.0");
  });

  it("computes a typical /16 network", () => {
    expect(networkAddress("172.16.5.200", 16)).toBe("172.16.0.0");
  });

  it("treats /0 as the all-zero network", () => {
    expect(networkAddress("192.168.1.10", 0)).toBe("0.0.0.0");
    expect(networkAddress("8.8.8.8", 0)).toBe("0.0.0.0");
  });

  it("treats /32 as a host route: the network is the address itself", () => {
    expect(networkAddress("10.0.0.1", 32)).toBe("10.0.0.1");
  });

  it("handles a boundary address correctly", () => {
    expect(networkAddress("255.255.255.255", 24)).toBe("255.255.255.0");
  });
});

describe("isSameSubnet", () => {
  it("is true for two hosts in the same /24", () => {
    expect(isSameSubnet("192.168.1.10", "192.168.1.200", 24)).toBe(true);
  });

  it("is false for hosts in different /24s", () => {
    expect(isSameSubnet("192.168.1.10", "192.168.2.10", 24)).toBe(false);
  });

  it("is true for any two addresses under /0", () => {
    expect(isSameSubnet("1.2.3.4", "250.1.2.3", 0)).toBe(true);
  });

  it("is true only for identical addresses under /32", () => {
    expect(isSameSubnet("10.0.0.1", "10.0.0.1", 32)).toBe(true);
    expect(isSameSubnet("10.0.0.1", "10.0.0.2", 32)).toBe(false);
  });
});
