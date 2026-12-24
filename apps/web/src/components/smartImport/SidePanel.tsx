import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Send, Sparkles, Undo2, User } from 'lucide-react';
import type { Op, SessionView, SourceRef } from './api';

/** The side panel: what needs an answer (To check), the assistant, and every change with undo. */

export type SideTab = 'check' | 'assistant' | 'changes';
const SEV_ICON = { block: AlertTriangle, check: AlertTriangle, info: Info };
const SEV_TONE = { block: 'text-[#B31412]', check: 'text-[#B06000]', info: 'text-[#5F6368]' };

/** An answer that is a figure, such as an exchange rate. */
const NumberAnswer: React.FC<{ label: string; busy: boolean; onSave: (n: number) => void }> = ({ label, busy, onSave }) => {
    const [v, setV] = useState('');
    const n = Number(v.replace(/,/g, ''));
    const ok = v.trim() !== '' && Number.isFinite(n) && n > 0;
    return (
        <form className="mt-2 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (ok && !busy) onSave(n); }}>
            <label className="flex items-center gap-2 text-xs text-[#444746]">{label}
                <input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="e.g. 27.50" className="h-8 w-24 rounded-lg border border-[#747775] bg-white px-2 text-sm text-[#1F1F1F] focus:border-[#0B57D0] focus:outline-none" />
            </label>
            <button type="submit" disabled={!ok || busy} className="h-8 rounded-full bg-[#0B57D0] px-3 text-xs font-semibold text-white disabled:opacity-40">Use</button>
        </form>
    );
};

