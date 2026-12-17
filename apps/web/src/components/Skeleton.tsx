import React from 'react';

/** A light grey block that pulses where content is still loading. Size and shape it with className. */
export const Skeleton: React.FC<{ className?: string }> = ({ className = '' }) => (
    <span aria-hidden="true" className={`block animate-pulse rounded-md bg-gray-200 motion-reduce:animate-none ${className}`} />
);

/** Placeholder rows shaped like a list: a round or square mark, one or two lines, and an amount. */
export const SkeletonRows: React.FC<{ rows?: number; twoLines?: boolean; mark?: string }> = ({ rows = 3, twoLines = false, mark = 'rounded-[10px]' }) => (
    <div role="status" aria-label="Loading">
        {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex items-center gap-3 py-2.5">
                <Skeleton className={`h-8 w-8 shrink-0 ${mark}`} />
                <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className={`h-3 ${i % 2 ? 'w-1/2' : 'w-2/3'}`} />
                    {twoLines && <Skeleton className="h-2.5 w-1/4" />}
                </div>
                <Skeleton className="h-3 w-16 shrink-0" />
            </div>
        ))}
    </div>
);
