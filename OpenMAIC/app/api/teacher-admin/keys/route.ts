import { z } from 'zod';
import { PROVIDERS } from '@/lib/ai/providers';
import { callLLM } from '@/lib/ai/llm';
import { TTS_PROVIDERS } from '@/lib/audio/constants';
import { EnglishPromptCacheError, generateTeacherSpeech } from '@/lib/server/teacher-speech';
import {
  installedVoicePair,
  japaneseSpeechBaseUrl,
  localVoiceCatalog,
} from '@/lib/server/japanese-speech';
import { localTeacherRequest } from '@/lib/server/teacher-access';
import {
  alternateEnglishTts,
  alternateJapaneseTts,
  teacherDatabase,
} from '@/lib/server/teacher-database';
import { teacherChat, teacherSpeech } from '@/lib/server/teacher-provider';
import { isServerTTSProviderDisabled } from '@/lib/server/provider-config';
import { validateUrlForSSRF } from '@/lib/server/ssrf-guard';
import {
  customChat,
  customSpeech,
  englishEngines,
  englishLocalSpeech,
  japaneseLocalModel,
  japaneseLocalSpeech,
  type TeacherService,
  type ClassroomLanguage,
} from '@/lib/teacher-services';

export const maxDuration = 600;
const blocked = () => new Response(null, { status: 404 });
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const problem = (message: string, status = 400) => json({ error: message }, status);
const kind = z.enum(['chat', 'tts']);
const voice = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .regex(/^[^\r\n]+$/);
const base = {
  enabled: z.boolean(),
  baseUrl: z
    .string()
    .trim()
    .max(600)
    .transform((s) => s.replace(/\/+$/, '')),
  model: z
    .string()
    .trim()
    .max(200)
    .regex(/^[^\r\n]*$/),
};
const change = z
  .object({
    revision: z.string().uuid().optional(),
    preview: z.enum(['en', 'partner', 'ja', 'zh']).optional(),
    apiKey: z
      .string()
      .trim()
      .max(8192)
      .regex(/^[^\r\n]*$/)
      .default(''),
    config: z.union([
      z
        .object({
          ...base,
          kind: z.literal('chat'),
          provider: z
            .string()
            .refine(
              (id) => id === customChat || (Object.hasOwn(PROVIDERS, id) && id !== 'bedrock'),
            ),
        })
        .strict(),
      z
        .object({
          ...base,
          kind: z.literal('tts'),
          provider: z
            .string()
            .refine(
              (id) =>
                id === customSpeech ||
                (Object.hasOwn(TTS_PROVIDERS, id) &&
                  !['browser-native-tts', 'voxcpm-tts'].includes(id)),
            ),
          voices: z.object({ en: voice, partner: voice, ja: voice, zh: voice }).strict(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('tts'),
          enabled: z.boolean(),
          provider: z.literal(japaneseLocalSpeech),
          baseUrl: z.literal(''),
          model: z.literal(japaneseLocalModel),
          voices: z.object({ ja: voice, zh: voice }).strict(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('tts'),
          enabled: z.boolean(),
          provider: z.literal(englishLocalSpeech),
          baseUrl: z.literal(''),
          model: z.enum(englishEngines),
          voices: z.object({ en: voice, partner: voice }).strict(),
        })
        .strict(),
    ]),
  })
  .strict();
const remove = z.object({ kind, revision: z.string().uuid() }).strict();

function permitted(req: Request) {
  return (
    localTeacherRequest(req.headers) &&
    !req.headers.has('x-teacher-shared') &&
    (req.method === 'GET' ||
      (req.headers.get('origin') === 'http://' + req.headers.get('host') &&
        req.headers.get('content-type')?.split(';')[0].trim() === 'application/json'))
  );
}

function languageFrom(req: Request) {
  const language = new URL(req.url).searchParams.get('language');
  return language === 'en' || language === 'ja' ? language : undefined;
}
function status(language: ClassroomLanguage) {
  const db = teacherDatabase();
  return json({
    chat: db.service(`${language}:chat`),
    tts: db.service(`${language}:tts`),
    alternateTts: db.service(language === 'ja' ? alternateJapaneseTts : alternateEnglishTts),
  });
}
export async function GET(req: Request) {
  const language = languageFrom(req);
  return permitted(req) && language ? status(language) : blocked();
}

async function edit(req: Request, test: boolean) {
  const language = languageFrom(req);
  if (!permitted(req) || !language) return blocked();
  if (Number(req.headers.get('content-length')) > 32000) return problem('请求过大。', 413);
  const data = change.safeParse(await req.json().catch(() => null));
  if (!data.success) return problem('请检查服务商、模型和音色是否填写完整。');
  const config = data.data.config as TeacherService;
  const preview = data.data.preview;
  if (
    preview &&
    (!test ||
      config.kind !== 'tts' ||
      (language === 'en' ? !['en', 'partner'].includes(preview) : !['ja', 'zh'].includes(preview)))
  ) {
    return problem('请选择本课堂的试听角色。');
  }
  const { provider, baseUrl, model } = config;
  const localSpeech = config.kind === 'tts' && config.provider === japaneseLocalSpeech;
  const englishSpeech = config.kind === 'tts' && config.provider === englishLocalSpeech;
  const onDevice = localSpeech || englishSpeech;
  if (englishSpeech) {
    if (language !== 'en' || data.data.apiKey)
      return problem('本机英语语音只适用于英语课堂，无需密钥。');
    const { en, partner } = config.voices;
    if (en === partner || ![en, partner].every((id) => /^[ab][fm]_[a-z]+$/.test(id)))
      return problem('请为主声和搭档选择两个不同的英语音色。');
    try {
      const base = japaneseSpeechBaseUrl();
      if (!base) throw new Error('missing speech service');
      const response = await localVoiceCatalog(base, req.signal);
      if (!response.ok) throw new Error('catalog unavailable');
      const catalog = await response.json();
      if (!Array.isArray(catalog.englishEngines) || !catalog.englishEngines.includes('kokoro'))
        return problem('请重启本机课堂并确认已安装英语语音。');
      if (model !== 'auto' && !catalog.englishEngines.includes(model))
        return problem('所选英语引擎当前不可用，请刷新后重选。');
      if (![en, partner].every((v) => catalog.allKokoroVoices?.includes(v)))
        return problem('所选英语音色未安装。');
    } catch {
      return problem('无法读取本机英语音色，请检查课堂语音服务。', 503);
    }
  }
  if (localSpeech && (language !== 'ja' || data.data.apiKey))
    return problem('本机中日语音仅适用于日语课堂，无需密钥。');
  const db = teacherDatabase();
  const slot = `${language}:${config.kind}` as const;
  const old = db.service(slot);
  if (data.data.revision !== old?.revision)
    return problem('设置已在另一窗口更改，请重新打开。', 409);
  if (config.kind === 'chat' && !model) return problem('请填写对话模型 ID。');
  if (config.kind === 'tts' && isServerTTSProviderDisabled(provider))
    return problem('该语音服务已由服务器停用。');
  if (localSpeech) {
    try {
      if (!(await installedVoicePair(config.voices, req.signal)))
        return problem('所选音色当前不可用，请刷新本机音色后重新选择。');
    } catch {
      return problem('无法读取本机音色，请先启动日语课堂语音服务。', 503);
    }
  }
  if (
    (provider === customSpeech ||
      provider === customChat ||
      provider === 'azure' ||
      provider === 'azure-tts') &&
    !baseUrl
  )
    return problem('请填写服务商的 API 地址。');
  if (baseUrl) {
    const url = URL.canParse(baseUrl) ? new URL(baseUrl) : null;
    if (
      !url ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      ) ||
      (await validateUrlForSSRF(baseUrl))
    )
      return problem(
        '请输入不含密钥、查询参数或账号的 HTTPS 地址。本机服务也可以使用回环 HTTP 地址。',
      );
  }
  try {
    let key = data.data.apiKey;
    const keyless =
      config.kind === 'chat'
        ? PROVIDERS[config.provider]?.requiresApiKey === false
        : onDevice || config.provider === 'lemonade-tts';
    const keySlot =
      old && [japaneseLocalSpeech, englishLocalSpeech].includes(old.config.provider) && !onDevice
        ? language === 'ja'
          ? alternateJapaneseTts
          : alternateEnglishTts
        : slot;
    const source = keySlot === slot ? old : db.service(keySlot);
    if (!onDevice && !key && source?.hasKey) {
      if (provider === source.config.provider && baseUrl === source.config.baseUrl)
        key = db.serviceKey(keySlot, source.revision);
      else if (!keyless) return problem('更换服务商或 API 地址时，请重新填写密钥。');
    }
    if (!key && !keyless) return problem('请填写 API Key，或从本机课堂导入。');
    if (provider === 'doubao-tts' && (key.endsWith(':') || key.startsWith(':')))
      return problem('请填写完整的豆包凭据。');
    if (key && (model.includes(key) || baseUrl.includes(key)))
      return problem('请将密钥只填入 API Key 栏。');
    if (test) {
      const signal = onDevice
        ? req.signal
        : AbortSignal.any([req.signal, AbortSignal.timeout(25000)]);
      if (config.kind === 'chat') {
        const model = teacherChat({ ...config, apiKey: key });
        const response = await callLLM(
          {
            model,
            prompt: 'Respond only with OK.',
            maxOutputTokens: 64,
            maxRetries: 0,
            abortSignal: signal,
          },
          'verify-model',
          undefined,
          { mode: 'disabled', enabled: false },
        );
        if (!response.text.trim()) return problem('模型没有返回文字，请检查模型 ID。', 502);
      } else {
        const speaker = preview ?? language;
        const speech = await generateTeacherSpeech(
          teacherSpeech({ ...config, apiKey: key }, speaker, 1, signal),
          {
            en: englishSpeech ? 'Hi, Mark. Has the time of our tour changed?' : 'Welcome to class.',
            partner: englishSpeech
              ? 'Yes, it starts at nine fifty, not nine fifteen.'
              : 'Good morning. Nice to meet you.',
            ja: 'こんにちは。今日も一緒に勉強しましょう。',
            zh: '你好，我们开始今天的日语课。',
          }[speaker],
          { test: true },
        );
        if (!speech.audio.length) return problem('语音服务未返回音频。', 502);
        if (preview)
          return json({
            base64: Buffer.from(speech.audio).toString('base64'),
            format: speech.format,
            ...(englishSpeech && 'engine' in speech && { engine: speech.engine }),
          });
      }
      return json({ ok: true });
    }
    if (db.service(slot)?.revision !== data.data.revision)
      return problem('设置已更新，请重新打开。', 409);
    db.saveService(slot, config, key);
    return status(language);
  } catch (error) {
    if (test && englishSpeech && error instanceof EnglishPromptCacheError)
      return problem('无法写入英语参考音缓存，请检查当前用户缓存目录的写入权限。', 503);
    if (test && onDevice)
      return problem('本机未能用所选音色合成语音，请检查模型状态或更换音色。', 502);
    return problem(
      test
        ? '连接测试失败。请核对密钥、地址、模型和服务商余额。'
        : '保存失败，请检查本机课堂数据目录。',
      502,
    );
  }
}
export function POST(req: Request) {
  return edit(req, true);
}
export function PUT(req: Request) {
  return edit(req, false);
}
export async function PATCH(req: Request) {
  const language = languageFrom(req);
  if (!permitted(req) || !language) return blocked();
  const parsed = remove.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return problem('请指定服务。');
  const db = teacherDatabase();
  const slot = `${language}:${parsed.data.kind}` as const;
  const current = db.service(slot);
  if (!current || current.revision !== parsed.data.revision)
    return problem('设置已更新，请重新打开。', 409);
  try {
    db.saveService(
      slot,
      { ...current.config, enabled: !current.config.enabled },
      db.serviceKey(slot, current.revision),
    );
    return status(language);
  } catch {
    return problem('无法读取本机保存的密钥，请重新填写或清除。', 500);
  }
}
export async function DELETE(req: Request) {
  const language = languageFrom(req);
  if (!permitted(req) || !language) return blocked();
  const parsed = remove.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return problem('请指定要清除的服务。');
  const db = teacherDatabase();
  const slot = `${language}:${parsed.data.kind}` as const;
  if (db.service(slot)?.revision !== parsed.data.revision)
    return problem('设置已更新，请重新打开。', 409);
  db.removeService(slot);
  return status(language);
}
