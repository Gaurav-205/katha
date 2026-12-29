import { useEffect, useRef, useState } from 'react';

/** True once the element is within one screen of being visible, for parts that are slow to download. */
export function useNearScreen<T extends Element>() {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const watcher = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        setNear(true);
        watcher.disconnect();
      },
      { rootMargin: '100% 0px' },
    );
    watcher.observe(ref.current!);
    return () => watcher.disconnect();
  }, []);
  return [ref, near] as const;
}
