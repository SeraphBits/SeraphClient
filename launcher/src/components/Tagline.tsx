import { useEffect, useState } from "react";
import taglines from "../data/taglines.json";

const INTERVAL_MS = 2 * 60 * 1000; // a new line every 2 minutes

const pickDifferent = (prev: number) => {
  if (taglines.length < 2) return 0;
  let next = prev;
  while (next === prev) next = Math.floor(Math.random() * taglines.length);
  return next;
};

export function Tagline() {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * taglines.length));

  useEffect(() => {
    const timer = setInterval(() => setIndex(pickDifferent), INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  // Changing the key replays the fade-in animation for each new line.
  return <p key={index} className="tagline fade-swap">{taglines[index]}</p>;
}
