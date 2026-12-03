import { useCallback, useEffect, useState } from "react";
import type { Frame } from "../engine/simulation";
import { useSimulation } from "./useSimulation";
import { NetworkView } from "./NetworkView";
import { TimeControls } from "./TimeControls";
import { XrayPanel } from "./XrayPanel";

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

  const [selectedPacket, setSelectedPacket] = useState<{ id: number; frame: Frame } | null>(null);

  // Snapshot of the clicked packet's Frame, captured at click time — not a
  // live lookup into `packets` by id. pause() only stops the engine's tick
  // interval; usePacketAnimation's own requestAnimationFrame loop keeps
  // advancing (and eventually prunes) any track already in flight regardless
  // of isPlaying. A live lookup would go blank the moment that track is
  // pruned — right when the user paused to keep reading it. Packet ids are
  // never reused (usePacketAnimation's nextId only increments), so a stale
  // id here can never later collide with a different dot's ring.
  const handleSelectPacket = useCallback(
    (id: number, frame: Frame) => {
      setSelectedPacket({ id, frame });
      pause();
    },
    [pause],
  );

  const handleDeselectPacket = useCallback(() => setSelectedPacket(null), []);

  // Only attached while something is actually selected, mirroring
  // usePacketAnimation's own isAnyMoving-gated rAF effect — avoids a
  // permanently-registered document listener for a rarely-used shortcut.
  // Keyed on the boolean, not on `selectedPacket` itself: clicking a
  // different packet while one is already selected replaces the object but
  // the "is something selected" state doesn't change, and this effect's job
  // (is the listener attached at all) doesn't depend on *which* packet it
  // is — keying on the object would tear down and re-add the exact same
  // listener on every reselect for no behavioral difference.
  const hasSelection = selectedPacket !== null;
  useEffect(() => {
    if (!hasSelection) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSelectedPacket(null);
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [hasSelection]);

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
      <div className="network-row">
        <NetworkView
          devices={devices}
          links={links}
          positions={positions}
          packets={packets}
          onDeviceMove={movePosition}
          selectedPacketId={selectedPacket?.id ?? null}
          onSelectPacket={handleSelectPacket}
        />
        <XrayPanel frame={selectedPacket?.frame ?? null} onClose={handleDeselectPacket} />
      </div>
    </main>
  );
}
