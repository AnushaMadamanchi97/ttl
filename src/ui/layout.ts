import type { Device } from "../engine/topology";
import type { Point } from "./geometry";

// Hard-coded, by creation order (PC-A, PC-B, Switch-1, Router-1, PC-C) —
// there's no layout algorithm yet, just fixed spots on a 700x400 canvas.
const COORDINATES: Point[] = [
  { x: 100, y: 100 },
  { x: 100, y: 250 },
  { x: 260, y: 175 },
  { x: 420, y: 175 },
  { x: 580, y: 175 },
];

export function createDemoLayout(devices: Device[]): Map<string, Point> {
  const positions = new Map<string, Point>();
  devices.forEach((device, index) => {
    const point = COORDINATES[index];
    if (point) {
      positions.set(device.id, point);
    }
  });
  return positions;
}
