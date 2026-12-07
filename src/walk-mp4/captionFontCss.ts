import subsetUrl from './NotoSansJP-saturday-subset.woff2';
import { SATURDAY_JP_CAPTION_SCRIPT } from './saturdayJpCaptions';

let pending: Promise<string> | null = null;

/** Inlines the Saturday subset so a captured frame can paint kanji without a remote font. */
export function captionFontEmbedCss(): Promise<string> {
  pending ??= buildCaptionFontEmbedCss();
  return pending;
}

async function buildCaptionFontEmbedCss(): Promise<string> {
  const response = await fetch(subsetUrl);
  if (!response.ok) throw new Error('Could not load the Japanese caption font.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  const { fontFamily, fontWeight } = SATURDAY_JP_CAPTION_SCRIPT;
  return `@font-face{font-family:"${fontFamily}";font-style:normal;font-weight:${fontWeight};src:url(data:font/woff2;base64,${btoa(binary)}) format("woff2");}`;
}
