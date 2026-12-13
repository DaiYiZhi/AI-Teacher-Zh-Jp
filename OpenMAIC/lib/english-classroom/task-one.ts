import { write } from './items';
import type { Study } from './syllabus';
import type { Track } from './course';

// Fictional data for comparison practice, never real statistics.
type Chart = [
  measure: string,
  categories: string[],
  periodA: number[],
  periodB: number[],
  periodC: number[],
  recipient: string,
  situation: string,
];
const topics: Record<string, Chart> = {
  garden: [
    'Community garden plots in use (number)',
    ['North', 'Central', 'West'],
    [26, 42, 32],
    [39, 44, 28],
    [54, 46, 24],
    'the garden committee',
    'you have been waiting for a plot and would like to share one temporarily',
  ],
  tourism: [
    'Visitors by season (thousands)',
    ['Spring', 'Summer', 'Autumn', 'Winter'],
    [18, 52, 15, 7],
    [23, 49, 22, 8],
    [32, 43, 34, 8],
    'the tourism office',
    'your group wants to visit outside the busy season but needs accessible transport',
  ],
  transport: [
    'Journeys to work by mode (%)',
    ['Cycling', 'Bus', 'Car', 'Walking'],
    [8, 26, 50, 16],
    [14, 24, 45, 17],
    [21, 23, 38, 18],
    'the transport authority',
    'a change to your bus route has made it difficult to arrive at work on time',
  ],
  sleep: [
    'Average errors on a classroom task (number)',
    ['Early class', 'Later class', 'Control group'],
    [12, 11, 12],
    [11, 7, 12],
    [10, 5, 11],
    'the school principal',
    'your family is affected by a proposed change in school starting times',
  ],
  energy: [
    'Household electricity consumption (kWh per month)',
    ['Heating', 'Cooking', 'Lighting'],
    [240, 90, 58],
    [205, 98, 46],
    [164, 105, 35],
    'your electricity supplier',
    'your bill has increased despite a fall in your electricity use',
  ],
  design: [
    'Minutes to set up a device (mean)',
    ['New users', 'Returning users', 'Technicians'],
    [34, 18, 9],
    [26, 15, 8],
    [19, 12, 8],
    'the product support team',
    'the controls on a new device are difficult for an older relative to use',
  ],
  'art-funding': [
    'Arts funding by project type (thousands of pounds)',
    ['Festival', 'Local groups', 'Workshops'],
    [85, 18, 12],
    [72, 30, 17],
    [55, 48, 24],
    'a local arts foundation',
    'your community group is seeking support for an affordable weekend workshop',
  ],
  'housing-density': [
    'New homes completed (number)',
    ['Flats', 'Terraced houses', 'Detached houses'],
    [110, 85, 42],
    [158, 91, 39],
    [220, 80, 32],
    'the planning department',
    'a new housing development may affect public access to a courtyard',
  ],
  migration: [
    'Residents by age group (thousands)',
    ['Under 18', '18 to 64', '65 and over'],
    [21, 61, 18],
    [19, 57, 24],
    [16, 52, 32],
    'the council',
    'a local service has become less suitable for the changing population of your area',
  ],
  automation: [
    'Staff hours per week by task',
    ['Routine checks', 'Investigations', 'Training'],
    [160, 75, 15],
    [104, 113, 33],
    [66, 147, 37],
    'your department manager',
    'you need further training after the introduction of new accounting software',
  ],
  feedback: [
    'Learners completing each task (%)',
    ['First attempt', 'After feedback', 'Delayed test'],
    [48, 70, 55],
    [51, 83, 63],
    [57, 89, 78],
    'your course tutor',
    'the timing of feedback has made it difficult to revise your assignments',
  ],
  'remote-work': [
    'Monthly operating costs (thousands of pounds)',
    ['Office rent', 'Equipment', 'Remote support'],
    [40, 12, 3],
    [27, 18, 9],
    [19, 17, 16],
    'your employer',
    'working from home has led to unexpected expenses that the standard allowance does not cover',
  ],
  risk: [
    'Equipment failures per 1,000 units',
    ['Factory A', 'Factory B', 'Factory C'],
    [12, 10, 8],
    [8, 9, 6],
    [4, 9, 5],
    'the manufacturer',
    'a product failure has interrupted an event organised by your group',
  ],
  capstone: [
    'Time spent waiting for a service (minutes)',
    ['Urban branches', 'Rural branches', 'Regional mean'],
    [31, 34, 32],
    [24, 35, 28],
    [17, 38, 24],
    'the project coordinator',
    'a service trial has reduced waiting times at some branches but made access harder at yours',
  ],
};

