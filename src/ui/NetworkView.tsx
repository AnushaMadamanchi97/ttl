import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Device } from "../engine/topology";
import type { Frame } from "../engine/simulation";
import { DeviceNode } from "./DeviceNode";
import { LinkLine } from "./LinkLine";
import { PacketDot } from "./PacketDot";
import { CANVAS_SIZE, clampToBounds, linkEndpoints, type Point } from "./geometry";
import { DEVICE_SIZES } from "./deviceVisuals";
import type { DeviceLink } from "./useSimulation";
import type { PacketView } from "./usePacketAnimation";
import "./NetworkView.css";

interface NetworkViewProps {
  devices: Device[];
  links: DeviceLink[];
  positions: Map<string, Point>;
  packets: PacketView[];
  onDeviceMove: (deviceId: string, point: Point) => void;
  selectedPacketId: number | null;
  onSelectPacket: (id: number, frame: Frame) => void;
}

// Converts a pointer's screen (client) coordinates into the <svg>'s own
// user-space coordinates, which is what `positions` and the rest of
// geometry.ts are expressed in. This is needed because the SVG is
// CSS-scaled (width: 100%, max-width: 700px) rather than rendered 1:1 with
// its viewBox — at any other scale, raw clientX/clientY deltas would move
// the device faster or slower than the cursor actually moves.
function toSvgPoint(svg: SVGSVGElement, clientX: number, clientY: number): Point {
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: clientX, y: clientY };
  const screenPoint = svg.createSVGPoint();
  screenPoint.x = clientX;
  screenPoint.y = clientY;
  const svgPoint = screenPoint.matrixTransform(ctm.inverse());
  return { x: svgPoint.x, y: svgPoint.y };
}

export function NetworkView({
  devices,
  links,
  positions,
  packets,
  onDeviceMove,
  selectedPacketId,
  onSelectPacket,
}: NetworkViewProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Written once per drag (pointerdown) and read on every pointermove, but
  // never itself drives what's rendered — only the derived, clamped
  // position passed to onDeviceMove does. A ref avoids scheduling a
  // pointless extra re-render on every pointerdown.
  const dragOffsetRef = useRef<Point>({ x: 0, y: 0 });

  return (
    <svg
      className="network-view"
      viewBox={`0 0 ${CANVAS_SIZE.width} ${CANVAS_SIZE.height}`}
      role="img"
      aria-label="Network diagram"
    >
      <g className="links">
        {links.map((link) => {
          const from = positions.get(link.a.id);
          const to = positions.get(link.b.id);
          if (!from || !to) {
            return null;
          }
          const endpoints = linkEndpoints(
            from,
            DEVICE_SIZES[link.a.type],
            to,
            DEVICE_SIZES[link.b.type],
          );
          return <LinkLine key={`${link.a.id}-${link.b.id}`} from={endpoints.from} to={endpoints.to} />;
        })}
      </g>
      <g className="devices">
        {devices.map((device) => {
          const position = positions.get(device.id);
          if (!position) {
            return null;
          }

          const handlePointerDown = (event: ReactPointerEvent<SVGGElement>) => {
            // Only the primary (left) mouse button starts a drag; a
            // right-click or other button shouldn't hijack the pointer.
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const svg = event.currentTarget.ownerSVGElement;
            if (!svg) return;
            const pointer = toSvgPoint(svg, event.clientX, event.clientY);
            // Store click-to-center offset so the device doesn't jump to
            // re-center under the cursor; the point grabbed stays fixed
            // under the pointer for the rest of the drag.
            dragOffsetRef.current = { x: position.x - pointer.x, y: position.y - pointer.y };
            setDraggingId(device.id);
          };

          const handlePointerMove = (event: ReactPointerEvent<SVGGElement>) => {
            // pointermove also fires on ordinary hover (no button held,
            // no capture). Without this guard, moving the mouse across a
            // device would silently drag it.
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const svg = event.currentTarget.ownerSVGElement;
            if (!svg) return;
            const pointer = toSvgPoint(svg, event.clientX, event.clientY);
            const next = {
              x: pointer.x + dragOffsetRef.current.x,
              y: pointer.y + dragOffsetRef.current.y,
            };
            onDeviceMove(device.id, clampToBounds(next, DEVICE_SIZES[device.type], CANVAS_SIZE));
          };

          const handlePointerUp = (event: ReactPointerEvent<SVGGElement>) => {
            event.currentTarget.releasePointerCapture(event.pointerId);
            setDraggingId(null);
          };

          return (
            <DeviceNode
              key={device.id}
              device={device}
              position={position}
              isDragging={draggingId === device.id}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
            />
          );
        })}
      </g>
      <g className="packets">
        {packets.map((packet) => (
          <PacketDot
            key={packet.id}
            point={packet.point}
            kind={packet.kind}
            dropped={packet.dropped}
            selected={selectedPacketId === packet.id}
            onClick={() => onSelectPacket(packet.id, packet.frame)}
          />
        ))}
      </g>
    </svg>
  );
}
