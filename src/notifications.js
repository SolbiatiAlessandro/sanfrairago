// An HTTP response is transport evidence only, not evidence that a model woke.
export async function deliverNotification(url, payload, send = fetch) {
  let status = 'failed';
  let httpStatus = null;
  const attemptedAt = Date.now();
  try {
    const response = await send(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      // Prevent a configured endpoint from redirecting private board data elsewhere.
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    httpStatus = response.status;
    if (response.ok) status = 'http_accepted';
    await response.body?.cancel();
  } catch { /* Do not disclose endpoint URLs or responses. */ }
  return { status, httpStatus, attemptedAt };
}