export const SidePanel: React.FC<{
    view: SessionView;
    tab: SideTab;
    setTab: (t: SideTab) => void;
    onOps: (ops: Op[], opts?: { label?: string; chatId?: string }) => void;
    onShow: (src: SourceRef) => void;
    onUndo: (logId: string) => void;
    onChat: (msg: string) => Promise<void>;
    onDismiss: (chatId: string) => void;
    busy: boolean;
    readOnly: boolean;
}> = ({ view, tab, setTab, onOps, onShow, onUndo, onChat, onDismiss, busy, readOnly }) => {
    const issues = view.normalised.issues;
    const open = issues.filter((i) => i.severity !== 'info').length;
    return (
        <aside className="flex min-h-[420px] flex-col rounded-[20px] border border-[rgba(116,119,117,0.22)] bg-[#F8FAFD]">
            <div role="tablist" className="flex gap-1 border-b border-[rgba(116,119,117,0.22)] p-2">
                {([['check', `To check${open ? ` · ${open}` : ''}`], ['assistant', 'Assistant'], ['changes', `Changes${view.log.length ? ` · ${view.log.length}` : ''}`]] as [SideTab, string][]).map(([t, l]) => (
                    <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)}
                        className={`h-9 flex-1 rounded-full text-xs font-semibold ${tab === t ? 'bg-[#D3E3FD] text-[#041E49]' : 'text-[#444746] hover:bg-[#E9EEF6]'}`}>{l}</button>
                ))}
            </div>
            <div className="flex-1 overflow-y-auto p-3" style={{ maxHeight: 'calc(100vh - 300px)' }}>
                {tab === 'check' && (
                    issues.length ? (
                        <ul className="space-y-2">
                            {issues.map((i) => {
                                const Icon = SEV_ICON[i.severity];
                                return (
                                    <li key={i.id} className="rounded-2xl bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
                                        <div className="flex gap-2">
                                            <Icon size={16} className={`mt-0.5 flex-shrink-0 ${SEV_TONE[i.severity]}`} />
                                            <div className="min-w-0 flex-1">
                                                <p className="text-sm font-semibold text-[#1F1F1F]">{i.title}</p>
                                                {i.detail && <p className="mt-0.5 text-xs text-[#5F6368]">{i.detail}</p>}
                                                {!readOnly && i.input && <NumberAnswer label={i.input.label} busy={busy} onSave={(n) => onOps([{ op: 'set_sheet', sheet: i.input!.sheet, patch: { [i.input!.field]: n } }], { label: `${i.title} → ${n}` })} />}
                                                <div className="mt-2 flex flex-wrap gap-1.5">
                                                    {!readOnly && i.suggestions.map((s, k) => (
                                                        <button key={k} type="button" disabled={busy} onClick={() => onOps(s.ops, { label: `${i.title} → ${s.label}` })}
                                                            className="rounded-full bg-[#D3E3FD] px-3 py-1 text-xs font-semibold text-[#041E49] hover:bg-[#C2D7FA] disabled:opacity-50">{s.label}</button>
                                                    ))}
                                                    {i.where && <button type="button" onClick={() => onShow(i.where!)} className="rounded-full px-3 py-1 text-xs font-semibold text-[#0B57D0] hover:bg-[#E8F0FE]">Show in file</button>}
                                                </div>
                                            </div>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <div className="flex flex-col items-center py-10 text-center text-sm text-[#5F6368]"><CheckCircle2 className="mb-2 text-[#137333]" />Nothing to check. Review the records, then import.</div>
                    )
                )}
                {tab === 'assistant' && <Assistant view={view} onChat={onChat} onApply={(ops, chatId, label) => onOps(ops, { chatId, label })} onDismiss={onDismiss} busy={busy} readOnly={readOnly} />}
                {tab === 'changes' && (
                    view.log.length ? (
                        <ol className="space-y-1.5">
                            {[...view.log].reverse().map((e, idx) => {
                                const later = idx;
                                return (
                                    <li key={e.id} className="flex items-start gap-2 rounded-xl bg-white px-3 py-2 text-xs">
                                        {e.by === 'assistant' ? <Sparkles size={14} className="mt-0.5 text-[#0B57D0]" /> : <User size={14} className="mt-0.5 text-[#5F6368]" />}
                                        <div className="min-w-0 flex-1">
                                            <p className="text-[#1F1F1F]">{e.label}</p>
                                            <p className="text-[#9AA0A6]">{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                                        </div>
                                        {!readOnly && (
                                            <button type="button" disabled={busy} onClick={() => onUndo(e.id)} title={later ? `Also undoes the ${later} change${later === 1 ? '' : 's'} after it` : 'Undo'}
                                                className="inline-flex items-center gap-1 rounded-full px-2 py-1 font-semibold text-[#0B57D0] hover:bg-[#E8F0FE] disabled:opacity-50"><Undo2 size={12} /> Undo{later ? ` (+${later})` : ''}</button>
                                        )}
                                    </li>
                                );
                            })}
                        </ol>
                    ) : <p className="py-10 text-center text-sm text-[#5F6368]">Your changes show here, each with an undo. The original file is never changed.</p>
                )}
            </div>
        </aside>
    );
};

const PROMPTS = ['What is this file?', 'Why is a row left out?', 'Use Rent for every “shop rent” row'];

const Assistant: React.FC<{
    view: SessionView; onChat: (m: string) => Promise<void>; onApply: (ops: Op[], chatId: string, label?: string) => void; onDismiss: (id: string) => void; busy: boolean; readOnly: boolean;
}> = ({ view, onChat, onApply, onDismiss, busy, readOnly }) => {
    const [msg, setMsg] = useState('');
    const end = useRef<HTMLDivElement>(null);
    useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [view.chat.length]);
    if (!view.aiAvailable) return <p className="py-10 text-center text-sm text-[#5F6368]">The assistant isn’t available right now. Everything else works: label rows and columns and fix figures by hand.</p>;
    const send = async (text: string) => { if (!text.trim() || busy) return; setMsg(''); await onChat(text.trim()); };
    return (
        <div className="flex h-full flex-col">
            <div className="flex-1 space-y-3">
                {!view.chat.length && (
                    <div className="text-sm text-[#5F6368]">
                        <p className="mb-2">Ask about the file, or tell me what to change. I’ll show the change first; nothing happens until you apply it.</p>
                        <div className="flex flex-wrap gap-1.5">{PROMPTS.map((p) => <button key={p} type="button" disabled={readOnly} onClick={() => send(p)} className="rounded-full border border-[#C4C7C5] bg-white px-3 py-1 text-xs hover:bg-[#E8F0FE]">{p}</button>)}</div>
                    </div>
                )}
                {view.chat.map((c) => (
                    <div key={c.id} className={c.role === 'user' ? 'flex justify-end' : ''}>
                        <div className={`max-w-[92%] rounded-2xl px-3 py-2 text-sm ${c.role === 'user' ? 'bg-[#0B57D0] text-white' : 'bg-white text-[#1F1F1F]'}`}>
                            <p className="whitespace-pre-wrap">{c.text}</p>
                            {c.ops?.length ? (
                                <div className="mt-2 rounded-xl border border-[#A8C7FA] bg-[#F8FAFD] p-2">
                                    <p className="text-xs font-semibold text-[#041E49]">{c.label || 'Suggested change'} · {c.ops.length} change{c.ops.length === 1 ? '' : 's'}</p>
                                    {c.status === 'proposed' && !readOnly ? (
                                        <div className="mt-2 flex gap-2">
                                            <button type="button" disabled={busy} onClick={() => onApply(c.ops!, c.id, c.label || undefined)} className="rounded-full bg-[#0B57D0] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">Apply</button>
                                            <button type="button" disabled={busy} onClick={() => onDismiss(c.id)} className="rounded-full px-3 py-1 text-xs font-semibold text-[#0B57D0] hover:bg-[#E8F0FE]">Dismiss</button>
                                        </div>
                                    ) : <p className="mt-1 text-xs text-[#5F6368]">{c.status === 'applied' ? 'Applied — undo it in Changes' : c.status === 'dismissed' ? 'Dismissed' : ''}</p>}
                                </div>
                            ) : null}
                        </div>
                    </div>
                ))}
                {busy && <p className="text-xs text-[#5F6368]">Thinking…</p>}
                <div ref={end} />
            </div>
            {!readOnly && (
                <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(msg); }}>
                    <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Ask or tell me what to change" aria-label="Message the assistant" className="h-10 flex-1 rounded-full border border-[#C4C7C5] bg-white px-4 text-sm focus:border-[#0B57D0] focus:outline-none" maxLength={2000} />
                    <button type="submit" disabled={busy || !msg.trim()} aria-label="Send" className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0B57D0] text-white disabled:opacity-40"><Send size={16} /></button>
                </form>
            )}
        </div>
    );
};
