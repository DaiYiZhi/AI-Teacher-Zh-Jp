/** Only the copy sent to a speech engine may lose display markup. Keep line breaks for dialogue. */
export function plainSpeech(raw: string) {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\u2060\ufeff]/gu, '')
    .replace(
      /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\ufe0e\ufe0f\u20e3]/gu,
      '',
    )
    .replace(/^\s*\x60{3}(?:[a-z0-9-]+)?[ \t]*$/gim, '')
    .replace(/^\s*(?:#{1,6}|>|[-*•])\s+/gm, '')
    .replace(/!?\[([^\]\n]+)\]\(https?:\/\/[^)\n]*\)/giu, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(
      /<\/?(?:speak|voice|prosody|emphasis|break|phoneme|sub|span|strong|em|b|i|p|s|lang)\b[^>]*>/gi,
      '',
    )
    .replace(/[\x60*#]+/g, '')
    .replace(/(?<!_)_{1,2}([^\s_\n](?:[^_\n]*[^\s_\n])?)_{1,2}(?!_)/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function englishSpeech(raw: string) {
  return plainSpeech(raw)
    .replace(/^(?:English|Teacher|英文|英语|示范|例句)\s*[:：]\s*/gim, '')
    .replace(/^[ \t]*([AB])[ \t]*[:：][ \t]*/gm, '$1: ')
    .replace(/\[(?:pause|music|laughs?|slowly|停顿|慢速)\]/gi, ' ')
    .replace(/\.{3,}|…+|[_＿]{2,}/gu, ', ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}
