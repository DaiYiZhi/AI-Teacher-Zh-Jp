/**
 * Client helper for the AI pronunciation-feedback route (M2).
 * Sends the learner's assessment result and receives the AI teacher's judgement.
 */
import { getCurrentModelConfig } from '@/lib/utils/model-config';
import { classroomPath, isSharedClassroom } from '@/lib/classroom-path';
import { useTeacherDefaults } from '@/lib/teacher-defaults';
import type { PronunciationAssessmentResult } from './types';

export interface PronunciationFeedback {
  source?: 'model' | 'rules';
  shouldRepeat: boolean;
  advice: string;
  focusWords: string[];
}

export interface PronunciationFeedbackInput {
  referenceText: string;
  language: string;
  passThreshold?: number;
  result: PronunciationAssessmentResult;
  adviceLanguage?: string;
  signal?: AbortSignal;
}

/** Use the same configured teacher for planning, conversation and corrections. */
export function teacherModelHeaders() {
  const { services, personal } = useTeacherDefaults.getState();
  if (isSharedClassroom() && services.chat && !personal.chat)
    return { 'Content-Type': 'application/json' } as Record<string, string>;
  const modelConfig = getCurrentModelConfig();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (isSharedClassroom() && personal.chat) headers['x-teacher-personal'] = '1';
  // An unconfigured store produces ":" or "openai:". Neither should
  // override a server default or attach personal credentials to that default.
  if (!modelConfig.providerId || !modelConfig.modelId) return headers;
  headers['x-model'] = modelConfig.modelString;
  headers['x-api-key'] = modelConfig.apiKey;
  if (modelConfig.baseUrl) headers['x-base-url'] = modelConfig.baseUrl;
  if (modelConfig.providerType) headers['x-provider-type'] = modelConfig.providerType;
  return headers;
}

export async function requestPronunciationFeedback(
  input: PronunciationFeedbackInput,
): Promise<PronunciationFeedback> {
  const timeoutSignal = AbortSignal.timeout(10_000);
  const signal = input.signal ? AbortSignal.any([input.signal, timeoutSignal]) : timeoutSignal;
  const response = await fetch(classroomPath('/api/pronunciation/feedback'), {
    method: 'POST',
    headers: teacherModelHeaders(),
    signal,
    body: JSON.stringify({
      referenceText: input.referenceText,
      language: input.language,
      adviceLanguage: input.adviceLanguage,
      phoneComparison: input.result.phoneComparison,
      passThreshold: input.passThreshold,
      recognizedText: input.result.recognizedText,
      scores: input.result.scores,
      words: input.result.words.map((word) => ({
        word: word.word,
        accuracyScore: word.accuracyScore,
        errorType: word.errorType,
      })),
    }),
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = (await response.json()) as {
    source?: string;
    shouldRepeat?: unknown;
    advice?: unknown;
    focusWords?: unknown;
  };
  return {
    source: data.source === 'rules' ? 'rules' : 'model',
    shouldRepeat: data.shouldRepeat === true,
    advice: typeof data.advice === 'string' ? data.advice : '',
    focusWords: Array.isArray(data.focusWords)
      ? data.focusWords.filter((word): word is string => typeof word === 'string')
      : [],
  };
}
