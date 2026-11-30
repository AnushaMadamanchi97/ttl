import type { Device } from "../engine/topology";
import type { Point } from "./geometry";
import { DEVICE_SIZES } from "./deviceVisuals";

interface DeviceNodeProps {
  device: Device;
  position: Point;
}

export function DeviceNode({ device, position }: DeviceNodeProps) {
  const { width, height } = DEVICE_SIZES[device.type];
  const ip = device.type === "computer" ? device.interfaces[0]?.ip : undefined;

  return (
    <g
      className={`device device-${device.type}`}
      transform={`translate(${position.x}, ${position.y})`}
    >
      {device.type === "router" ? (
        <polygon
          className="device-shape"
          points={`0,${-height / 2} ${width / 2},0 0,${height / 2} ${-width / 2},0`}
        />
      ) : (
        <rect
          className="device-shape"
          x={-width / 2}
          y={-height / 2}
          width={width}
          height={height}
          rx={device.type === "switch" ? 8 : 4}
        />
      )}
      <text className="device-label" y={height / 2 + 16}>
        {device.name}
      </text>
      {ip && (
        <text className="device-ip" y={height / 2 + 32}>
          {ip}
        </text>
      )}
    </g>
  );
}
