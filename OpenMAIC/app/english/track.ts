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

export function joinMono(context: BaseAudioContext, parts: AudioBuffer[], pause: number) {
  if (!parts.length) throw new Error('Empty listening audio');
  if (parts.length === 1) return parts[0];
  const gap = Math.round(context.sampleRate * pause);
  const size = parts.reduce((total, b) => total + b.length, 0) + (parts.length - 1) * gap;
  const joined = context.createBuffer(1, size, context.sampleRate);
  let offset = 0;
  for (const b of parts) {
    joined.copyToChannel(b.getChannelData(0), 0, offset);
    offset += b.length + gap;
  }
  return joined;
}
