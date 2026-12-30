import { useEffect, useState } from 'react';
import { Droplets, Smartphone, Tv, Wifi, Zap } from 'lucide-react-native';
import { billsService } from 'core';
import type { BillPayment, BillsStatus } from 'core';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';

export type Category = 'airtime' | 'data' | 'water' | 'tv' | 'electricity';

export const CATEGORIES: { value: Category; label: string; account: string; hint: string; provider: string; Icon: typeof Smartphone }[] = [
    { value: 'airtime', label: 'Airtime', account: 'Phone number', hint: '097XXXXXXX', provider: 'Network', Icon: Smartphone },
    { value: 'data', label: 'Data', account: 'Phone number', hint: '096XXXXXXX', provider: 'Network', Icon: Wifi },
    { value: 'electricity', label: 'Electricity', account: 'Meter number', hint: 'ZESCO meter number', provider: 'Company', Icon: Zap },
    { value: 'water', label: 'Water', account: 'Account number', hint: 'Water account number', provider: 'Water company', Icon: Droplets },
    { value: 'tv', label: 'TV', account: 'Smartcard number', hint: 'Smartcard or account number', provider: 'TV provider', Icon: Tv },
];

export const categoryOf = (c?: string) => CATEGORIES.find((x) => x.value === c);
export const isPhone = (c: Category) => c === 'airtime' || c === 'data';
export const groupDigits = (x: string) => String(x).replace(/(\d{4})(?=\d)/g, '$1 ');
export const tokenOf = (p: BillPayment): { code: string; units: string } | null => {
    const t = p?.last_response?.providerData?.tokens?.[0];
    return t?.code ? { code: String(t.code), units: String(t.units ?? '') } : null;
};
export const holderOf = (p: BillPayment): string | null => p?.last_response?.providerData?.customerName ?? null;
export const describeAccount = (a: any): string => (typeof a === 'string' ? a : a?.providerData?.customerName || a?.accountName || a?.name || a?.customerName || a?.customer?.name || 'Account found');

export const STATUS_WORDS: Record<BillPayment['status'], string> = { SUCCESSFUL: 'Successful', FAILED: 'Failed', PENDING: 'Pending', CREATED: 'Pending', UNKNOWN: 'Being checked' };
export const STATUS_COLOURS: Record<BillPayment['status'], string> = { SUCCESSFUL: '#059669', FAILED: '#B42318', PENDING: '#B45309', CREATED: '#B45309', UNKNOWN: '#B45309' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "26 Dec" (with the year when it isn't this one). */
export const shortDate = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`}`;
};

/** "26 Dec, 14:05". */
export const shortDateTime = (iso: string) => {
    const d = new Date(iso);
    const two = (n: number) => String(n).padStart(2, '0');
    return Number.isNaN(d.getTime()) ? '' : `${shortDate(iso)}, ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** One entry per number already paid successfully, newest first. */
export function payAgain(history: BillPayment[], limit = 4): BillPayment[] {
    const seen = new Set<string>();
    const out: BillPayment[] = [];
    for (const p of history) {
        if (p.status !== 'SUCCESSFUL' || !categoryOf(p.category)) continue;
        const k = `${p.category}:${p.account_number}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(p);
        if (out.length >= limit) break;
    }
    return out;
}

export function useBillsStatus() {
    const { organizationId } = useAuth();
    return useQuery<BillsStatus>({ queryKey: ['bills', 'status', organizationId], queryFn: () => billsService.status(), enabled: !!organizationId, staleTime: 60_000, retry: false });
}

export function useBillsHistory(enabled: boolean) {
    const { organizationId } = useAuth();
    return useQuery({ queryKey: ['bills', 'history', organizationId], queryFn: () => billsService.history(), enabled: enabled && !!organizationId, retry: false });
}

/**
 * The key that stops one purchase being charged twice. The same product, account and amount keep the same key until the
 * server has answered, even if the screen is left and opened again after a timeout.
 */
const keys = new Map<string, string>();
export const purchaseKey = (signature: string) => {
    let k = keys.get(signature);
    if (!k) { k = `bill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`; keys.set(signature, k); }
    return k;
};
export const forgetPurchaseKey = (signature: string) => { keys.delete(signature); };

/** True for a moment after `flash()`, for "Copied". */
export function useFlash(): [boolean, () => void] {
    const [on, setOn] = useState(false);
    useEffect(() => {
        if (!on) return;
        const t = setTimeout(() => setOn(false), 1800);
        return () => clearTimeout(t);
    }, [on]);
    return [on, () => setOn(true)];
}
