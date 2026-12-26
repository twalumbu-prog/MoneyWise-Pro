import { useState } from 'react';
import { Alert, Platform } from 'react-native';
import { payrollService, payslipFileName } from 'core';

type Run = { id: string; period_month: number; period_year: number };

const toBase64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error('Could not read the payslip.'));
    r.readAsDataURL(blob);
});

/** Fetches a payslip PDF and opens the phone's share sheet. `busy` is the line being prepared, or 'all' for the whole run. */
export function usePayslipShare() {
    const [busy, setBusy] = useState<string | null>(null);

    const share = async (run: Run, item?: { id: string; staff_name: string }) => {
        setBusy(item?.id ?? 'all');
        try {
            const name = payslipFileName(run, item?.staff_name);
            const blob = await payrollService.downloadPayslips(run.id, item?.id);
            if (Platform.OS === 'web') {
                const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
                return;
            }
            // Loaded here so builds without these modules show a message instead of crashing.
            const FS = require('expo-file-system/legacy');
            const Sharing = require('expo-sharing');
            const uri = `${FS.cacheDirectory}${name}`;
            await FS.writeAsStringAsync(uri, await toBase64(blob), { encoding: 'base64' });
            if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this phone.');
            await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: name });
        } catch (e: any) {
            Alert.alert('Could not open the payslip', e?.message || 'Please try again.');
        } finally {
            setBusy(null);
        }
    };

    return { busy, share };
}
