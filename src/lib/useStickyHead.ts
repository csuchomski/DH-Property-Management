// A page header that stays pinned while you scroll (under the staff top bar), switching to a compact
// "stuck" style once it's pinned so the name stays visible without taking much room.
import { useEffect, useState } from "react";

export function useStickyHead() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!el || typeof IntersectionObserver === "undefined") return;
    // Pinned one pixel above its resting line, so "partly hidden" means "stuck".
    const top = parseFloat(getComputedStyle(el).top) || 0;
    const io = new IntersectionObserver(([e]) => setStuck(e.intersectionRatio < 1 && e.boundingClientRect.top <= top + 1), {
      threshold: [1],
      rootMargin: `${-(Math.max(0, top) + 1)}px 0px 0px 0px`,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [el]);
  return { ref: setEl, className: `page-head sticky-head${stuck ? " stuck" : ""}` };
}
