import { useSimulation } from "./useSimulation";
import { NetworkView } from "./NetworkView";
import { TimeControls } from "./TimeControls";

export function App() {
  const {
    devices,
    links,
    positions,
    packets,
    isPlaying,
    speed,
    play,
    pause,
    step,
    setSpeed,
    pingPcCFromPcA,
    movePosition,
  } = useSimulation();

  return (
    <main>
      <h1>TTL: Time To Learn</h1>
      <div className="controls-row">
        <TimeControls
          isPlaying={isPlaying}
          speed={speed}
          onPlay={play}
          onPause={pause}
          onStep={step}
          onSpeedChange={setSpeed}
        />
        <button type="button" onClick={pingPcCFromPcA}>
          Ping PC-C from PC-A
        </button>
      </div>
      <NetworkView
        devices={devices}
        links={links}
        positions={positions}
        packets={packets}
        onDeviceMove={movePosition}
      />
    </main>
  );
}
