import { describe, expect, it } from "vitest";
import { BROADCAST_MAC, type Frame } from "../../src/engine/simulation";
import { describeFrame } from "../../src/ui/xray";

function frame(payload: Frame["payload"], dstMac = "bb:bb:bb:bb:bb:bb"): Frame {
  return { srcMac: "aa:aa:aa:aa:aa:aa", dstMac, payload };
}

describe("describeFrame", () => {
  it("describes a bare text frame as Ethernet + Data", () => {
    const layers = describeFrame(frame({ kind: "text", text: "hi" }));

    expect(layers).toEqual([
      {
        name: "Ethernet",
        summary: "Ethernet: carries this frame from aa:aa:aa:aa:aa:aa to bb:bb:bb:bb:bb:bb on the local wire.",
        fields: [
          { label: "Source MAC", value: "aa:aa:aa:aa:aa:aa" },
          { label: "Destination MAC", value: "bb:bb:bb:bb:bb:bb" },
        ],
      },
      {
        name: "Data",
        summary: 'Data: a plain text message — "hi".',
        fields: [{ label: "Text", value: "hi" }],
      },
    ]);
  });

  it("describes an ARP request with an unknown target MAC", () => {
    const layers = describeFrame(
      frame({ kind: "arp-request", senderMac: "aa:aa:aa:aa:aa:aa", senderIp: "10.0.0.1", targetIp: "10.0.0.2" }),
    );

    expect(layers[1]).toMatchObject({
      name: "ARP",
      summary: "ARP: Who has 10.0.0.2? Tell 10.0.0.1.",
    });
    expect(layers[1].fields).toContainEqual({
      label: "Target MAC",
      value: "? (unknown — that's what this request asks for)",
    });
  });

  it("describes an ARP reply, taking the delivery MAC from the outer frame", () => {
    const layers = describeFrame(
      frame({ kind: "arp-reply", senderMac: "cc:cc:cc:cc:cc:cc", senderIp: "10.0.0.1" }, "aa:aa:aa:aa:aa:aa"),
    );

    expect(layers[1]).toEqual({
      name: "ARP",
      summary: "ARP: 10.0.0.1 is at cc:cc:cc:cc:cc:cc.",
      fields: [
        { label: "Operation", value: "Reply" },
        { label: "Sender MAC", value: "cc:cc:cc:cc:cc:cc" },
        { label: "Sender IP", value: "10.0.0.1" },
        { label: "Delivered to (MAC)", value: "aa:aa:aa:aa:aa:aa" },
      ],
    });
  });

  it("describes an IPv4 frame carrying text as Ethernet + IPv4 + Data", () => {
    const layers = describeFrame(
      frame({ kind: "ipv4", srcIp: "10.0.0.1", dstIp: "10.0.0.2", ttl: 64, data: { kind: "text", text: "hi" } }),
    );

    expect(layers.map((layer) => layer.name)).toEqual(["Ethernet", "IPv4", "Data"]);
    expect(layers[1].fields).toContainEqual({ label: "TTL", value: "64" });
  });

  it("describes an IPv4 echo-request, singular hop wording at ttl=1", () => {
    const layers = describeFrame(
      frame({
        kind: "ipv4",
        srcIp: "10.0.0.1",
        dstIp: "10.0.0.2",
        ttl: 1,
        data: { kind: "icmp", message: { kind: "echo-request", id: 1, sequence: 1 } },
      }),
    );

    expect(layers[1].summary).toBe("IPv4: a packet from 10.0.0.1 to 10.0.0.2, allowed 1 more hop.");
    expect(layers[2]).toEqual({
      name: "ICMP",
      summary: "ICMP: Is anyone home? (an echo request, i.e. a ping)",
      fields: [
        { label: "Type", value: "Echo Request" },
        { label: "ID", value: "1" },
        { label: "Sequence", value: "1" },
      ],
    });
  });

  it("describes an IPv4 echo-reply", () => {
    const layers = describeFrame(
      frame({
        kind: "ipv4",
        srcIp: "10.0.0.2",
        dstIp: "10.0.0.1",
        ttl: 64,
        data: { kind: "icmp", message: { kind: "echo-reply", id: 1, sequence: 1 } },
      }),
    );

    expect(layers[2]).toMatchObject({
      name: "ICMP",
      summary: "ICMP: Yes, I'm here! (an echo reply, answering a ping)",
    });
  });

  it("describes an IPv4 time-exceeded without surfacing the embedded original packet", () => {
    const layers = describeFrame(
      frame({
        kind: "ipv4",
        srcIp: "10.0.0.3",
        dstIp: "10.0.0.1",
        ttl: 64,
        data: { kind: "icmp", message: { kind: "time-exceeded", original: { kind: "text", text: "hi" } } },
      }),
    );

    expect(layers[2]).toEqual({
      name: "ICMP",
      summary: "ICMP: This packet's TTL hit zero, so a router discarded it and reported back.",
      fields: [{ label: "Type", value: "Time Exceeded" }],
    });
  });

  it("describes an IPv4 destination-unreachable without surfacing the embedded original packet", () => {
    const layers = describeFrame(
      frame({
        kind: "ipv4",
        srcIp: "10.0.0.3",
        dstIp: "10.0.0.1",
        ttl: 64,
        data: {
          kind: "icmp",
          message: { kind: "destination-unreachable", original: { kind: "text", text: "hi" } },
        },
      }),
    );

    expect(layers[2]).toEqual({
      name: "ICMP",
      summary: "ICMP: The destination couldn't be reached, so a router sent this back.",
      fields: [{ label: "Type", value: "Destination Unreachable" }],
    });
  });

  it("labels a broadcast destination MAC in the Ethernet layer", () => {
    const layers = describeFrame(
      frame(
        { kind: "arp-request", senderMac: "aa:aa:aa:aa:aa:aa", senderIp: "10.0.0.1", targetIp: "10.0.0.2" },
        BROADCAST_MAC,
      ),
    );

    expect(layers[0].summary).toBe("Ethernet: broadcasts from aa:aa:aa:aa:aa:aa to everyone on the local wire.");
    expect(layers[0].fields).toContainEqual({
      label: "Destination MAC",
      value: `${BROADCAST_MAC} (broadcast — every device on this network)`,
    });
  });
});
