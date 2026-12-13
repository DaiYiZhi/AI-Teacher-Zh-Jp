'use client';

import dynamic from 'next/dynamic';

// The selected unit and drafts belong to this browser, never to the Japanese SRS.
const Room = dynamic(() => import('./room'), {
  ssr: false,
  loading: () => <p className="p-8">正在打开英语课堂…</p>,
});
export function EnglishEntry() {
  return <Room />;
}
