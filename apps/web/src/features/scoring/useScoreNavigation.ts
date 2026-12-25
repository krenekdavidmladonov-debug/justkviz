import { useCallback, useEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';

export function useScoreNavigation(leaveMessage: string) {
  const [hasDirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  // A second click can arrive before React has rendered the disabled controls.
  const pendingWrite = useRef(false);
  const onPending = useCallback((value: boolean) => {
    pendingWrite.current = value;
    setPending(value);
  }, []);
  const blocker = useBlocker(hasDirty || pending);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (!pendingWrite.current && window.confirm(leaveMessage)) blocker.proceed();
    else blocker.reset();
  }, [blocker, leaveMessage]);
  useEffect(() => {
    if (!hasDirty && !pending) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasDirty, pending]);

  function confirmRoundChange() {
    if (pendingWrite.current || (hasDirty && !window.confirm('Změnit kolo a zahodit neuložené body?'))) return false;
    setDirty(false);
    return true;
  }
  return { hasDirty, setDirty, pending, pendingWrite, onPending, confirmRoundChange };
}
