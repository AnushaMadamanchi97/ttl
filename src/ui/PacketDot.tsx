import type { Point } from "./geometry";
import type { PacketKind } from "./packetColors";

interface PacketDotProps {
  point: Point;
  kind: PacketKind;
  dropped: boolean;
  selected: boolean;
  onClick: () => void;
}

export function PacketDot({ point, kind, dropped, selected, onClick }: PacketDotProps) {
  return (
    <g className="packet-dot-group" onClick={onClick}>
      {/* Invisible, larger than the visible dot, so a fast-moving r=7
          circle stays easy to click. fill: transparent (not "none") so it
          still receives pointer events. */}
      <circle className="packet-dot-hit-area" cx={point.x} cy={point.y} r={14} />
      {selected && <circle className="packet-dot-ring" cx={point.x} cy={point.y} r={11} />}
      <circle
        className={`packet-dot packet-${kind}${dropped ? " packet-dot-dropped" : ""}`}
        cx={point.x}
        cy={point.y}
        r={7}
      />
    </g>
  );
}
