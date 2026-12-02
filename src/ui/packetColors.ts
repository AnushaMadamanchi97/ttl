import type { Frame } from "../engine/simulation";

export type PacketKind = "arp" | "text" | "icmp";

export function classifyFrame(frame: Frame): PacketKind {
  switch (frame.payload.kind) {
    case "arp-request":
    case "arp-reply":
      return "arp";
    case "text":
      return "text";
    case "ipv4":
      return frame.payload.data.kind === "icmp" ? "icmp" : "text";
  }
}
