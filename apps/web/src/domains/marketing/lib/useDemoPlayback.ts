import { useEffect, useRef, useState } from 'react';
import { useInView } from './useInView';

const reducedMotion = '(prefers-reduced-motion: reduce)';

export function useDemoPlayback(
  count: number,
  duration: number,
  staticIndex: number,
) {
  const { ref, inView } = useInView(false);
  const [reduced, setReduced] = useState(() =>
    Boolean(window.matchMedia?.(reducedMotion).matches),
  );
  const [selection, setSelection] = useState({
    index: reduced ? staticIndex : 0,
    manual: false,
  });
  const { index } = selection;
  const [playing, setPlaying] = useState(!reduced);
  const [visible, setVisible] = useState(!document.hidden);
  const remaining = useRef(duration);

  useEffect(() => {
    const media = window.matchMedia?.(reducedMotion);
    const onPreference = () => {
      if (!media) return;
      setReduced(media.matches);
      if (media.matches) {
        setPlaying(false);
        setSelection({ index: staticIndex, manual: false });
      }
    };
    const onVisibility = () => setVisible(!document.hidden);
    media?.addEventListener?.('change', onPreference);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      media?.removeEventListener?.('change', onPreference);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [staticIndex]);

  useEffect(() => {
    remaining.current = duration;
  }, [index, duration]);

  const running = playing && inView && visible && !reduced;
  useEffect(() => {
    if (!running) return;
    const start = performance.now();
    const timer = window.setTimeout(() => {
      setSelection((current) => ({
        index: (current.index + 1) % count,
        manual: false,
      }));
    }, remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(
        0,
        remaining.current - (performance.now() - start),
      );
    };
  }, [index, running, count]);

  function select(next: number) {
    setPlaying(false);
    setSelection({ index: next, manual: true });
  }

  return {
    ref,
    inView,
    selection,
    select,
    playing,
    setPlaying,
    reduced,
    running,
  };
}
