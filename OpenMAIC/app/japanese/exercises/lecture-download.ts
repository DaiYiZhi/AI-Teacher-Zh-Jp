import type { LectureCourse } from '@/lib/japanese-classroom/lecture-course';
import type { LecturePaper } from '@/lib/japanese-classroom/lecture-exercises';
import {
  paperCode,
  renderLectureHandoutPdf,
  renderLecturePdf,
  type Edition,
} from '@/lib/japanese-classroom/lecture-pdf';

// These are application assets. Export works without a font CDN or a PDF service.
const japanese = new URL(
  '@fontsource/noto-serif-jp/files/noto-serif-jp-japanese-500-normal.woff2',
  import.meta.url,
);
const chinese = new URL(
  '@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2',
  import.meta.url,
);
const supplements: [string, URL][] = [
  [
    '糨',
    new URL('@fontsource/noto-sans-sc/files/noto-sans-sc-46-400-normal.woff2', import.meta.url),
  ],
  [
    '煳',
    new URL('@fontsource/noto-sans-sc/files/noto-sans-sc-57-400-normal.woff2', import.meta.url),
  ],
  [
    '阄',
    new URL('@fontsource/noto-sans-sc/files/noto-sans-sc-27-400-normal.woff2', import.meta.url),
  ],
];

export async function downloadLecture(paper: LecturePaper, edition: Edition) {
  const content = JSON.stringify(paper.questions);
  const urls = [
    japanese,
    chinese,
    ...supplements.filter(([c]) => content.includes(c)).map(([, url]) => url),
  ];
  const fonts = await Promise.all(
    urls.map(async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('印刷字体加载失败，请重试或使用浏览器打印。');
      return new Uint8Array(await response.arrayBuffer());
    }),
  );
  const bytes = await renderLecturePdf(paper, edition, fonts);
  const { unitId, part, variant } = paper.config;
  const link = document.createElement('a');
  const label = edition === 'student' ? '学生卷与答题卡' : '答案与解析';
  link.href = URL.createObjectURL(
    new Blob([Uint8Array.from(bytes).buffer], { type: 'application/pdf' }),
  );
  link.download = `${unitId}-第${part}课-卷${variant}-${paperCode(paper)}-${label}.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export async function downloadLectureHandout(course: LectureCourse) {
  const content = JSON.stringify(course);
  const urls = [
    japanese,
    chinese,
    ...supplements.filter(([c]) => content.includes(c)).map(([, url]) => url),
  ];
  const fonts = await Promise.all(
    urls.map(async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('印刷字体加载失败，请重试或使用浏览器打印。');
      return new Uint8Array(await response.arrayBuffer());
    }),
  );
  const bytes = await renderLectureHandoutPdf(course, fonts);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([Uint8Array.from(bytes).buffer], { type: 'application/pdf' }),
  );
  link.download = `${course.unitId}-第${course.part}讲-大课板书讲义.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