export function writingWorkshop(id: string, track: Track): Partial<Study> | undefined {
  const chart = topics[id];
  if (!chart) return;
  const [title, names, start, middle, end, recipient, situation] = chart;
  if (track === 'General Training')
    return {
      title: '正式书信 · 说明问题并提出请求',
      exam: 'Writing Task 1',
      minWords: 150,
      task: '请在约 20 分钟内用英文写一封至少 150 词的信。明确收信人和来意，分段回应题目列出的三个任务点，提出可执行的下一步。',
      method:
        '读题后把三个动作分别写在草稿上。第一段直接说明原因，中间提供时间或影响等细节，结尾写明期待的具体行动和回复方式。',
      demo: 'I am writing to ask whether an alternative arrangement is available.',
      meaning: '我写信想询问是否有其他安排。whether 后用陈述语序，适合向机构询问。',
      contrast: 'I would be grateful if you could confirm the next steps in writing.',
      note: '如能书面确认后续步骤，我将不胜感激。结尾可以给出明确请求，并用礼貌措辞。',
      packs: [
        write(
          'Write to ' +
            recipient +
            '. Explain your situation, describe its effect on you and request a specific change.',
          'State the reason for writing. Give one example of the impact. Propose a workable change and ask for a reply.',
          '开头交代写信目的，中间解释实际影响，结尾提出具体改动。',
          'Imagine that ' + situation + '.',
        ),
        write(
          'Write to ' +
            recipient +
            '. Describe your earlier enquiry, explain what is still unclear and suggest a time to discuss it.',
          'Refer to your first message. Identify the missing information. Offer two possible times for a conversation.',
          '重点是跟进前信。要写清仍未解决的问题和适合联系的时段。',
          'You sent an enquiry last week because ' +
            situation +
            '. You have not received a complete answer.',
        ),
      ],
    };
  function table(year: number, columns: number[][]) {
    const rows = names.map((name, i) => [name, ...columns.map((column) => column[i])].join(' | '));
    const first = columns[0],
      last = columns[2];
    const change = last.map((v, i) => Math.abs(v - first[i]));
    const index = change.indexOf(Math.max(...change));
    const line =
      names[index] +
      ' showed the largest absolute change, moving from ' +
      first[index] +
      ' to ' +
      last[index] +
      '.';
    return write(
      'Summarise the main features of the table. Compare the categories and support your overview with figures.',
      line + ' Compare the remaining categories and check whether the ranking changed.',
      '先概括整体变化，再用首尾数据比较。变化幅度最大的一项是 ' +
        names[index] +
        '。注意表格标题中的计量单位。',
      [title, 'Category | ' + year + ' | ' + (year + 2) + ' | ' + (year + 4), ...rows].join('\n'),
    );
  }
  return {
    title: '数据概述 · 趋势与幅度',
    exam: 'Writing Task 1',
    minWords: 150,
    task: '根据下表用英语写至少 150 词，建议用时 20 分钟。交代统计对象和单位，给出总体趋势，再分组比较具体数字。表中数据为练习示例。',
    method:
      '横向比较同一项目的起止值，纵向比较同一年各项排名。先写总览，再挑最突出的变化举证。只描述表中可见的趋势。',
    demo: 'The figure rose from 30 to 45, an increase of 15.',
    meaning: '数值从 30 升至 45，增加了 15。from 和 to 交代起点与终点。',
    contrast: 'The figure rose by 15, whereas the other category remained stable.',
    note: '前一项上升了 15，另一项保持稳定。by 表示增加量，whereas 在同一句中引出对照。',
    packs: [table(2016, [start, middle, end]), table(2019, [middle, end, start])],
  };
}
