"use client";

import { useEffect, useRef } from "react";

/**
 * Brings the end of the Thread into view once, when the screen opens (M2-63). A chat is read from
 * its newest message, which sits at the bottom just above the box. Once and not on every render, so
 * a reader who has scrolled up to an older card is not pulled back down when a card is removed.
 */
export function ScrollToEnd() {
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, []);

  return <div ref={end} aria-hidden />;
}
