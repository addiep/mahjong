/**
 * Todo L8 -- which table layout to use. The browser cannot tell a laptop from
 * a desktop, but window size is what matters. Windows narrower than 1600px or
 * shorter than 900px get the compact table; anything bigger keeps the full
 * layout. Phones (720px and below) keep their own stacked layout.
 */

import { useEffect, useState } from 'react';

const QUERY =
  '(min-width: 721px) and (max-width: 1599px), (min-width: 721px) and (max-height: 899px)';

export function useCompactLayout(): boolean {
  const [compact, setCompact] = useState(() => window.matchMedia(QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(QUERY);
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return compact;
}
