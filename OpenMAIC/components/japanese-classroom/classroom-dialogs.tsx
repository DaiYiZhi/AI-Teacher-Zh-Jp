'use client';

import dynamic from 'next/dynamic';
import type { ClassroomVoicePrefs } from '@/lib/japanese-classroom/voice';
import { VoiceMatcher } from './voice-matcher';

const ModelSettings = dynamic(() => import('@/components/settings').then((m) => m.SettingsDialog), {
  ssr: false,
});

type Section = 'providers' | 'tts' | null;

export function ClassroomDialogs({
  voicesOpen,
  closeVoices,
  local,
  prefs,
  change,
  section,
  setSection,
}: {
  voicesOpen: boolean;
  closeVoices: () => void;
  local: boolean;
  prefs: ClassroomVoicePrefs;
  change: (value: ClassroomVoicePrefs) => void;
  section: Section;
  setSection: (value: Section) => void;
}) {
  return (
    <>
      {voicesOpen && (
        <VoiceMatcher
          prefs={prefs}
          local={local}
          onChange={change}
          onOpenSettings={() => setSection('tts')}
          close={closeVoices}
        />
      )}
      {section && (
        <ModelSettings
          open
          initialSection={section}
          classroomTTS={{
            language: 'ja',
            active: prefs.engine === 'openmaic-tts',
            onChange: (active) => change({ ...prefs, engine: active ? 'openmaic-tts' : 'local' }),
          }}
          onOpenChange={(open) => {
            if (!open) setSection(null);
          }}
        />
      )}
    </>
  );
}
