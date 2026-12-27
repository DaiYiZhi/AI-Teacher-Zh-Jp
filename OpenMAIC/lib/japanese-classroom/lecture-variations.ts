import type { LectureGrammarBoard } from './lecture-course';
import { alternateLines } from './lecture-sentences';

export type ModelSentence = { ja: string; zh: string };

// The last example is reserved for retrieval, never projected during the explanation.
const scenes: Record<string, string[]> = {
  'gr-n4-235': [
    'この機械が動かないんです。|这台机器不动了。',
    '今日は休みなんです。|今天休息。',
    '道に迷ったんです。|我迷路了。',
    'この部屋は静か[なん]です。|这个房间很安静。',
  ],
  'gr-n4-109': [
    '急いでいるから、タクシーで行きます。|因为赶时间，我打车去。',
    '駅が近いから、歩きましょう。|车站近，走过去吧。',
    '明日は休み[だから]、家で本を読みます。|明天休息，我在家看书。',
  ],
  'gr-n4-241': [
    '切符を見せていただけませんか。|能请您出示车票吗？',
    'ここで待ってくれませんか。|能在这里等一下吗？',
    'この字を[読んで]いただけませんか。|能请您读一下这个字吗？',
  ],
  'gr-n4-107': [
    '駅に着いたら、電話してください。|到了车站请打电话。',
    'どこで降りたらいいですか。|在哪里下车好？',
    '時間が[あったら]、駅まで来てください。|有时间的话请来车站。',
  ],
  'gr-n4-315': [
    '地図を見させてください。|请让我看一下地图。',
    'ここで待たせていただけますか。|可以让我在这里等吗？',
    '私にも[話させて]ください。|也请让我说一说。',
  ],
  'gr-n5-1': ['あの人は先生です。|那个人是老师。', 'ここは駅[です]。|这里是车站。'],
  'gr-n5-2': [
    '今日は休みではありません。|今天不休息。',
    'ここは学校[ではありません]。|这里不是学校。',
  ],
  'gr-n5-3': [
    '私は会社員じゃありません。|我不是公司职员。',
    '今日は月曜日[じゃありません]。|今天不是星期一。',
  ],
  'gr-n5-4': ['これは何ですか。|这是什么？', '水を飲みます[か]。|要喝水吗？'],
  'gr-n5-68': ['私は林です。|我姓林。', '田中さん[は]先生です。|说到田中，他是老师。'],
  'gr-n5-79': ['私も行きます。|我也去。', '母[も]学生です。|妈妈也是学生。'],
  'gr-n5-69': [
    '机の下に猫がいます。|桌子下面有一只猫。',
    'だれが来ますか。|谁来？',
    'あそこに駅[が]あります。|那边有一座车站。',
  ],
  'gr-n5-70': ['上着を着ます。|穿外套。', '本を読みます。|读书。', '朝ご飯[を]食べます。|吃早饭。'],
  'gr-n5-71': [
    '図書館に友だちがいます。|朋友在图书馆。',
    'かばんの中に鍵があります。|包里有钥匙。',
    '公園[に]犬がいます。|公园里有一只狗。',
  ],
  'gr-n5-72': [
    '公園で走ります。|在公园跑步。',
    '家で本を読みます。|在家读书。',
    '食堂[で]昼ご飯を食べます。|在食堂吃午饭。',
  ],
  'gr-n5-48': [
    '妹は海に行きたがっています。|妹妹想去海边。',
    '弟はこの本を読み[たがって]います。|弟弟想读这本书。',
  ],
  'gr-n5-214': ['本を買いに行きます。|去买书。', '公園へ遊び[に]行きます。|去公园玩。'],
  'gr-n5-28': ['八時に学校へ行きます。|八点去学校。', '九時[に]寝ます。|九点睡觉。'],
};
export function practiceModels(point: Pick<LectureGrammarBoard, 'id'>) {
  const lines = scenes[point.id] ?? alternateLines[point.id] ?? [];
  return lines.map((s) => {
    const [ja, zh] = s.split('|');
    return { ja, zh };
  });
}
export function cleanModel(m: ModelSentence) {
  return { ja: m.ja.replace(/[\[\]]/g, ''), zh: m.zh };
}
export function teachingModels(point: LectureGrammarBoard) {
  const models = practiceModels(point);
  const all = [...point.examples, ...models.filter((m) => !m.ja.includes('[')).map(cleanModel)];
  return all.filter((m, i) => all.findIndex((a) => a.ja === m.ja) === i).slice(0, 4);
}
