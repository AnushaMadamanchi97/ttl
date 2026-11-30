export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface LinkEndpoints {
  from: Point;
  to: Point;
}

// Draws the line between two device boxes from edge to edge instead of
// center to center, so it doesn't run under either shape.
export function linkEndpoints(
  fromCenter: Point,
  fromSize: Size,
  toCenter: Point,
  toSize: Size,
): LinkEndpoints {
  return {
    from: pointOnRectTowards(fromCenter, fromSize, toCenter),
    to: pointOnRectTowards(toCenter, toSize, fromCenter),
  };
}

// Where the ray from `center` to `towards` exits `center`'s box: scale the
// direction vector down until it just touches whichever edge (vertical or
// horizontal) it would cross first.
function pointOnRectTowards(center: Point, size: Size, towards: Point): Point {
  const dx = towards.x - center.x;
  const dy = towards.y - center.y;
  if (dx === 0 && dy === 0) {
    return center;
  }

  const halfWidth = size.width / 2;
  const halfHeight = size.height / 2;
  const scale = 1 / Math.max(Math.abs(dx) / halfWidth, Math.abs(dy) / halfHeight);

  return { x: center.x + dx * scale, y: center.y + dy * scale };
}
