import { BROADCAST_MAC, type Frame, type IcmpPayload, type Ipv4Payload } from "../engine/simulation";

export interface Field {
  label: string;
  value: string;
}

export interface Layer {
  name: string;
  summary: string;
  fields: Field[];
}

// Breaks a captured Frame into its layers, outermost (Ethernet) first.
// Mirrors classifyFrame's exhaustive, no-default switch style in
// packetColors.ts one level deeper (also switching on payload.data.kind and
// message.kind), so TypeScript keeps flagging a missing case here if the
// engine ever adds a new FramePayload/Ipv4Data/IcmpMessage variant.
export function describeFrame(frame: Frame): Layer[] {
  return [ethernetLayer(frame), ...payloadLayers(frame)];
}

function ethernetLayer(frame: Frame): Layer {
  const isBroadcast = frame.dstMac === BROADCAST_MAC;
  return {
    name: "Ethernet",
    summary: isBroadcast
      ? `Ethernet: broadcasts from ${frame.srcMac} to everyone on the local wire.`
      : `Ethernet: carries this frame from ${frame.srcMac} to ${frame.dstMac} on the local wire.`,
    fields: [
      { label: "Source MAC", value: frame.srcMac },
      {
        label: "Destination MAC",
        value: isBroadcast
          ? `${frame.dstMac} (broadcast — every device on this network)`
          : frame.dstMac,
      },
    ],
  };
}

function payloadLayers(frame: Frame): Layer[] {
  const payload = frame.payload;
  switch (payload.kind) {
    case "arp-request":
      return [
        {
          name: "ARP",
          summary: `ARP: Who has ${payload.targetIp}? Tell ${payload.senderIp}.`,
          fields: [
            { label: "Operation", value: "Request" },
            { label: "Sender MAC", value: payload.senderMac },
            { label: "Sender IP", value: payload.senderIp },
            { label: "Target IP", value: payload.targetIp },
            // The request payload never carries a target MAC — that's the
            // unknown this exchange exists to resolve.
            { label: "Target MAC", value: "? (unknown — that's what this request asks for)" },
          ],
        },
      ];
    case "arp-reply":
      return [
        {
          name: "ARP",
          summary: `ARP: ${payload.senderIp} is at ${payload.senderMac}.`,
          fields: [
            { label: "Operation", value: "Reply" },
            { label: "Sender MAC", value: payload.senderMac },
            { label: "Sender IP", value: payload.senderIp },
            // The original requester's address isn't part of the reply
            // payload — it rides on the outer frame's destination MAC.
            { label: "Delivered to (MAC)", value: frame.dstMac },
          ],
        },
      ];
    case "text":
      return [textLayer(payload.text)];
    case "ipv4":
      return [ipv4Layer(payload), ...ipv4DataLayer(payload)];
  }
}

function ipv4Layer(payload: Ipv4Payload): Layer {
  return {
    name: "IPv4",
    summary: `IPv4: a packet from ${payload.srcIp} to ${payload.dstIp}, allowed ${payload.ttl} more hop${payload.ttl === 1 ? "" : "s"}.`,
    fields: [
      { label: "Source IP", value: payload.srcIp },
      { label: "Destination IP", value: payload.dstIp },
      { label: "TTL", value: String(payload.ttl) },
    ],
  };
}

function ipv4DataLayer(payload: Ipv4Payload): Layer[] {
  const data = payload.data;
  switch (data.kind) {
    case "text":
      return [textLayer(data.text)];
    case "icmp":
      return [icmpLayer(data)];
  }
}

function textLayer(text: string): Layer {
  return {
    name: "Data",
    summary: `Data: a plain text message — "${text}".`,
    fields: [{ label: "Text", value: text }],
  };
}

function icmpLayer(payload: IcmpPayload): Layer {
  const message = payload.message;
  switch (message.kind) {
    case "echo-request":
      return {
        name: "ICMP",
        summary: "ICMP: Is anyone home? (an echo request, i.e. a ping)",
        fields: [
          { label: "Type", value: "Echo Request" },
          { label: "ID", value: String(message.id) },
          { label: "Sequence", value: String(message.sequence) },
        ],
      };
    case "echo-reply":
      return {
        name: "ICMP",
        summary: "ICMP: Yes, I'm here! (an echo reply, answering a ping)",
        fields: [
          { label: "Type", value: "Echo Reply" },
          { label: "ID", value: String(message.id) },
          { label: "Sequence", value: String(message.sequence) },
        ],
      };
    case "time-exceeded":
      return {
        name: "ICMP",
        summary: "ICMP: This packet's TTL hit zero, so a router discarded it and reported back.",
        fields: [{ label: "Type", value: "Time Exceeded" }],
      };
    case "destination-unreachable":
      return {
        name: "ICMP",
        summary: "ICMP: The destination couldn't be reached, so a router sent this back.",
        fields: [{ label: "Type", value: "Destination Unreachable" }],
      };
  }
}
