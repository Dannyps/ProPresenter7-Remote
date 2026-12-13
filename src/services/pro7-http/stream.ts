/**
 * Reader for ProPresenter's chunked JSON streams (POST /v1/status/updates and
 * GET ...?chunked=true). The body is a sequence of JSON documents, each
 * followed by a blank line (CRLF CRLF). Network chunks do not line up with
 * documents, so the reader buffers until it sees a separator.
 */

const SEPARATOR = /\r?\n\r?\n/;

/** Split a text buffer into complete documents plus the incomplete remainder. */
export function splitFrames(buffer: string): { frames: string[]; rest: string } {
  const parts = buffer.split(SEPARATOR);
  const rest = parts.pop() ?? "";
  return { frames: parts.map((p) => p.trim()).filter((p) => p.length > 0), rest };
}

/** Yield each parsed JSON document from a chunked body. Malformed frames are reported and skipped. */
export async function* readJsonStream(
  body: ReadableStream<Uint8Array>,
  onBadFrame: (frame: string, error: unknown) => void = (frame, error) =>
    console.warn("Skipping malformed stream frame", frame.slice(0, 200), error),
): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { frames, rest } = splitFrames(buffer);
      buffer = rest;
      for (const frame of frames) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(frame);
        } catch (err) {
          onBadFrame(frame, err);
          continue;
        }
        yield parsed;
      }
    }
    // A final document without a trailing separator still counts.
    buffer += decoder.decode();
    const tail = buffer.trim();
    if (tail) {
      try {
        yield JSON.parse(tail);
      } catch (err) {
        onBadFrame(tail, err);
      }
    }
  } finally {
    reader.releaseLock();
  }
}
