// The speech engine may not send headers until it has rendered the entire recording.
export function ttsRequestTimeoutMs(longForm = false) {
  const configured = Number(process.env.TTS_REQUEST_TIMEOUT_MS);
  return Number.isSafeInteger(configured) && configured > 0 && configured <= 2_147_483_647
    ? configured
    : longForm
      ? 600_000
      : 60_000;
}
