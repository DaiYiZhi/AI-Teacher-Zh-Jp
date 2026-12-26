'use client';

import { BookOpen, Headphones } from 'lucide-react';
import { z } from 'zod';
import {
  automatic,
  listeningMaterials,
  listeningQuestions,
  materialNames,
  nextExercise,
  preferencesSchema,
  questionNames,
  readingMaterials,
  readingQuestions,
  type Comprehension,
} from '@/lib/english-classroom/ielts';
import { useSaved } from './tools';
import styles from './room.module.css';

const selection = z.object({
  preferences: preferencesSchema,
  listening: z.number().int().nonnegative(),
  reading: z.number().int().nonnegative(),
});

export function useExercisePicker(area: 'tutor' | 'paper' | 'generalize') {
  const [state, save] = useSaved('ielts-v1:' + area, selection, {
    preferences: automatic,
    listening: 0,
    reading: 0,
  });
  function next(mode: Comprehension, offset = 0) {
    return nextExercise(mode, state.preferences, state[mode] + offset);
  }
  function advance(modes: Comprehension[]) {
    if (!modes.length) return;
    save((previous) => {
      const updated = { ...previous };
      for (const mode of modes) updated[mode]++;
      return updated;
    });
  }
  function controls(mode: Comprehension, disabled: boolean) {
    const listening = mode === 'listening';
    const name = listening ? '听力' : '阅读';
    const Icon = listening ? Headphones : BookOpen;
    const current = state.preferences[mode];
    const upcoming = nextExercise(mode, automatic, state[mode]);
    const change = (field: 'material' | 'question', value: string) => {
      save((prev) => ({
        ...prev,
        preferences: preferencesSchema.parse({
          ...prev.preferences,
          [mode]: { ...prev.preferences[mode], [field]: value },
        }),
      }));
    };
    return (
      <div key={mode} role="group" aria-label={name + '出题设置'} className={styles.examPicker}>
        <span>
          <Icon size={16} aria-hidden />
          {name}
        </span>
        <label>
          材料
          <select
            aria-label={name + '材料'}
            disabled={disabled}
            value={current.material}
            onChange={(e) => change('material', e.target.value)}
          >
            <option value="auto">轮换 · {materialNames[upcoming.material]}</option>
            {(listening ? listeningMaterials : readingMaterials).map((id) => (
              <option key={id} value={id}>
                {materialNames[id]}
              </option>
            ))}
          </select>
        </label>
        <label>
          题型
          <select
            aria-label={name + '题型'}
            disabled={disabled}
            value={current.question}
            onChange={(e) => change('question', e.target.value)}
          >
            <option value="auto">轮换 · {questionNames[upcoming.question]}</option>
            {(listening ? listeningQuestions : readingQuestions).map((id) => (
              <option key={id} value={id}>
                {questionNames[id]}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }
  return { next, advance, controls };
}
