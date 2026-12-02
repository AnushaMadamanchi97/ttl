import type { Speed } from "./speed";
import "./TimeControls.css";

interface TimeControlsProps {
  isPlaying: boolean;
  speed: Speed;
  onPlay: () => void;
  onPause: () => void;
  onStep: () => void;
  onSpeedChange: (speed: Speed) => void;
}

export function TimeControls({ isPlaying, speed, onPlay, onPause, onStep, onSpeedChange }: TimeControlsProps) {
  return (
    <div className="time-controls">
      <button type="button" onClick={onPlay} disabled={isPlaying}>
        Play
      </button>
      <button type="button" onClick={onPause} disabled={!isPlaying}>
        Pause
      </button>
      {/* Disabled while playing: "advance exactly one hop" only makes sense
          when autoplay isn't already advancing ticks on its own. */}
      <button type="button" onClick={onStep} disabled={isPlaying}>
        Step
      </button>
      <label>
        Speed{" "}
        <select value={speed} onChange={(event) => onSpeedChange(event.target.value as Speed)}>
          <option value="slow">Slow</option>
          <option value="normal">Normal</option>
          <option value="fast">Fast</option>
        </select>
      </label>
    </div>
  );
}
