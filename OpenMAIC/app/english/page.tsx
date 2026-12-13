import type { Metadata } from 'next';
import { EnglishEntry } from './entry';

export const metadata: Metadata = { title: '英语私教 · 分级英语与雅思' };
export default function EnglishPage() {
  return <EnglishEntry />;
}
