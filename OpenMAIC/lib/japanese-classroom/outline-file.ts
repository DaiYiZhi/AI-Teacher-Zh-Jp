import type JSZipTypes from 'jszip';

const WORD_NAMESPACES = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
]);
const XML_LIMIT = 8 * 1024 * 1024;

function paragraphText(node: Element): string {
  if (WORD_NAMESPACES.has(node.namespaceURI || '')) {
    switch (node.localName) {
      case 'del':
      case 'moveFrom':
      case 'instrText':
      case 'pPr':
      case 'rPr':
        return '';
      case 't':
        return node.textContent || '';
      case 'tab':
        return '\t';
      case 'br':
      case 'cr':
        return '\n';
    }
  }
  return Array.from(node.children, paragraphText).join('');
}

export function wordOutline(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const body = Array.from(doc.getElementsByTagNameNS('*', 'body')).find((n) =>
    WORD_NAMESPACES.has(n.namespaceURI || ''),
  );
  if (!body || doc.getElementsByTagNameNS('*', 'parsererror').length)
    throw new Error('Word 正文损坏，无法读取。');
  function blocks(node: Element): string[] {
    if (WORD_NAMESPACES.has(node.namespaceURI || '')) {
      if (node.localName === 'del' || node.localName === 'moveFrom') return [];
      if (node.localName === 'p') {
        const value = paragraphText(node).trim();
        if (!value) return [];
        const style =
          node
            .getElementsByTagNameNS(node.namespaceURI, 'pStyle')[0]
            ?.getAttributeNS(node.namespaceURI, 'val') || '';
        const level = /^(?:Heading|标题)\s*([1-6])$/iu.exec(style)?.[1];
        return [level ? '#'.repeat(Number(level)) + ' ' + value : value];
      }
      if (node.localName === 'tr') {
        const cells = Array.from(node.children).filter((el) => el.localName === 'tc');
        if (cells.length) return [cells.map((cell) => blocks(cell).join(' / ')).join(' | ')];
      }
    }
    return Array.from(node.children).flatMap(blocks);
  }
  return blocks(body).join('\n').trim();
}

export async function readOutlineFile(file: File): Promise<string> {
  const suffix = file.name.split('.').at(-1)?.toLowerCase();
  let raw: string;
  if (suffix === 'docx') {
    if (file.size > 16 * 1024 * 1024)
      throw new Error('Word 文档超过 16 MB，请先另存一份以文字和表格为主的大纲。');
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await file.arrayBuffer()).catch(() => {
      throw new Error('无法打开 DOCX，请在 Word 中另存为未加密的 .docx。');
    });
    const document = zip.file('word/document.xml');
    if (!document) throw new Error('这个文件缺少 Word 正文。请另存为 .docx。');
    const bytes = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      // JSZip exposes the per-entry stream at runtime; its declarations only
      // type the equivalent stream helper on the archive.
      const stream = (
        document as typeof document & {
          internalStream(type: 'uint8array'): JSZipTypes.JSZipStreamHelper<Uint8Array>;
        }
      ).internalStream('uint8array');
      const chunks: Uint8Array[] = [];
      let size = 0;
      stream
        .on('data', (chunk) => {
          size += chunk.length;
          if (size > XML_LIMIT) {
            stream.pause();
            reject(new Error('Word 正文过长，请按单元拆分后导入。'));
            return;
          }
          chunks.push(chunk);
        })
        .on('error', reject)
        .on('end', () => {
          const bytes = new Uint8Array(size);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
          }
          resolve(bytes);
        })
        .resume();
    });
    raw = wordOutline(decodeText(bytes));
  } else if (suffix === 'json' && file.name.toLowerCase() === 'item_index.json') {
    throw new Error('item_index.json 是复习索引。请选择级别目录里的单元文件，例如 N4-01.json。');
  } else if (suffix === 'md' || suffix === 'markdown' || suffix === 'txt' || suffix === 'json') {
    if (file.size > 1024 * 1024) throw new Error('文本超过 1 MB，请按单元拆分后导入。');
    raw = decodeText(new Uint8Array(await file.arrayBuffer()));
  } else throw new Error('请选择课库单元 .json、.md、.markdown、.txt 或 .docx 格式的大纲。');
  const result = raw.replace(/\r\n?/g, '\n').trim();
  if (!result) throw new Error('没有读到正文。请使用包含文字或表格的文档。');
  return result;
}

function decodeText(bytes: Uint8Array<ArrayBuffer>) {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error('文字编码无法识别，可另存为 UTF-8 文本或 DOCX。');
  }
}
