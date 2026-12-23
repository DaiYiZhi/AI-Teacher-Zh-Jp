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

// Only the speech copy receives stable role IDs. The visible transcript, evidence
// and answers must retain the names, including names spoken within a line.
const labelPattern =
  /(?:^[ \t]*|(?<=[.!?]["”’']?)[ \t]+)\[?((?:(?:Dr|Mr|Mrs|Ms|Prof)\.[ \t]+)?[\p{L}][\p{L}’'-]{0,29}(?:[ \t]+(?:[\p{L}][\p{L}’'-]{0,29}|\d{1,2})){0,2}|speaker\d{1,2})\]?(?:[ \t]*\([^()\n]{1,36}\))?[ \t]*[:：](?!\/\/)[ \t]*/gimu;
const heading =
  /^(?:note|notice|time|date|cost|price|location|address|email|phone|website|topic|title|summary|example|tip|warning|important|reminder|remember|listen|attention|question|answer|part|section|step|first|second|finally|today|tomorrow|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;

function roleId(name: string) {
  const explicit = /^(?:speaker\s+)?([a-z])$/i.exec(name);
  if (explicit) return explicit[1].toUpperCase();
  const numbered = /^speaker\s*(\d{1,2})$/i.exec(name);
  if (numbered && +numbered[1] >= 1 && +numbered[1] <= 26)
    return String.fromCharCode(64 + Number(numbered[1]));
}

function markEnglishTurns(text: string) {
  // Some transcripts omit both the newline and the space after a role colon.
  // Only treat such compact labels as turns in a line that already has one.
  text = text
    .split('\n')
    .map((line) =>
      /^[a-z][\w'-]*[:：]/i.test(line)
        ? line.replace(/[ \t]+(?=[a-z][\w'-]*[:：](?!\/\/)\S)/gi, '\n')
        : line,
    )
    .join('\n');
  const labels = [...text.matchAll(labelPattern)].filter(([, name]) => {
    if (heading.test(name)) return false;
    return roleId(name) || !name.includes(' ') || /^(?:[A-Z]\S* )+[A-Z0-9]\S*$/.test(name);
  });
  if (
    !labels.length ||
    (labels.length === 1 && labels[0].index > 0 && text[labels[0].index - 1] !== '\n')
  )
    return text;
  const roles = new Map<string, string>();
  const available = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  for (const [, name] of labels) {
    const id = roleId(name);
    if (id) available.delete(id);
  }
  let output = '';
  let cursor = 0;
  for (const match of labels) {
    const name = match[1].toLowerCase();
    let id = roleId(name) ?? roles.get(name);
    if (!id) {
      id = available.values().next().value ?? 'A';
      available.delete(id);
      roles.set(name, id);
    }
    output += text.slice(cursor, match.index);
    if (output && !output.endsWith('\n')) output += '\n';
    output += id + ': ';
    cursor = match.index + match[0].length;
  }
  return output + text.slice(cursor);
}

export function englishSpeech(raw: string) {
  const text = plainSpeech(raw)
    .replace(/^(?:English|英文|英语|示范|例句)[ \t]*[:：][ \t]*/gim, '')
    .replace(/\[(?:pause|music|laughs?|slowly|停顿|慢速)\]/gi, ' ')
    .replace(/\.{3,}|…+|[_＿]{2,}/gu, ', ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return markEnglishTurns(text);
}
