import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Loader2, Search } from 'lucide-react';

/** The searchable account dropdown from the desktop Wallets page's "Accounting Treatment" card. */
export const SearchableAccountSelect: React.FC<{
    value: string;
    options: any[];
    onChange: (value: string) => void;
    placeholder?: string;
    isSaving?: boolean;
}> = ({ value, options, onChange, placeholder = "Select account...", isSaving = false }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [search, setSearch] = useState("");
    const dropdownRef = useRef<HTMLDivElement>(null);

    const selectedOption = options.find(opt => opt.id === value);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const filteredOptions = options.filter(opt =>
        (opt.name || "").toLowerCase().includes(search.toLowerCase()) ||
        (opt.code || "").toLowerCase().includes(search.toLowerCase())
    );

    return (
        <div className="relative w-full" ref={dropdownRef}>
            <div
                role="combobox"
                aria-haspopup="listbox"
                aria-expanded={isOpen}
                aria-label={placeholder}
                tabIndex={isSaving ? -1 : 0}
                onClick={(e) => { e.stopPropagation(); if (!isSaving) setIsOpen(!isOpen); }}
                onKeyDown={(e) => {
                    if (isSaving) return;
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setIsOpen(!isOpen); }
                    else if (e.key === 'Escape' && isOpen) { e.stopPropagation(); setIsOpen(false); }
                }}
                className={`focus-visible:ring-4 focus-visible:ring-[#E8F0FE] focus-visible:outline-none flex items-center justify-between px-3 py-2 bg-[#F8FAFD]/50 border rounded-xl transition-all text-xs font-medium
                    ${isSaving ? 'opacity-60 cursor-wait' : 'cursor-pointer'}
                    ${isOpen ? 'border-blue-400 ring-4 ring-[#E8F0FE] bg-white' : 'border-[rgba(116,119,117,0.14)] hover:border-[#AECBFA]'}`}
            >
                <span className={`truncate mr-2 ${selectedOption ? 'text-[#1F1F1F] font-bold' : 'text-[#80868B]'}`}>
                    {selectedOption ? `${selectedOption.code} · ${selectedOption.name}` : placeholder}
                </span>
                {isSaving ? (
                    <Loader2 size={14} className="text-[#0B57D0] flex-shrink-0 animate-spin" />
                ) : (
                    <ChevronDown size={14} className={`text-[#80868B] flex-shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                )}
            </div>

            {isOpen && !isSaving && (
                <div 
                    className="absolute z-[100] w-full mt-2 bg-white rounded-2xl shadow-xl border border-[rgba(116,119,117,0.14)] overflow-hidden animate-in fade-in zoom-in-95 duration-100"
                    onClick={(e) => e.stopPropagation()}
                    style={{ minWidth: '300px' }}
                >
                    <div className="p-2 border-b border-[rgba(116,119,117,0.10)]">
                        <div className="relative">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#80868B]" />
                            <input
                                autoFocus
                                type="text"
                                placeholder="Search accounts..."
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                className="w-full pl-9 pr-3 py-2 bg-[#F8FAFD] border-none rounded-xl text-xs focus:ring-0 placeholder:text-[#80868B] font-medium"
                            />
                        </div>
                    </div>
                    <div className="max-h-[240px] overflow-y-auto p-1 custom-scrollbar">
                        {filteredOptions.length > 0 ? (
                            filteredOptions.map((opt) => (
                                <button
                                    key={opt.id}
                                    onClick={() => {
                                        onChange(opt.id);
                                        setIsOpen(false);
                                        setSearch("");
                                    }}
                                    className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-colors flex flex-col gap-0.5
                                        ${value === opt.id ? 'bg-[#E8F0FE] text-[#0842A0]' : 'hover:bg-[#F8FAFD] text-[#3C4043]'}`}
                                >
                                    <span className="font-bold">{opt.name}</span>
                                    <span className="text-[10px] opacity-60 tracking-wider uppercase font-black">{opt.code}</span>
                                </button>
                            ))
                        ) : (
                            <div className="p-4 text-center text-[#80868B] text-xs">No accounts found</div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};
