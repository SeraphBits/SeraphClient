import type { CSSProperties } from "react";
import steve from "../assets/steve-head.png";

/** Draws a player's face (and hat layer) straight from their skin texture; Steve if signed out. */
export function PlayerHead({ skinUrl, size = 40 }: { skinUrl?: string | null; size?: number }) {
  const scale = size / 8;
  const layer = (x: number): CSSProperties => ({
    position: "absolute", inset: 0,
    backgroundImage: `url("${skinUrl}")`,
    backgroundSize: `${64 * scale}px auto`,
    backgroundPosition: `-${x * scale}px -${8 * scale}px`,
    imageRendering: "pixelated",
  });
  return (
    <span className="head" style={{ width: size, height: size }}>
      {skinUrl
        ? (<><span style={layer(8)} /><span style={layer(40)} /></>)
        : <img src={steve} width={size} height={size} alt="" style={{ imageRendering: "pixelated", display: "block" }} />}
    </span>
  );
}
