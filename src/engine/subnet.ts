function ipToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => (acc << 8) | Number(part), 0) >>> 0;
}

function intToIp(value: number): string {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 0xff).join(".");
}

function subnetMask(prefixLength: number): number {
  // JS's `<<` takes the shift amount mod 32, so `0xffffffff << 32` is a
  // no-op (not zero) — /0 needs its own branch instead of falling out of
  // the general formula below.
  if (prefixLength === 0) {
    return 0;
  }
  return (0xffffffff << (32 - prefixLength)) >>> 0;
}

export function networkAddress(ip: string, prefixLength: number): string {
  return intToIp((ipToInt(ip) & subnetMask(prefixLength)) >>> 0);
}

export function isSameSubnet(a: string, b: string, prefixLength: number): boolean {
  return networkAddress(a, prefixLength) === networkAddress(b, prefixLength);
}
