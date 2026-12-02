import type { Device } from "../engine/topology";
import { DeviceNode } from "./DeviceNode";
import { LinkLine } from "./LinkLine";
import { PacketDot } from "./PacketDot";
import { linkEndpoints, type Point } from "./geometry";
import { DEVICE_SIZES } from "./deviceVisuals";
import type { DeviceLink } from "./useSimulation";
import type { PacketView } from "./usePacketAnimation";
import "./NetworkView.css";

interface NetworkViewProps {
  devices: Device[];
  links: DeviceLink[];
  positions: Map<string, Point>;
  packets: PacketView[];
}

export function NetworkView({ devices, links, positions, packets }: NetworkViewProps) {
  return (
    <svg className="network-view" viewBox="0 0 700 400" role="img" aria-label="Network diagram">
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
          return <DeviceNode key={device.id} device={device} position={position} />;
        })}
      </g>
      <g className="packets">
        {packets.map((packet) => (
          <PacketDot key={packet.id} point={packet.point} kind={packet.kind} dropped={packet.dropped} />
        ))}
      </g>
    </svg>
  );
}
