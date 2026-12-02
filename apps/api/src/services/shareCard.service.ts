import { createHmac } from 'crypto';
import { supabase } from '../lib/supabase';
import { getFrontendUrl } from '../utils/frontendUrl';
import { lusakaDay } from './progress.service';

/**
 * Share links that unfurl as a picture. The app draws the person's card, sends it here, and gets back a link; chat apps read the
 * link's preview tags and show the card. The link carries nothing about who it is beyond what is drawn on the card, and the app only
 * draws habit figures (never money).
 *
 * One file per person per day, overwritten on a second share, so storage can't be filled up.
 */
const BUCKET = 'share-cards';
const MAX_BYTES = 900_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const SHARE_TOKEN = /^[a-f0-9]{32}$/;

export class ShareError extends Error {
    constructor(message: string, public httpStatus = 400) { super(message); }
}

export const shareToken = (userId: string, day: string) => createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY || 'share').update(`${userId}|${day}`).digest('hex').slice(0, 32);

export function readPng(base64: unknown): Buffer {
    const text = typeof base64 === 'string' ? base64.replace(/^data:image\/png;base64,/, '').replace(/\s+/g, '') : '';
    const buf = Buffer.from(text, 'base64');
    if (buf.length < 100 || !buf.subarray(0, 8).equals(PNG)) throw new ShareError('That picture could not be read.');
    if (buf.length > MAX_BYTES) throw new ShareError('That picture is too big.', 413);
    return buf;
}

export const pictureUrl = (token: string) => supabase.storage.from(BUCKET).getPublicUrl(`${token}.png`).data.publicUrl;

export async function createShareLink(userId: string, base64: unknown) {
    const buf = readPng(base64);
    const token = shareToken(userId, lusakaDay());
    const { error } = await supabase.storage.from(BUCKET).upload(`${token}.png`, buf, { contentType: 'image/png', upsert: true, cacheControl: '300' });
    if (error) throw new Error(error.message);
    return { url: `${getFrontendUrl()}/api/s/${token}` };
}

const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The page behind a shared link: preview tags for chat apps, and the card with a button for whoever opens it. */
export function sharePage(token: string): string {
    const image = attr(pictureUrl(token));
    const app = attr(getFrontendUrl());
    const title = 'My money streak on MoneyWise';
    const text = 'Come and build your money habit with me.';
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="robots" content="noindex">
<meta property="og:type" content="website"><meta property="og:site_name" content="MoneyWise"><meta property="og:title" content="${title}">
<meta property="og:description" content="${text}"><meta property="og:image" content="${image}"><meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="800"><meta property="og:image:height" content="420">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${image}">
<style>body{margin:0;background:#0b1220;color:#fff;font-family:system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;gap:20px;padding:16px;box-sizing:border-box}
img{width:100%;max-width:600px;border-radius:20px}a{background:#fff;color:#0b57d0;font-weight:700;text-decoration:none;border-radius:999px;padding:14px 28px}</style></head>
<body><img src="${image}" alt="${title}"><a href="${app}">Start your own streak</a></body></html>`;
}
