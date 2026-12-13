'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import {
  classroomKey,
  classroomLanguage,
  classroomMount,
  isSharedClassroom,
} from '@/lib/classroom-path';
import { recordActivity } from '@/lib/teacher-activity';
import {
  loadTeacherPreferences,
  setPersonal,
  updateTeacherServices,
  useTeacherDefaults,
} from '@/lib/teacher-defaults';

export function TeacherSession({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { services, personal } = useTeacherDefaults();
  const previous = useRef('');
  const [status, setStatus] = useState<'local' | 'preview' | 'shared' | 'offline' | 'closed'>(
    'local',
  );
  useEffect(() => {
    loadTeacherPreferences();
    if (!isSharedClassroom(path)) return;
    const scope = classroomKey('activity');
    const preview = scope === 'activity:preview';
    const controller = new AbortController();
    const stop = () => setStatus('closed');
    const error = () => setStatus((current) => (current === 'closed' ? current : 'offline'));
    const check = async () => {
      if (controller.signal.aborted || document.hidden) return;
      try {
        const res = await fetch(
          classroomMount + '/api/activity?language=' + classroomLanguage(path),
          {
            cache: 'no-store',
            signal: controller.signal,
            redirect: 'manual',
          },
        );
        if (res.status === 403 || res.status === 401 || res.type === 'opaqueredirect')
          return stop();
        if (!res.ok) return error();
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (data.preview !== true && scope !== 'activity:' + data.scope) return stop();
        updateTeacherServices(data.services ?? {});
        setStatus((current) => (current === 'closed' ? current : preview ? 'preview' : 'shared'));
      } catch {
        if (!controller.signal.aborted) error();
      }
    };
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      if (preview && !['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname))
        return stop();
      setStatus(preview ? 'preview' : 'shared');
      if (previous.current !== path) {
        previous.current = path;
        const en = path.endsWith('/english');
        recordActivity({
          language: en ? 'en' : 'ja',
          kind: 'visit',
          items: [],
          title: en ? '英语私教' : path.endsWith('/exercises') ? '日语大课习题' : '日语私教',
        });
      }
    });
    window.addEventListener('teacher-paused', stop);
    void check();
    window.addEventListener('teacher-log-error', error);
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, 30000);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('teacher-paused', stop);
      window.removeEventListener('teacher-log-error', error);
      document.removeEventListener('visibilitychange', check);
    };
  }, [path]);

  if (status === 'closed')
    return (
      <main className="mx-auto max-w-lg p-10">
        <h1 className="mb-3 text-xl font-bold">课堂访问已暂停或登录已失效</h1>
        <button className="underline" onClick={() => window.location.reload()}>
          重新登录课堂
        </button>
      </main>
    );
  return (
    <>
      {status !== 'local' && (
        <aside
          className="bg-indigo-50 px-4 py-1.5 text-center text-xs leading-5 text-indigo-900"
          role="status"
        >
          {status === 'preview'
            ? '本机预览 · 不计入学员记录'
            : status === 'offline'
              ? '学习记录同步失败，请检查网络并刷新页面。'
              : '共享课堂 · 老师可以查看登录邮箱、使用情况、文字对话、提交的答案和批改结果。课堂记录不保存录音。'}
          {(['chat', 'tts'] as const).map((kind) => {
            const service = services[kind];
            if (!service) return null;
            const name = kind === 'chat' ? 'AI' : 'TTS';
            return (
              <span key={kind} className="inline-flex flex-wrap items-center gap-1.5 pl-3">
                <b>
                  {personal[kind] ? '个人' : '课堂'} {name}
                </b>
                {!personal[kind] && <span>{service.model || service.provider}</span>}
                <button
                  type="button"
                  className="cursor-pointer underline underline-offset-2"
                  onClick={() => setPersonal(kind, !personal[kind])}
                >
                  {personal[kind] ? '跟随课堂' : '用个人设置'} · {name}
                </button>
              </span>
            );
          })}
        </aside>
      )}
      {children}
    </>
  );
}
