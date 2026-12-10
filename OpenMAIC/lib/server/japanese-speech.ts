/** The local teaching engine is an operator-owned loopback service. */
export function japaneseSpeechBaseUrl(): string | undefined {
  const value = process.env.JAPANESE_SPEECH_URL?.trim();
  if (!value) return undefined;
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('JAPANESE_SPEECH_URL must be a loopback HTTP URL');
  return url.href.replace(/\/+$/, '');
}
