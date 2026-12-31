/**
 * Liest Form-Requests mit einer harten Grenze auf den tatsaechlich
 * eingehenden Bytes. Der Content-Length-Check ist nur ein schneller
 * Vorabpfad; die Stream-Grenze greift auch ohne Header und bei chunked
 * Transfer-Encoding.
 */

export class RequestBodyTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`REQUEST_BODY_TOO_LARGE:${maxBytes}`);
    this.name = 'RequestBodyTooLargeError';
  }
}

export function isRequestBodyTooLargeError(error: unknown): error is RequestBodyTooLargeError {
  return error instanceof RequestBodyTooLargeError;
}

/** Der Inhalt als Antwort, deren Lesen an der Grenze abbricht. */
function boundedBody(req: Request, maxBytes: number): Response {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError('maxBytes muss eine nichtnegative sichere Ganzzahl sein.');
  }

  const declaredLength = req.headers.get('content-length');
  if (declaredLength !== null && /^\d+$/.test(declaredLength.trim())) {
    const parsed = Number(declaredLength);
    if (Number.isSafeInteger(parsed) && parsed > maxBytes) {
      throw new RequestBodyTooLargeError(maxBytes);
    }
  }

  let total = 0;
  const limit = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > maxBytes) throw new RequestBodyTooLargeError(maxBytes);
      controller.enqueue(chunk);
    },
  });
  const contentType = req.headers.get('content-type');
  return new Response(req.body?.pipeThrough(limit), {
    headers: contentType ? { 'content-type': contentType } : {},
  });
}

export async function readRequestBodyBounded(req: Request, maxBytes: number): Promise<ArrayBuffer> {
  return await boundedBody(req, maxBytes).arrayBuffer();
}

export async function readRequestTextBounded(req: Request, maxBytes: number): Promise<string> {
  return new TextDecoder().decode(await readRequestBodyBounded(req, maxBytes));
}

// Ohne Umweg über einen eigenen Puffer: Jede weitere Kopie hielte den Prozess je 25 MB rund 20 ms an.
export async function parseFormDataBounded(req: Request, maxBytes: number): Promise<FormData> {
  return await boundedBody(req, maxBytes).formData();
}
