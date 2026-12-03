import type { Frame } from "../engine/simulation";
import { describeFrame } from "./xray";
import "./XrayPanel.css";

interface XrayPanelProps {
  frame: Frame | null;
  onClose: () => void;
}

export function XrayPanel({ frame, onClose }: XrayPanelProps) {
  if (!frame) {
    return (
      <aside className="xray-panel xray-panel-empty" aria-label="Packet X-ray">
        <p>Click a packet to X-ray it.</p>
      </aside>
    );
  }

  const layers = describeFrame(frame);

  return (
    <aside className="xray-panel" aria-label="Packet X-ray">
      <div className="xray-panel-header">
        <h2>Packet X-ray</h2>
        <button type="button" className="xray-panel-close" onClick={onClose} aria-label="Close packet X-ray">
          ×
        </button>
      </div>
      {layers.map((layer, index) => (
        <section className="xray-layer" key={`${layer.name}-${index}`}>
          <h3>{layer.name}</h3>
          <p className="xray-layer-summary">{layer.summary}</p>
          <dl className="xray-layer-fields">
            {layer.fields.map((field) => (
              <div className="xray-field" key={field.label}>
                <dt>{field.label}</dt>
                <dd>{field.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </aside>
  );
}
