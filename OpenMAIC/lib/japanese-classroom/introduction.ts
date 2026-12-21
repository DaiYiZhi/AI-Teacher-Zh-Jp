import type { Example, Exercise } from './lesson';

// N5-01 uses introductions throughout. The dictionary examples for か and も
// otherwise introduce verb structures before the learner has studied them.
export function introduction(part: number) {
  const example = (
    ja: string,
    kana: string,
    zh: string,
    cue: string,
    itemId?: string,
  ): Example => ({ ja, kana, zh, cue, itemId, speaker: '' });
  const question = (
    ja: string,
    zh: string,
    answer: string,
    explanation: string,
    itemId?: string,
    ...other: string[]
  ): Exercise => ({
    prompt: { ja, zh },
    accept: [answer],
    explanation,
    itemId,
    choices: other.length ? [answer, ...other] : undefined,
  });
  const positive = 'gr-n5-1',
    formal = 'gr-n5-2',
    casual = 'gr-n5-3';
  const ask = 'gr-n5-4',
    topic = 'gr-n5-68',
    also = 'gr-n5-79';
  if (part === 1)
    return {
      rules: [
        example(
          'わたしはリンです。',
          'わたしはりんです。',
          '我是林。',
          '说自己的名字用「わたしは＋名字＋です」。给自己加「さん」合适吗？',
          positive,
        ),
        example(
          'わたしは学生です。',
          'わたしはがくせいです。',
          '我是学生。',
          '用身份替换名字。「是」在日语里放在身份后面。换成老师怎么说？',
          positive,
        ),
        example(
          '会社員ではありません。',
          'かいしゃいんではありません。',
          '我不是公司职员。',
          '名词否定去掉「です」，换成「ではありません」。试着否定学生身份。',
          formal,
        ),
        example(
          '先生じゃありません。',
          'せんせいじゃありません。',
          '我不是老师。',
          '口语里「では」常缩成「じゃ」。请把这句改得正式些。',
          casual,
        ),
      ],
      exam: [
        question(
          'わたしは学生（　）。',
          '补全礼貌的肯定句。',
          'です',
          '礼貌地说明身份用「名词＋です」。',
          positive,
        ),
        question(
          '会社員です。',
          '请选择口语中自然的否定表达。',
          '会社員じゃありません。',
          '名词否定用「じゃありません」。',
          casual,
          '会社員ないです。',
          '会社員ですありません。',
        ),
        question(
          'はじめまして。',
          '你叫林。第一次见面怎样介绍自己？',
          'リンです。',
          '介绍自己时不用「さん」。',
          positive,
          'リンさんです。',
          'リン先生です。',
        ),
        question(
          '先生じゃありません。',
          '改用「では」开头的正式否定形式，补全「先生」后面的部分。',
          'ではありません',
          '「ではありません」和「じゃありません」都表示否定。',
          formal,
        ),
      ],
      tasks: ['打招呼', '说出姓名', '介绍身份', '否定错误猜测', '补充来自哪里', '礼貌结束初次见面'],
    };
  return {
    rules: [
      example(
        'リンさんは学生ですか。',
        'りんさんはがくせいですか。',
        '林同学是学生吗？',
        '陈述句末加「か」让对方确认。换成询问老师身份。',
        ask,
      ),
      example(
        'わたしは学生です。',
        'わたしはがくせいです。',
        '我是学生。',
        '「は」提示接下来要谈的人。这里读作「わ」，写作「は」。',
        topic,
      ),
      example(
        'わたしも学生です。',
        'わたしもがくせいです。',
        '我也是学生。',
        '对方先说自己是学生。你也一样，所以用「も」替换「は」。',
        also,
      ),
      example(
        '大学の先生です。',
        'だいがくのせんせいです。',
        '是大学的老师。',
        '用「の」把学校和身份连起来。试说“日语学校的学生”。',
      ),
    ],
    exam: [
      question(
        'ワンさんは先生です（　）。',
        '用一个假名把陈述改为提问。',
        'か',
        '礼貌问句末尾用「か」。',
        ask,
      ),
      question(
        'わたし（　）留学生です。',
        '初次介绍自己的身份，用「は」或「も」中提示话题的助词。',
        'は',
        '没有前文的共同点，只提示话题用「は」。',
        topic,
      ),
      question(
        'わたし（　）会社員です。',
        '对方是公司职员，你也一样。',
        'も',
        '「也」用「も」，不和「は」连用。',
        also,
        'はも',
        'の',
      ),
      question(
        '日本語学校（　）先生です。',
        '补一个假名，表示“日语学校的老师”。',
        'の',
        '「学校＋の＋先生」说明所属。',
      ),
    ],
    tasks: [
      '请对方说出姓名',
      '确认对方的身份',
      '回应对方的问题',
      '用「も」说出共同点',
      '用「の」说明所属',
      '向新同学独立介绍自己',
    ],
  };
}
