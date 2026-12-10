/**
 * Pronunciation feedback API (M2).
 *
 * Turns a pronunciation-assessment result into an AI-teacher judgement:
 * whether the learner should read the line again, plus concrete improvement
 * advice. The LLM decides `shouldRepeat`; the route never overrides it silently
 * except on a parse/provider failure, where a threshold-based fallback keeps the
 * classroom moving.
 */

import { NextRequest } from 'next/server';
import { callLLM } from '@/lib/ai/llm';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { DEFAULT_PASS_THRESHOLD } from '@/lib/pronunciation/authoring';

const log = createLogger('PronunciationFeedback');

interface FeedbackWord {
  word: string;
  accuracyScore: number;
  errorType?: string;
}

interface FeedbackRequest {
  referenceText: string;
  language: string;
  adviceLanguage?: string;
  passThreshold?: number;
  recognizedText?: string;
  scores: {
    pronScore: number;
    accuracyScore: number;
    fluencyScore?: number;
    completenessScore: number;
    prosodyScore?: number;
  };
  words?: FeedbackWord[];
  phoneComparison?: { edits: { at: number; expected: string; heard: string }[] };
}

interface FeedbackResponse {
  source: 'model' | 'rules';
  shouldRepeat: boolean;
  advice: string;
  focusWords: string[];
}

function resolveAdviceLanguage(language: string, override?: string): 'ja' | 'zh' | 'en' {
  const code = (override || language || '').toLowerCase();
  if (code.startsWith('ja')) return 'ja';
  if (code.startsWith('zh')) return 'zh';
  return 'en';
}

const GENERIC_ADVICE: Record<'ja' | 'zh' | 'en', string> = {
  ja: 'もう一度ゆっくり、はっきりと発音してみましょう。',
  zh: '请放慢速度、清晰地再读一遍。',
  en: 'Please read the line again slowly and clearly.',
};

function pickFallbackFocusWords(words: FeedbackWord[] | undefined): string[] {
  return (words ?? [])
    .filter((w) => w.word && w.accuracyScore < 60)
    .sort((a, b) => a.accuracyScore - b.accuracyScore)
    .slice(0, 3)
    .map((w) => w.word);
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as FeedbackRequest;
    const { referenceText, language, scores } = body;

    if (!referenceText || !language || !scores || typeof scores.pronScore !== 'number') {
      return apiError(
        'MISSING_REQUIRED_FIELD',
        400,
        'referenceText, language and scores are required',
      );
    }

    const threshold = body.passThreshold ?? DEFAULT_PASS_THRESHOLD;
    const adviceLanguage = resolveAdviceLanguage(language, body.adviceLanguage);
    const lowWords = pickFallbackFocusWords(body.words);

    const errorList = (body.words ?? [])
      .filter((w) => w.errorType && w.errorType !== 'None')
      .map((w) => `${w.word}(${w.errorType}, ${Math.round(w.accuracyScore)})`)
      .join(', ');

    const adviceLanguageName =
      adviceLanguage === 'ja'
        ? 'Japanese'
        : adviceLanguage === 'zh'
          ? 'Simplified Chinese'
          : 'English';

    const systemPrompt = `You are a spoken-language pronunciation coach.
Judge whether the learner should repeat the line, and give concise, actionable feedback.
Reply with JSON only: {"shouldRepeat": <boolean>, "advice": "<one or two sentences>", "focusWords": ["<word>", ...]}
Write "advice" in ${adviceLanguageName}. Use only the supplied observations. The transcript comes from ASR and can contain recognition errors. Local phoneme differences are approximate. Do not infer pitch accent, fluency or vowel timing without measurements.`;

    const userPrompt = `Target line (${language}): ${referenceText}
Recognized: ${body.recognizedText ?? '(not available)'}
Overall pronunciation score: ${scores.pronScore} (pass threshold ${threshold})
Accuracy: ${scores.accuracyScore}; Completeness: ${scores.completenessScore}${typeof scores.fluencyScore === 'number' ? `; Fluency: ${scores.fluencyScore}` : ''}${
      typeof scores.prosodyScore === 'number' ? `; Prosody: ${scores.prosodyScore}` : ''
    }
Low-accuracy words: ${lowWords.length ? lowWords.join(', ') : 'none'}
Word errors: ${errorList || 'none'}
Acoustic phoneme edits (position, expected, heard): ${JSON.stringify(body.phoneComparison?.edits?.slice(0, 12) ?? [])}`;
    let feedback: FeedbackResponse;
    try {
      const { model } = await resolveModelFromRequest(
        req,
        body,
        'pronunciation-feedback',
      );
      // Skip slow reasoning/thinking tokens for a 1-sentence pronunciation tip.
      const result = await callLLM(
        { model, system: systemPrompt, prompt: userPrompt },
        'pronunciation-feedback',
      );
      const text = result.text.trim();
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('No JSON found');
      const parsed = JSON.parse(jsonMatch[0]) as Partial<FeedbackResponse>;
      const focusWords = Array.isArray(parsed.focusWords)
        ? parsed.focusWords.filter((w): w is string => typeof w === 'string').slice(0, 5)
        : lowWords;
      feedback = {
        source: 'model',
        shouldRepeat: typeof parsed.shouldRepeat === 'boolean' ? parsed.shouldRepeat : true,
        advice:
          typeof parsed.advice === 'string' && parsed.advice.trim()
            ? parsed.advice.trim()
            : GENERIC_ADVICE[adviceLanguage],
        focusWords,
      };
    } catch {
      const passed = scores.pronScore >= threshold;
      const edit = body.phoneComparison?.edits?.[0];
      let advice = passed
        ? {
            ja: '目標を達成しました。次の文に進みましょう。',
            zh: '已达到本次练习目标，可以继续下一句。',
            en: 'Target reached. Continue to the next line.',
          }[adviceLanguage]
        : GENERIC_ADVICE[adviceLanguage];
      if (edit && adviceLanguage === 'zh') {
        if (edit.expected === 'cl')
          advice = '请听示范里的促音「っ」，在下一个辅音前留一拍，再读整句。';
        else if (edit.expected === 'N')
          advice = '请听示范中的拨音「ん」，保留这一拍后再接下一个音。';
        else
          advice = `对照示范重听第 ${edit.at + 1} 个音素。目标为 ${edit.expected || '无'}，模型听到的是 ${edit.heard || '未检出'}。`;
      }
      feedback = {
        source: 'rules',
        shouldRepeat: !passed,
        advice,
        focusWords: lowWords,
      };
    }

    return apiSuccess({ ...feedback });
  } catch (error) {
    log.error('Pronunciation feedback failed:', error);
    return apiError('INTERNAL_ERROR', 500, 'Failed to generate pronunciation feedback');
  }
}
