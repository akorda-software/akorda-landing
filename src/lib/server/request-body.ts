/** Enforce the limit on streamed bytes, including requests without Content-Length. */
export async function boundedBody(request: Request, limit: number): Promise<Response | null> {
  const reader = request.body?.getReader();
  if (!reader) return new Response(null, { headers: request.headers });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Response(Buffer.concat(chunks), { headers: request.headers });
}
