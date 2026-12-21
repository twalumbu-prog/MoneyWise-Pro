import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { cashbookService, momoCaptureService } from 'core';
import type { MomoSuggestedAnswer } from 'core';

interface Props {
    entry: { id: string; account_id?: string | null; debt_tag?: string | null; accounts?: { code?: string | null } | null };
    organizationId: string | null | undefined;
    disabled: boolean;
    onAccount: (accountId: string) => void;
    onPassThrough: () => void;
    /** A loan needs to know who it is with, so the page asks. */
    onLoan: (debtTag: string) => void;
    /** The entry changed here (a transfer, or an undo): read the ledger again. */
    onChanged: () => void | Promise<void>;
}

/**
 * For a transaction captured from a message: what MoneyWise thinks it is, with the reason, one click to accept. Once it has
 * been classified without asking, it says so and offers an undo. Shows nothing for any other entry.
 */
export function EntrySuggestion({ entry, organizationId, disabled, onAccount, onPassThrough, onLoan, onChanged }: Props) {
    const queryClient = useQueryClient();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const open = !entry.debt_tag && (!entry.account_id || entry.accounts?.code === 'QB-SUSPENSE');
    const { data: all } = useQuery({
        queryKey: ['capture-suggestions', organizationId], queryFn: () => momoCaptureService.suggestions(),
        enabled: !!organizationId && open, staleTime: 60_000, retry: false,
    });
    const { data: filed } = useQuery({
        queryKey: ['auto-filed', organizationId, entry.id], queryFn: () => momoCaptureService.autoFiled(entry.id),
        enabled: !!organizationId && !open, staleTime: 60_000, retry: false,
    });

    const run = async (work: () => Promise<unknown>) => {
        setBusy(true); setError(null);
        try {
            await work();
            await onChanged();
            void queryClient.invalidateQueries({ queryKey: ['auto-filed', organizationId, entry.id] });
            void queryClient.invalidateQueries({ queryKey: ['capture-suggestions', organizationId] });
        } catch (e: any) { setError(e?.message || 'That could not be saved. Try again.'); } finally { setBusy(false); }
    };
    const accept = (a: MomoSuggestedAnswer) => {
        if (a.kind === 'PASS_THROUGH') onPassThrough();
        else if (a.kind === 'TRANSFER' && a.walletId) void run(() => cashbookService.markTransfer(entry.id, a.walletId!));
        else if (a.kind === 'LOAN' && a.debtTag) onLoan(a.debtTag);
        else if (a.accountId) onAccount(a.accountId);
    };
    const failed = error && <p role="alert" className="mt-1 text-[10px] text-[#B3261E]">{error}</p>;

    if (!open) {
        return filed ? (
            <div className="mt-2 rounded-lg border border-[#C4C7C5] bg-white px-3 py-2">
                <div className="flex items-center justify-between gap-3">
                    <p className="text-[11px] text-[#1F1F1F]"><b>Classified automatically.</b> {filed.reason}</p>
                    <button type="button" disabled={busy || disabled} onClick={() => run(() => momoCaptureService.undoAutoFiled(entry.id))}
                        className="text-[11px] font-bold text-[#0B57D0] hover:underline disabled:opacity-50">Undo</button>
                </div>
                {failed}
            </div>
        ) : null;
    }
    const s = all?.find((x) => x.entryId === entry.id);
    if (!s) return null;
    // The page already has its own "Just passing through" button right below.
    const others = s.options.filter((o) => o.kind !== 'PASS_THROUGH').slice(0, s.best ? 2 : 3);
    if (!s.best && others.length === 0) return null;
    return (
        <div className="mt-2 rounded-lg border border-[#C2D7F8] bg-[#F6FAFF] px-3 py-2.5">
            <p className="text-[10px] font-bold text-[#0B57D0]">{s.best ? 'Looks like' : 'Not sure. Is it one of these?'}</p>
            {s.best && (
                <button type="button" disabled={busy || disabled} onClick={() => accept(s.best!)}
                    className="mt-1.5 flex w-full items-center justify-between gap-3 rounded-lg border border-[#C4C7C5] bg-white px-3 py-2 text-left hover:bg-[#F0F4F9] disabled:opacity-50">
                    <span className="min-w-0">
                        <span className="block truncate text-[12px] font-bold text-[#1F1F1F]">{s.best.label}</span>
                        <span className="block text-[10px] text-[#5F6368]">{s.reason}</span>
                    </span>
                    <span className="flex-shrink-0 text-[11px] font-bold text-[#0B57D0]">Use this</span>
                </button>
            )}
            {others.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {others.map((a) => (
                        <button key={a.answer} type="button" disabled={busy || disabled} onClick={() => accept(a)}
                            className="max-w-full truncate rounded-lg border border-[#C4C7C5] bg-white px-2.5 py-1.5 text-[11px] text-[#1F1F1F] hover:bg-[#F0F4F9] disabled:opacity-50">{a.label}</button>
                    ))}
                </div>
            )}
            {failed}
        </div>
    );
}
