export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export async function api<T = any>(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
): Promise<T> {
  const response = await fetch('/api/' + path, {
    method,
    cache: 'no-store',
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const data = (await response
    .json()
    .catch(() => ({ error: 'Could not reach the server. Please try again.' }))) as any
  if (!response.ok || data.error) throw new ApiError(data.error || 'Please try again.', response.status)
  return data as T
}
