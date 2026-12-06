// Shared quotas use Google's server time, never the PC's adjustable wall clock.
export function createOcrClock(readServerTime, { monotonic = () => performance.now(), ttl = 300000, timeoutMs = 8000 } = {}) {
  let anchor, pending;
  const now = () => {
    if (!anchor) throw new Error('무료 사용량 시간을 확인하지 못했습니다.');
    return anchor.server + Math.max(0, monotonic() - anchor.local);
  };
  return {
    now,
    async sync() {
      if (anchor && monotonic() - anchor.local < ttl) return now();
      if (!pending) pending = (async () => {
        let timer;
        const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('서버 시간 연결이 지연됩니다.')), timeoutMs); });
        let server;
        try { server = await Promise.race([Promise.resolve().then(readServerTime), timeout]); }
        finally { clearTimeout(timer); }
        if (!Number.isFinite(server) || server < 1577836800000) throw new Error('무료 사용량 시간을 확인하지 못했습니다.');
        anchor = { server, local: monotonic() };
      })().finally(() => { pending = null; });
      await pending;
      return now();
    }
  };
}

export async function waitForOcrWork(work, signal) {
  signal.throwIfAborted();
  let abort;
  const cancelled = new Promise((_, reject) => { abort = () => reject(signal.reason); signal.addEventListener('abort', abort, { once: true }); });
  try { return await Promise.race([Promise.resolve().then(work), cancelled]); }
  finally { signal.removeEventListener('abort', abort); }
}
