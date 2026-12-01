"use client";
import { useCallback, useEffect, useRef } from 'react';

class CancelledSearchRequest extends Error {
  constructor() { super('Search request was cancelled.'); this.name = 'CancelledSearchRequest'; }
}

export function isCancelledSearchRequest(error: unknown) {
  return error instanceof Error && error.name === 'CancelledSearchRequest';
}

/** Each query activation owns its requests, including same-query resumes. */
export function useAbortableRequest(key: string, active: boolean) {
  const pending = useRef(new Map<AbortController, object>());
  const current = useRef({ key, active, disposed: false });
  if (current.current.key !== key || current.current.active !== active) current.current = { key, active, disposed: false };
  const owner = current.current;
  const mounted = useRef<typeof owner | null>(null);
  useEffect(() => {
    mounted.current = owner;
    owner.disposed = false;
    const requests = pending.current;
    return () => {
      mounted.current = null;
      const dispose = () => {
        if (mounted.current === owner) return;
        owner.disposed = true;
        for (const [controller, requestOwner] of requests) {
          if (requestOwner !== owner) continue;
          controller.abort();
          requests.delete(controller);
        }
      };
      // Strict Mode immediately reattaches the same view. SWR shares its
      // pending promise across that replay, so preserve it if it reattaches.
      if (current.current === owner) queueMicrotask(dispose);
      else dispose();
    };
  }, [owner]);
  return useCallback(async <T,>(run: (signal: AbortSignal) => Promise<T>) => {
    // SWR can retain a fetcher after its view has changed. A replacement can
    // also start in a layout effect before the previous passive cleanup runs.
    if (!owner.active || owner.disposed || current.current !== owner) throw new CancelledSearchRequest();
    const controller = new AbortController(); pending.current.set(controller, owner);
    try {
      const result = await run(controller.signal);
      if (controller.signal.aborted) throw new CancelledSearchRequest();
      return result;
    } catch (error) {
      if (controller.signal.aborted) throw new CancelledSearchRequest();
      throw error;
    } finally { pending.current.delete(controller); }
  }, [owner]);
}
