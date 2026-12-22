// Web Audio resamples the service's recording to the test sample rate. Providers
// may return stereo audio even for one speaker.
export async function decodeMono(context: BaseAudioContext, blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const source = await context.decodeAudioData(await blob.arrayBuffer());
  signal.throwIfAborted();
  if (!source.length || !source.numberOfChannels || source.sampleRate !== context.sampleRate)
    throw new Error('Invalid listening audio');
  if (source.numberOfChannels === 1) return source;
  const mono = context.createBuffer(1, source.length, context.sampleRate);
  const output = mono.getChannelData(0);
  for (let i = 0; i < source.numberOfChannels; i++) {
    const channel = source.getChannelData(i);
    for (let j = 0; j < source.length; j++) output[j] += channel[j] / source.numberOfChannels;
  }
  return mono;
}

export function joinMono(
  context: BaseAudioContext,
  parts: AudioBuffer[],
  pause: number | ((index: number) => number),
) {
  if (!parts.length) throw new Error('Empty listening audio');
  if (parts.length === 1) return parts[0];
  const gaps = parts.map((_, i) =>
    i === 0 ? 0 : Math.round(context.sampleRate * (typeof pause === 'number' ? pause : pause(i))),
  );
  const size = parts.reduce((total, b, i) => total + b.length + gaps[i], 0);
  const joined = context.createBuffer(1, size, context.sampleRate);
  let offset = 0;
  for (const [i, b] of parts.entries()) {
    offset += gaps[i];
    joined.copyToChannel(b.getChannelData(0), 0, offset);
    offset += b.length;
  }
  return joined;
}
