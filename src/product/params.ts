import { getTheme } from './themes';

export const MSG_MAX = 40;
export const FROM_MAX = 24;

/**
 * Untrusted text from the URL. It is only ever rendered with textContent,
 * but we still normalise it: strip control / bidi-override characters,
 * collapse whitespace and cap the length (by code point, emoji-safe).
 */
export function cleanText(raw: string | null | undefined, max: number): string {
  if (!raw) return '';
  const s = raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...s].slice(0, max).join('');
}

export interface ShareParams {
  msg: string;
  from: string;
  theme: string;
}

export function readParams(search = location.search): ShareParams & { lang: string | null } {
  const q = new URLSearchParams(search);
  return {
    msg: cleanText(q.get('msg') ?? q.get('m'), MSG_MAX),
    from: cleanText(q.get('from'), FROM_MAX),
    theme: getTheme(q.get('theme')).id,
    lang: q.get('lang'),
  };
}

/** Public link for the current greeting (debug / test params are dropped). */
export function buildShareURL(p: ShareParams, base = location.origin + location.pathname): string {
  const q = new URLSearchParams();
  if (p.msg) q.set('msg', p.msg);
  if (p.from) q.set('from', p.from);
  if (p.theme && p.theme !== 'classic') q.set('theme', p.theme);
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}

/** Keep the address bar in sync so copying it from the browser also works. */
export function syncAddressBar(p: ShareParams) {
  const keep = new URLSearchParams(location.search);
  for (const k of ['msg', 'm', 'from', 'theme']) keep.delete(k);
  const share = new URL(buildShareURL(p));
  keep.forEach((v, k) => share.searchParams.set(k, v));
  history.replaceState(history.state, '', share.pathname + share.search + location.hash);
}
