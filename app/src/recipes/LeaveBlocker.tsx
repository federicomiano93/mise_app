import { useEffect, useRef } from 'react';
import { useBlocker } from 'react-router';
import type { BlockerFunction } from 'react-router';

// The router's blocker for the hand-written ingredients line: when a move away is blocked it asks and lets the move go on or puts it back.
// A copy of the one in suppliers/invoiceImport (a feature never imports from another feature's folder).
//
// ⚠️ EVERY WAY OUT GOES THROUGH IT, not through the Back button: the browser's Back, the rail and the tab bar all navigate. The label
// screen's own Back asks for itself, before it navigates (its navigate(-1) is a POP, and the router's blocker fails silently on a POP to
// an entry it did not create). Rendered ONLY while there is something to lose, and only for recipes: a cake's label never mounts it.
export function LeaveBlocker({ shouldBlock, ask, asking }: {
  shouldBlock: BlockerFunction;
  ask: () => Promise<boolean>;
  asking: { current: boolean };
}) {
  const blocker = useBlocker(shouldBlock);
  const latestBlocker = useRef(blocker);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    latestBlocker.current = blocker;
    if (blocker.state !== 'blocked') {
      asking.current = false;
      return;
    }
    if (asking.current) return;
    asking.current = true;
    void (async () => {
      try {
        const leave = await ask();
        // The screen went away while the question was open: the router has dropped its blocker.
        if (!mounted.current) return;
        const current = latestBlocker.current;
        if (current.state !== 'blocked') return;
        if (leave) current.proceed();
        else current.reset();
      } catch (error) {
        asking.current = false;
        console.error('The leave question failed:', error);
        if (mounted.current && latestBlocker.current.state === 'blocked') latestBlocker.current.reset();
      }
    })();
  });
  return null;
}
