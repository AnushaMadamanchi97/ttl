import type { Point } from "./geometry";
import type { PacketKind } from "./packetColors";

interface PacketDotProps {
  point: Point;
  kind: PacketKind;
  dropped: boolean;
}

export function PacketDot({ point, kind, dropped }: PacketDotProps) {
  return (
    <circle
      className={`packet-dot packet-${kind}${dropped ? " packet-dot-dropped" : ""}`}
      cx={point.x}
      cy={point.y}
      r={7}
    />
  );
}
