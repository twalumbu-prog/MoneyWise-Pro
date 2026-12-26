import React, { useState } from 'react';
import { payrollService, payslipFileName } from 'core';

interface Props {
    run: { id: string; period_month: number; period_year: number };
    /** One person's payslip; leave out for the whole run in one PDF. */
    itemId?: string;
    staffName?: string;
    className?: string;
    children: React.ReactNode;
}

/** Downloads the payslip PDF the server builds from the saved payroll figures. */
export const PayslipButton: React.FC<Props> = ({ run, itemId, staffName, className, children }) => {
    const [busy, setBusy] = useState(false);

    const download = async () => {
        setBusy(true);
        try {
            const url = URL.createObjectURL(await payrollService.downloadPayslips(run.id, itemId));
            const a = document.createElement('a');
            a.href = url;
            a.download = payslipFileName(run, staffName);
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
        } catch (e: any) {
            window.alert(e?.message || 'Could not make the payslip.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <button onClick={download} disabled={busy} className={className} title={staffName ? `Payslip for ${staffName}` : 'Every payslip in this run'}>
            {busy ? 'Preparing…' : children}
        </button>
    );
};
