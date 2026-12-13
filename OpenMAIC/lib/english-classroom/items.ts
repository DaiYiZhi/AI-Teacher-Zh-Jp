import type { Item, Pack } from './course';
type Question = [prompt: string, answer: string, why: string, ...distractors: string[]];
export function read(source: string, ...questions: Question[]): Pack {
  const items = questions.map(
    ([prompt, answer, why, ...others]): Item =>
      others.length
        ? { kind: 'choice', prompt, answer, choices: [answer, ...others], why }
        : { kind: 'gap', prompt, answer, why },
  );
  return { source, items };
}

export function write(prompt: string, answer: string, why: string, source = ''): Pack {
  return { source, items: [{ kind: 'open', prompt, answer, why }] };
}
