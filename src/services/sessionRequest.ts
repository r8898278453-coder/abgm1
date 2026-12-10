import {featureSessionRevision} from './featureSession';
import {API_BASE_URL} from '../config/apiConfig';
import {sessionTransport,storedSessionToken} from './sessionTransport';

export async function sessionRequest(path: string, options: RequestInit = {}): Promise<Response> {
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\u0000-\u0020]/.test(path)) {
    throw new Error('Only local API paths are allowed');
  }

  const transport = sessionTransport(),revision=featureSessionRevision();
  const headers = new Headers(options.headers);
  for (const [name, value] of Object.entries(transport.headers)) {
    if (value !== undefined) headers.set(name, value);
  }

  const response = await fetch(API_BASE_URL + path, {
    ...options,
    credentials: options.credentials ?? transport.credentials,
    headers,
  });
  if (transport.identity !== storedSessionToken() || revision!==featureSessionRevision() || options.signal?.aborted) throw new Error('Session changed during request');
  return response;
}
