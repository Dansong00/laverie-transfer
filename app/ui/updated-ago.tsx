"use client";

import { useLayoutEffect, useState } from "react";
import type { Locale } from "../../i18n";
import { elapsedUpdatedSeconds, updatedAgoDelay, updatedAgoLabel } from "./relative-time";

export function UpdatedAgo({ locale, updatedAt }: { locale: Locale; updatedAt: number }) {
  const [seconds, setSeconds] = useState(0);
  useLayoutEffect(() => {
    let timer = 0;
    const tick = () => {
      const next = elapsedUpdatedSeconds(updatedAt, Date.now());
      setSeconds(next);
      timer = window.setTimeout(tick, updatedAgoDelay(next));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [updatedAt]);
  return <span className="updated">{updatedAgoLabel(locale, seconds)}</span>;
}
