import type { Point } from "./geometry";

interface LinkLineProps {
  from: Point;
  to: Point;
}

export function LinkLine({ from, to }: LinkLineProps) {
  return <line className="link-line" x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
}
