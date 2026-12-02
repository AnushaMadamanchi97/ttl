import { describe, expect, it } from "vitest";
import type { Frame } from "../../src/engine/simulation";
import { classifyFrame } from "../../src/ui/packetColors";

function frame(payload: Frame["payload"]): Frame {
  return { srcMac: "aa:aa:aa:aa:aa:aa", dstMac: "bb:bb:bb:bb:bb:bb", payload };
}

describe("classifyFrame", () => {
  it("classifies an ARP request as arp", () => {
    const result = classifyFrame(
      frame({ kind: "arp-request", senderMac: "aa:aa:aa:aa:aa:aa", senderIp: "10.0.0.1", targetIp: "10.0.0.2" }),
    );
    expect(result).toBe("arp");
  });

  it("classifies an ARP reply as arp", () => {
    const result = classifyFrame(
      frame({ kind: "arp-reply", senderMac: "aa:aa:aa:aa:aa:aa", senderIp: "10.0.0.1" }),
    );
    expect(result).toBe("arp");
  });

  it("classifies a bare text frame as text", () => {
    const result = classifyFrame(frame({ kind: "text", text: "hi" }));
    expect(result).toBe("text");
  });

  it("classifies an IPv4 frame carrying text as text", () => {
    const result = classifyFrame(
      frame({
        kind: "ipv4",
        srcIp: "10.0.0.1",
        dstIp: "10.0.0.2",
        ttl: 64,
        data: { kind: "text", text: "hi" },
      }),
    );
    expect(result).toBe("text");
  });

  it("classifies an IPv4 frame carrying ICMP as icmp", () => {
    const result = classifyFrame(
      frame({
        kind: "ipv4",
        srcIp: "10.0.0.1",
        dstIp: "10.0.0.2",
        ttl: 64,
        data: { kind: "icmp", message: { kind: "echo-request", id: 1, sequence: 1 } },
      }),
    );
    expect(result).toBe("icmp");
  });
});
