import type { DeviceType } from "../engine/topology";
import type { Size } from "./geometry";

export const DEVICE_SIZES: Record<DeviceType, Size> = {
  computer: { width: 70, height: 50 },
  switch: { width: 90, height: 40 },
  router: { width: 70, height: 70 },
};
