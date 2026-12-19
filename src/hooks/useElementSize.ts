import { type RefObject, useLayoutEffect, useState } from 'react';

/**
 * The element's current client size, kept up to date by a ResizeObserver.
 * A notification with an unchanged size keeps the same state object, so it
 * does not cause another render.
 */
export function useElementSize<T extends HTMLElement>(ref: RefObject<T>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize(prev =>
      prev.w === el.clientWidth && prev.h === el.clientHeight
        ? prev
        : { w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}
