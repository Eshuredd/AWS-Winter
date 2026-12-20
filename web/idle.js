// One visitor at a time can send traffic (the ingest lock). A run left open with nobody at the screen would keep
// the lock until its 20-minute cap, so after a minute without input the page warns, then pauses sending; AWS frees
// the lock 30 s after the last send. Any pointer, key, wheel or scroll input counts as someone being there.
export const IDLE_MS = 60_000, GRACE_MS = 30_000;

/** toast: element with [data-left] (seconds) and a [data-keep] button. active(): is this page sending? pause(): stop. */
export function idleGuard(toast, { active, pause }) {
  let last = Date.now();
  const left = toast.querySelector("[data-left]");
  const bump = () => { last = Date.now(); if (!toast.hidden) toast.hidden = true; };
  for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"]) addEventListener(type, bump, { passive: true });
  toast.querySelector("[data-keep]").addEventListener("click", bump);
  setInterval(() => {
    if (!active()) { last = Date.now(); toast.hidden = true; return; }
    const idle = Date.now() - last;
    if (idle >= IDLE_MS + GRACE_MS) { toast.hidden = true; last = Date.now(); pause(); }
    else if (idle >= IDLE_MS) { left.textContent = Math.ceil((IDLE_MS + GRACE_MS - idle) / 1000); toast.hidden = false; }
  }, 1000);
}
