export async function waitForBackend(base, signal) {
  const deadline = AbortSignal.timeout(75000);
  const limit = AbortSignal.any([signal, deadline]);
  while (!limit.aborted) {
    try {
      const response = await fetch(`${base}/api/health`, {
        signal: limit, cache: 'no-store',
      });
      if (response.ok && (await response.json()).status === 'ok') return;
    } catch {
      // Render's wake-up responses can be unreadable across origins.
      if (limit.aborted) break;
    }
    await new Promise(resolve => {
      const done = () => {
        clearTimeout(timer);
        limit.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, 5000);
      limit.addEventListener('abort', done, { once: true });
    });
  }
  signal.throwIfAborted();
  throw new Error('Research server unavailable after 75 seconds. Please try again later.');
}

// The FastAPI stream sends one JSON data line per event.
export async function* researchEvents(url, token, signal) {
  const response = await fetch(url, {
    signal, headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
  });
  if (!response.ok) throw new Error(`Research stream failed (${response.status})`);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error('Research stream ended before completion.');
      const lines = (pending + value).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (line.startsWith('data:')) yield JSON.parse(line.slice(5));
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
