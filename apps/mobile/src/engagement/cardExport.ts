import { Platform, Share } from 'react-native';

/** Turning the drawn card into a PNG and handing it to the phone's share sheet (WhatsApp status, Instagram story and so on). */

/** A picture on the web as a data URI, so it is drawn into the saved image. Null if it can't be fetched. */
export async function asDataUri(url: string): Promise<string | null> {
    try {
        const blob = await (await fetch(url)).blob();
        return await new Promise((resolve) => { const r = new FileReader(); r.onloadend = () => resolve(typeof r.result === 'string' ? r.result : null); r.onerror = () => resolve(null); r.readAsDataURL(blob); });
    } catch { return null; }
}

/** The SVG as PNG base64 (no "data:" prefix). */
export function toPng(svg: any, width: number, height: number): Promise<string> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('The picture took too long. Try again.')), 12_000);
        const done = (b64: string) => { clearTimeout(timer); resolve(b64.replace(/^data:image\/png;base64,/, '')); };
        if (Platform.OS !== 'web') {
            if (!svg?.toDataURL) { clearTimeout(timer); reject(new Error('This version of the app can’t draw the picture.')); return; }
            svg.toDataURL(done, { width, height });
            return;
        }
        // On the web the ref is the <svg> element itself.
        const node: any = svg?.elementRef?.current ?? svg;
        const copy = node.cloneNode(true);
        copy.setAttribute('width', String(width)); copy.setAttribute('height', String(height)); copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        const img = new (window as any).Image();
        img.onload = () => { const c = document.createElement('canvas'); c.width = width; c.height = height; c.getContext('2d')!.drawImage(img, 0, 0, width, height); done(c.toDataURL('image/png')); };
        img.onerror = () => { clearTimeout(timer); reject(new Error('Couldn’t draw the picture.')); };
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
    });
}

export async function shareImage(base64: string): Promise<void> {
    if (Platform.OS === 'web') {
        const a = document.createElement('a'); a.href = `data:image/png;base64,${base64}`; a.download = 'moneywise-card.png'; a.click();
        return;
    }
    // Loaded here so builds without these modules show a message instead of crashing.
    const FS = require('expo-file-system/legacy');
    const Sharing = require('expo-sharing');
    const uri = `${FS.cacheDirectory}moneywise-card.png`;
    await FS.writeAsStringAsync(uri, base64, { encoding: 'base64' });
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this phone.');
    await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share my card' });
}

export async function shareLink(url: string, message: string): Promise<void> {
    if (Platform.OS === 'web') { await navigator.clipboard.writeText(url); window.alert(`Link copied:\n${url}`); return; }
    await Share.share(Platform.OS === 'ios' ? { url, message } : { message: `${message}\n${url}` });
}

/** The phone's print dialog (which can also save a PDF), with the card filling an A4 page. */
export async function printImage(base64: string): Promise<void> {
    const html = `<html><head><meta charset="utf-8"><style>@page{size:A4;margin:0}html,body{margin:0;padding:0}img{display:block;width:100%;height:100%;object-fit:contain}</style></head><body><img src="data:image/png;base64,${base64}"></body></html>`;
    if (Platform.OS === 'web') {
        const w = window.open('', '_blank');
        if (!w) throw new Error('Allow pop-ups to print.');
        w.document.write(html); w.document.close(); setTimeout(() => w.print(), 400);
        return;
    }
    // Loaded here so builds without this module show a message instead of crashing.
    await require('expo-print').printAsync({ html });
}
