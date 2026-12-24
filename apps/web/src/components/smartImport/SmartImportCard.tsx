import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';

/** The way into Smart Import from Settings, the Chart of Accounts, CRM, Products and the wallet. Every plan. */
export const SmartImportCard: React.FC<{ from?: string; title?: string; text?: string; compact?: boolean }> = ({ from, title = 'Import from any file', text = 'A cash book, statement, balance sheet, profit and loss, journal, customer or product list — Excel, CSV, Word, PDF or a photo. We read it, you check it, then it goes in.', compact }) => {
    const navigate = useNavigate();
    const go = () => navigate(`/import${from ? `?from=${from}` : ''}`);
    if (compact) return (
        <button type="button" onClick={go} className="inline-flex h-10 items-center gap-2 rounded-full bg-[#D3E3FD] px-5 text-sm font-semibold text-[#041E49] hover:bg-[#C2D7FA]">
            <Sparkles size={16} /> {title}
        </button>
    );
    return (
        <div className="mb-6 flex flex-wrap items-center gap-4 rounded-[20px] bg-[#E8F0FE] p-5">
            <Sparkles className="text-[#0B57D0]" size={28} />
            <div className="min-w-0 flex-1">
                <p className="font-bold text-[#041E49]">{title}</p>
                <p className="mt-0.5 text-sm text-[#444746]">{text}</p>
            </div>
            <button type="button" onClick={go} className="inline-flex h-12 items-center rounded-full bg-[#0B57D0] px-6 text-sm font-semibold text-white hover:bg-[#0842A0]">Import a file</button>
        </div>
    );
};
