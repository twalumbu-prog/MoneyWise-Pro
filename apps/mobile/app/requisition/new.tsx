import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { TourTarget } from '../../src/components/walkthrough/TourTarget';
import { KB_DONE_ID } from '../../src/components/KeyboardDoneBar';
import {
    View, Text, TextInput, Pressable, ScrollView, StyleSheet,
    ActivityIndicator, KeyboardAvoidingView, Modal, FlatList, Image, Keyboard, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, Stack, useFocusEffect } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    X, ArrowRight, ArrowLeft, Plus, Minus, Trash2, User, List, AlertCircle, ArrowDownToLine,
    CheckCircle, Check, Smartphone, Building2, Mail, ChevronDown, Search,
    ShieldCheck, BookUser, FileText, Lock, Camera, Upload,
} from 'lucide-react-native';
import { File } from 'expo-file-system';
import { filesAdapter, captureImage } from '../../src/platform/files';
import {
    requisitionService, departmentService, lencoService, cashbookService, userService,
    formatKwacha, lipilaService, matchLipilaBank, recipientsService,
} from 'core';
import type { PaymentInfo, MoneyWiseRecipient, SavedRecipient, RecipientInput } from 'core';
import { useAuth } from '../../src/context/AuthContext';
import { AnimatedSegmented, AnimatedTabContent } from '../../src/components/AnimatedTabs';
import { BankAvatar } from '../../src/components/BankAvatar';
import { BuyBills } from '../../src/components/bills/BuyBills';
import { cacheStoreSync } from '../../src/platform/storage';
import { colors, fonts, radius } from '../../src/theme/tokens';
import { useGoBack } from '../../src/hooks/useGoBack';
import { showSendResult } from '../../src/lib/sendResult';
import { ContactSuggestions, ContactPickerSheet, useContactBook } from '../../src/components/payments/ContactPicker';
import { InlineSearchSelect } from '../../src/components/InlineSearchSelect';
import { SavedRecipientsStrip, FavoriteStar, useSavedRecipients, sameRecipient, RECIPIENTS_QUERY_KEY } from '../../src/components/payments/SavedRecipients';
import { celebrate } from '../../src/engagement/celebrate';
import { useKeyboardHeight } from '../../src/hooks/useKeyboardHeight';
import type { ContactNumber } from '../../src/lib/contacts';
import { useFinishToGrow } from '../../src/lib/goToGrow';

const PREF_USE_MY_ACCOUNT = 'reqwizard_use_my_account';
const PREF_MAKE_EXPENSE_LIST = 'reqwizard_make_expense_list';

interface LineItem {
    id: string;
    description: string;
    quantity: number;
    unit_price: number;
    estimated_amount: number;
    price_locked?: boolean;
}

const blankItem = (): LineItem => ({
    id: Math.random().toString(36).slice(2),
    description: '', quantity: 1, unit_price: 0, estimated_amount: 0,
});

type WizardTab = 'basic' | 'buy' | 'order';
const TABS: { value: WizardTab; label: string }[] = [
    { value: 'basic', label: 'Send' },
    { value: 'buy', label: 'Buy' },
    { value: 'order', label: 'Order' },
];

// Stages: 1 = basic details, 2 = expense list, 3 = payment method,
// 4 = review, 5 = manual amount (used instead of 2 when there's no item list).
type Stage = 1 | 2 | 3 | 4 | 5;

/**
 * Recipient Avatar helper showing organization logo or stylish initials
 */
const RecipientAvatar: React.FC<{ name: string; logoUrl?: string | null; size?: number }> = ({ name, logoUrl, size = 40 }) => {
    const [imgError, setImgError] = useState(false);
    const initials = (name || 'M')
        .split(' ')
        .map((p) => p[0])
        .filter(Boolean)
        .slice(0, 2)
        .join('')
        .toUpperCase();

    if (logoUrl && !imgError) {
        return (
            <Image
                source={{ uri: logoUrl }}
                style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.canvasAlt }}
                onError={() => setImgError(true)}
            />
        );
    }

    return (
        <View style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: '#EEF4FF',
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1.5,
            borderColor: 'rgba(0, 106, 255, 0.25)',
        }}>
            <Text style={{ fontFamily: fonts.bodyBold, fontSize: size * 0.38, color: colors.blue }}>
                {initials}
            </Text>
        </View>
    );
};

export default function NewRequisitionScreen() {
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const safeBack = useGoBack();
    const finishToGrow = useFinishToGrow();
    const qc = useQueryClient();
    const { userName, userRole, organizationId, organizationName, userOrganizations } = useAuth();

    const currentOrg = userOrganizations.find((uo) => uo.organization?.id === organizationId)?.organization;
    const activeOrgName = currentOrg?.name || organizationName || '';
    const isPersonal = activeOrgName.toLowerCase().includes('workspace') ||
        activeOrgName.toLowerCase().includes('personal') ||
        activeOrgName.toLowerCase().includes('individual') ||
        activeOrgName.toLowerCase().includes('private');

    const [activeTab, setActiveTab] = useState<WizardTab>('basic');
    const [stage, setStage] = useState<Stage>(1);

    // Stage 1
    const [description, setDescription] = useState('');
    const [department, setDepartment] = useState('');
    const [deptPickerOpen, setDeptPickerOpen] = useState(false);
    // Personal accounts have no separate "own profile" to send to — the account
    // itself IS the person's own account — so this toggle only applies to
    // business/organisation accounts, and only there is the last choice
    // remembered across sessions.
    const [useMyAccount, setUseMyAccount] = useState(() => {
        if (isPersonal) return false;
        return cacheStoreSync.getItem(PREF_USE_MY_ACCOUNT) !== 'false';
    });
    const [makeExpenseList, setMakeExpenseList] = useState(() =>
        cacheStoreSync.getItem(PREF_MAKE_EXPENSE_LIST) !== 'false');

    // Stage 2
    const [lineItems, setLineItems] = useState<LineItem[]>([blankItem()]);

    // Import invoice: the scanned invoice's lines replace the item list, prices locked.
    const [importInvoice, setImportInvoice] = useState(false);
    const [scannedInvoice, setScannedInvoice] = useState<any | null>(null);
    const [invoiceScanLoading, setInvoiceScanLoading] = useState(false);
    const [invoiceScanError, setInvoiceScanError] = useState<string | null>(null);

    const scanInvoiceFile = async (picked: { uri: string; name: string; mimeType: string; size?: number } | null) => {
        if (!picked) return;
        setInvoiceScanLoading(true);
        setInvoiceScanError(null);
        try {
            const file = await filesAdapter.compressImage(picked as any, 3 * 1024 * 1024);
            const fileBase64 = await new File(file.uri).base64();
            const result: any = await requisitionService.scanInvoice({ fileBase64, fileName: picked.name });
            setScannedInvoice(result);
            setDescription((d) => d.trim() || (result.supplier || result.invoice_number
                ? `Invoice${result.invoice_number ? ` ${result.invoice_number}` : ''}${result.supplier ? ` — ${result.supplier}` : ''}` : d));
            setMakeExpenseList(true);
            setLineItems(result.lines.map((line: any, idx: number) => ({
                id: `inv-${idx}`, description: line.description, quantity: line.quantity,
                unit_price: line.unit_price, estimated_amount: line.amount, price_locked: true,
            })));
        } catch (e: any) {
            setInvoiceScanError(e?.message || 'Could not read that invoice. Try again or add the items by hand.');
        } finally {
            setInvoiceScanLoading(false);
        }
    };
    const takeInvoicePhoto = async () => {
        try { await scanInvoiceFile(await captureImage()); } catch (e: any) { setInvoiceScanError(e?.message || 'Could not open the camera.'); }
    };
    const chooseInvoiceFile = async () => {
        try { const [f] = await filesAdapter.pick({ kind: 'any', accept: ['application/pdf', 'image/*'] } as any); await scanInvoiceFile(f ?? null); }
        catch (e: any) { setInvoiceScanError(e?.message || 'Could not open that file.'); }
    };

    // Stage 5
    const [manualAmount, setManualAmount] = useState('');

    // Stage 3
    const [paymentMethod, setPaymentMethod] = useState<'moneywise' | 'mobile' | 'bank'>('moneywise');
    const [bankId, setBankId] = useState('');
    const [accountNumber, setAccountNumber] = useState('');
    const [phoneNumber, setPhoneNumber] = useState('');
    const [momoOperator, setMomoOperator] = useState('');
    const [resolvedName, setResolvedName] = useState('');
    const [confirmingName, setConfirmingName] = useState(false);
    const [autoAuthorize] = useState(true);
    const [selectedWalletId, setSelectedWalletId] = useState<string | null>(null);
    // A bank transfer from the Card Wallet (Lipila) needs the bank's SWIFT code and the account holder's phone number.
    const [swiftCode, setSwiftCode] = useState('');
    const [holderPhone, setHolderPhone] = useState('');
    const [selectedWalletBalance, setSelectedWalletBalance] = useState<number | null>(null);
    const [walletPickerOpen, setWalletPickerOpen] = useState(false);

    // MoneyWise Pay state
    const [mwQuery, setMwQuery] = useState('');
    const [mwSuggestions, setMwSuggestions] = useState<MoneyWiseRecipient[]>([]);
    const [searchingMw, setSearchingMw] = useState(false);
    const [selectedRecipient, setSelectedRecipient] = useState<MoneyWiseRecipient | null>(null);
    const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [activeRequisitionId, setActiveRequisitionId] = useState<string | null>(null);

    // Accountability Safeguard: an outstanding expense cycle doesn't stop a new
    // draft, but the API refuses to disburse it until that cycle is reconciled.
    const { data: accountability } = useQuery({
        queryKey: ['requisitions', 'accountability', organizationId],
        queryFn: () => requisitionService.getAccountability(),
        enabled: !!organizationId,
    });
    const outstandingRequisition = accountability?.outstanding?.[0];

    const { data: deptConfig } = useQuery({ queryKey: ['departments'], queryFn: () => departmentService.list() });
    const useDepartments = deptConfig?.use_departments ?? false;
    const orgDepartments = deptConfig?.departments ?? [];

    const { data: banksRaw } = useQuery({ queryKey: ['lenco-banks'], queryFn: () => lencoService.getBanks() });
    const banks: any[] = Array.isArray(banksRaw) ? banksRaw : (banksRaw?.data || []);

    const { data: profile, isLoading: loadingProfile } = useQuery({
        queryKey: ['my-profile'], queryFn: () => userService.getMyProfile(),
    });
    const paymentInfo: PaymentInfo | null | undefined = profile?.payment_info;

    // forDisbursement also lists the Card Wallet (Lipila), which pays mobile money numbers and bank accounts (not MoneyWise accounts).
    const { data: walletsRaw } = useQuery({ queryKey: ['wallets', 'forDisbursement'], queryFn: () => cashbookService.getWallets({ forDisbursement: true }) });
    const allWallets: any[] = Array.isArray(walletsRaw) ? walletsRaw : (walletsRaw?.data || []);
    const wallets: any[] = paymentMethod !== 'moneywise' ? allWallets : allWallets.filter((w: any) => !w.is_card_wallet);

    useEffect(() => {
        if (wallets.length > 0 && (!selectedWalletId || !wallets.some((w: any) => w.id === selectedWalletId))) {
            const main = wallets.find((w: any) => w.is_main) || wallets[0];
            setSelectedWalletId(main.id);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wallets.length, paymentMethod]);

    // Re-read the balance every time this screen comes back into view, so topping up in the wallet and returning
    // here clears the "insufficient funds" alert straight away.
    useFocusEffect(useCallback(() => {
        if (!autoAuthorize || useMyAccount || !selectedWalletId) { setSelectedWalletBalance(null); return; }
        // The Card Wallet isn't a MoneyWise wallet: its balance came with the wallet list.
        const card = wallets.find((w: any) => w.id === selectedWalletId && w.is_card_wallet);
        if (card) { setSelectedWalletBalance(Number(card.balance) || 0); return; }
        let cancelled = false;
        cashbookService.getBalance('MONEYWISE_WALLET', undefined, selectedWalletId)
            .then((balance: any) => { if (!cancelled) setSelectedWalletBalance(Number(balance) || 0); })
            .catch(() => { if (!cancelled) setSelectedWalletBalance(null); });
        return () => { cancelled = true; };
    }, [autoAuthorize, useMyAccount, selectedWalletId, walletsRaw]));

    // MoneyWise Pay autosuggest search
    useEffect(() => {
        if (paymentMethod !== 'moneywise') return;
        if (selectedRecipient) return;

        const q = mwQuery.trim();
        if (q.length < 2) {
            setMwSuggestions([]);
            setSearchingMw(false);
            return;
        }

        if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
        setSearchingMw(true);

        searchTimeoutRef.current = setTimeout(async () => {
            try {
                const results = await userService.searchRecipients(q);
                setMwSuggestions(results || []);
            } catch (err) {
                console.error('Error searching MoneyWise recipients:', err);
                setMwSuggestions([]);
            } finally {
                setSearchingMw(false);
            }
        }, 300);

        return () => {
            if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
        };
    }, [mwQuery, paymentMethod, selectedRecipient]);

    const handleSelectRecipient = (rec: MoneyWiseRecipient) => {
        setSelectedRecipient(rec);
        setResolvedName(rec.name);
        setAccountNumber(rec.id);
        setMwSuggestions([]);
    };

    const handleClearRecipient = () => {
        setSelectedRecipient(null);
        setResolvedName('');
        setAccountNumber('');
        setMwQuery('');
    };

    /** A rejected sign-in or a dropped connection is not the same thing as "this number has no name". */
    const lookupFailureText = (e: any): string => {
        const msg = String(e?.message || '');
        if (/unauthorized|session|token/i.test(msg)) return 'Session expired — please sign in again';
        if (/network|timeout|failed to fetch|reach/i.test(msg)) return 'Can’t verify right now — check your connection';
        return 'Name not confirmed';
    };

    const handleResolveName = async () => {
        if (paymentMethod === 'mobile') {
            if (phoneNumber.length < 10 || !momoOperator) return;
            setConfirmingName(true);
            try {
                const res = await lencoService.resolveMobileMoney(phoneNumber, momoOperator, organizationId ?? undefined);
                setResolvedName(res.accountName || res.account_name || res.name || '');
            } catch (e: any) {
                setResolvedName(lookupFailureText(e));
            } finally {
                setConfirmingName(false);
            }
        } else if (paymentMethod === 'bank') {
            if (accountNumber.length < 5 || !bankId) return;
            setConfirmingName(true);
            try {
                const res = await lencoService.resolveBankAccount(accountNumber, bankId, organizationId ?? undefined);
                setResolvedName(res.accountName || res.account_name || res.name || '');
            } catch (e: any) {
                setResolvedName(lookupFailureText(e));
            } finally {
                setConfirmingName(false);
            }
        }
    };

    useEffect(() => {
        if (paymentMethod === 'mobile' && phoneNumber.length >= 10) handleResolveName();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [phoneNumber, momoOperator]);

    useEffect(() => {
        if (paymentMethod === 'bank' && accountNumber.length >= 5 && bankId) handleResolveName();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [accountNumber, bankId]);

    useEffect(() => {
        if (paymentMethod !== 'moneywise') {
            setResolvedName('');
            setConfirmingName(false);
        }
        if (paymentMethod === 'bank') setPhoneNumber('');
        else if (paymentMethod === 'mobile') { setAccountNumber(''); setBankId(''); }
        else if (paymentMethod === 'moneywise') {
            setPhoneNumber('');
            setBankId('');
            if (selectedRecipient) {
                setResolvedName(selectedRecipient.name);
                setAccountNumber(selectedRecipient.id);
            }
        }
    }, [paymentMethod, selectedRecipient]);

    const onPhoneChange = (val: string) => {
        setPhoneNumber(val);
        const clean = val.replace(/[^0-9]/g, '');
        const normalized = clean.startsWith('260') ? '0' + clean.substring(3) : clean;
        let operator = '';
        if (normalized.startsWith('097') || normalized.startsWith('077')) operator = 'AIRTEL';
        else if (normalized.startsWith('096') || normalized.startsWith('076')) operator = 'MTN';
        else if (normalized.startsWith('095') || normalized.startsWith('075')) operator = 'ZAMTEL';
        setMomoOperator(operator);
    };

    // Mobile money number field: digits are a number as before; letters search the phone's contacts by name.
    const contactBook = useContactBook();
    const [momoText, setMomoText] = useState('');
    const [contactQuery, setContactQuery] = useState('');
    // The Back/Next bar rides up above the keyboard and covers the suggestions — hide it while typing.
    const [keyboardUp, setKeyboardUp] = useState(false);
    useEffect(() => {
        const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardUp(true));
        const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardUp(false));
        return () => { show.remove(); hide.remove(); };
    }, []);
    // Lift a field to the top of the visible area when it is being typed into, so the matches that appear
    // beneath it (banks, contacts) are never hidden behind the keyboard — small phones included.
    const kbHeight = useKeyboardHeight();
    const scrollRef = useRef<ScrollView>(null);
    const scrollY = useRef(0);
    const phoneFieldRef = useRef<View>(null);
    const bankFieldRef = useRef<View>(null);
    const mwFieldRef = useRef<View>(null);
    // The Mobile Money / MoneyWise / Bank selector stays in view: the page scrolls until it sits just under the header
    // (only the "Payment Method" title goes), which still leaves the field and its matches above the keyboard.
    const methodSelectRef = useRef<View>(null);
    const bringIntoView = (_target?: React.RefObject<View | null>) => {
        setTimeout(() => {
            methodSelectRef.current?.measureInWindow((_x, y) => {
                const wanted = insets.top + 72 + 8 - 14;     // just under the header, with a little air
                if (y > wanted + 4) scrollRef.current?.scrollTo({ y: scrollY.current + (y - wanted), animated: true });
            });
        }, 60);
    };
    const [contactPickerOpen, setContactPickerOpen] = useState(false);
    const [pickedContactName, setPickedContactName] = useState('');

    const onMomoTextChange = (val: string) => {
        setMomoText(val);
        setPickedContactName('');
        if (/[A-Za-z]/.test(val)) {
            setContactQuery(val);
            onPhoneChange('');
        } else {
            setContactQuery('');
            onPhoneChange(val);
        }
    };

    const pickContact = (c: ContactNumber) => {
        Keyboard.dismiss();
        setContactPickerOpen(false);
        setContactQuery('');
        setMomoText(c.number);
        setPickedContactName(c.name);
        onPhoneChange(c.number);
    };

    // Favourites and recents: tap one to fill in the method and the number, bank or MoneyWise account; the star saves who you have entered.
    const saved = useSavedRecipients();
    const [starBusy, setStarBusy] = useState(false);
    const currentRecipient = useMemo((): RecipientInput | null => {
        if (useMyAccount) return null;
        if (paymentMethod === 'moneywise') {
            return selectedRecipient ? {
                method: 'MONEYWISE', account: selectedRecipient.id, name: selectedRecipient.name, username: selectedRecipient.username ?? null,
                moneywiseId: selectedRecipient.moneywise_id ?? null, targetOrganizationId: selectedRecipient.organization_id ?? null, logoUrl: selectedRecipient.logo_url ?? null,
            } : null;
        }
        if (paymentMethod === 'mobile') {
            return phoneNumber.replace(/\D/g, '').length >= 9 ? { method: 'MOBILE', account: phoneNumber, bankCode: momoOperator, name: resolvedName || pickedContactName || null } : null;
        }
        return accountNumber.length >= 5 && bankId ? { method: 'BANK', account: accountNumber, bankCode: bankId, name: resolvedName || null, swiftCode: swiftCode || null, holderPhone: holderPhone || null } : null;
    }, [useMyAccount, paymentMethod, selectedRecipient, phoneNumber, momoOperator, resolvedName, pickedContactName, accountNumber, bankId, swiftCode, holderPhone]);
    const isFavorite = !!currentRecipient && !!saved.data?.favorites.some((f) => sameRecipient(f, currentRecipient));
    const refreshRecipients = () => { void qc.invalidateQueries({ queryKey: RECIPIENTS_QUERY_KEY }); };

    const toggleFavoriteOf = async (r: RecipientInput, now: boolean) => {
        setStarBusy(true);
        try {
            await recipientsService.setFavorite(r, !now);
            refreshRecipients();
            celebrate({ tier: 'tick', title: now ? 'Removed from favourites' : 'Saved to favourites', detail: r.name || r.account });
        } catch (e: any) { setError(e?.message || 'Could not update your favourites.'); }
        finally { setStarBusy(false); }
    };

    const pickSaved = async (r: SavedRecipient) => {
        Keyboard.dismiss();
        setError(null);
        if (r.method === 'MOBILE') {
            setPaymentMethod('mobile');
            setContactQuery('');
            onPhoneChange(r.account);
            setMomoText(r.account);
            setPickedContactName(r.name ?? '');
            if (r.name) setResolvedName(r.name);
        } else if (r.method === 'BANK') {
            setPaymentMethod('bank');
            setBankId(r.bankCode);
            setAccountNumber(r.account);
            setSwiftCode(r.swiftCode ?? '');
            setHolderPhone(r.holderPhone ?? '');
            if (r.name) setResolvedName(r.name);
        } else {
            // A MoneyWise account is looked up again, so what you pay is verified now and not from a saved copy.
            setPaymentMethod('moneywise');
            try {
                const found = await userService.searchRecipients(r.username ? `@${r.username}` : (r.moneywiseId || r.account));
                const match = (found || []).find((x: MoneyWiseRecipient) => x.id === r.account);
                if (match) handleSelectRecipient(match);
                else setError('That MoneyWise account could not be found any more.');
            } catch { setError('Could not look up that MoneyWise account. Check your connection and try again.'); }
        }
    };

    // Anything else that clears or sets the number (switching method, reset) keeps the text in step.
    useEffect(() => {
        if (!contactQuery) setMomoText(phoneNumber);
    }, [phoneNumber, contactQuery]);

    const getTotal = () => makeExpenseList
        ? lineItems.reduce((s, i) => s + Number(i.estimated_amount), 0)
        : (Number(manualAmount) || 0);

    // The picked wallet's balance, freshest first (re-read each time the screen is shown), like the web picker's "K… available".
    const selectedWalletRow = wallets.find((w) => w.id === selectedWalletId);
    const selectedWalletLine = walletBalanceText(selectedWalletBalance ?? selectedWalletRow?.balance);

    // Lipila's charge is added on top for a Card Wallet payout.
    const cardFee = selectedWalletRow?.is_card_wallet ? lencoService.calculateLipilaPayoutFee(getTotal(), paymentMethod === 'bank' ? 'bank' : 'mobile') : 0;
    // The banks Lipila can pay, each with the SWIFT code Lipila itself uses (picked, never typed), filled in from the bank chosen where the lists agree.
    const lipilaBanks = useQuery({ queryKey: ['lipila', 'banks'], queryFn: () => lipilaService.banks(), enabled: !!selectedWalletRow?.is_card_wallet && paymentMethod === 'bank', staleTime: 3_600_000, retry: false });
    useEffect(() => {
        if (!(selectedWalletRow?.is_card_wallet && paymentMethod === 'bank') || !lipilaBanks.data) return;
        const name = banks.find((b: any) => String(b.id ?? b.code) === bankId)?.name ?? '';
        const found = matchLipilaBank(name, lipilaBanks.data.banks)?.swiftCode ?? '';
        setSwiftCode(found);
        if (found) setError((e) => (e && /SWIFT/i.test(e) ? null : e));
    }, [bankId, lipilaBanks.data, selectedWalletRow?.is_card_wallet, paymentMethod]); // eslint-disable-line react-hooks/exhaustive-deps
    const isWalletBalanceInsufficient = autoAuthorize && !useMyAccount &&
        !!selectedWalletId && selectedWalletBalance !== null && getTotal() + cardFee > selectedWalletBalance;

    const updateLineItem = (id: string, patch: Partial<LineItem>) => {
        setLineItems((prev) => prev.map((item) => {
            if (item.id !== id) return item;
            if (item.price_locked) return item; // locked to the invoice
            const updated = { ...item, ...patch };
            if ('quantity' in patch || 'unit_price' in patch) {
                updated.estimated_amount = Number(updated.quantity) * Number(updated.unit_price);
            }
            return updated;
        }));
    };

    const addLineItem = () => setLineItems((prev) => [...prev, blankItem()]);
    const removeLineItem = (id: string) => {
        if (lineItems.length === 1 && lineItems[0].price_locked) return; // keep at least one invoice line
        if (lineItems.length === 1) { setLineItems([blankItem()]); return; }
        setLineItems((prev) => prev.filter((i) => i.id !== id));
    };

    // Ordered stage sequence for the current toggle choices — 2 or 5 for the
    // amount step, 3 only when not sending to the requester's own account.
    const getStageSequence = (): Stage[] => {
        const seq: Stage[] = [1];
        seq.push(makeExpenseList ? 2 : 5);
        if (!useMyAccount) seq.push(3);
        seq.push(4);
        return seq;
    };

    const handleProceed = () => {
        Keyboard.dismiss();
        setError(null);
        if (stage === 1) {
            if (!description.trim()) { setError('Please describe the purpose.'); return; }
            if (useDepartments && !department) { setError('Please select a department.'); return; }
            if (importInvoice && !scannedInvoice) { setError('Upload your invoice first, or switch off Import invoice.'); return; }
        } else if (stage === 5) {
            if (!manualAmount || Number(manualAmount) <= 0) { setError('Please enter an amount greater than zero.'); return; }
        } else if (stage === 3) {
            if (paymentMethod === 'moneywise') {
                if (!selectedRecipient) { setError('Please search and select a verified MoneyWise recipient.'); return; }
            } else {
                if (!resolvedName || resolvedName === 'Name not confirmed') { setError('Please verify the recipient details.'); return; }
            }
        }
        const seq = getStageSequence();
        const idx = seq.indexOf(stage);
        if (idx !== -1 && idx < seq.length - 1) setStage(seq[idx + 1]);
    };

    const handleBack = () => {
        Keyboard.dismiss();
        setError(null);
        const seq = getStageSequence();
        const idx = seq.indexOf(stage);
        if (idx > 0) setStage(seq[idx - 1]);
        else safeBack();
    };

    const handleSubmit = async () => {
        Keyboard.dismiss();
        const cardBank = !!selectedWalletRow?.is_card_wallet && paymentMethod === 'bank';
        if (cardBank) {
            if (!/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(swiftCode.replace(/\s/g, '').toUpperCase())) { setError('Enter the bank\u2019s SWIFT code (8 or 11 letters and digits, for example SCBLZMLX). A bank transfer from the Card Wallet needs it.'); return; }
            if (holderPhone.replace(/\D/g, '').length < 9) { setError('Enter the account holder\u2019s phone number. A bank transfer from the Card Wallet needs it.'); return; }
        }
        if (isWalletBalanceInsufficient) {
            setError(`This wallet only has ${formatKwacha(selectedWalletBalance || 0)} available, but ${formatKwacha(getTotal())} is needed. Choose another wallet or top it up first.`);
            return;
        }
        setSubmitting(true);
        setError(null);
        setActiveRequisitionId(null);
        try {
            const paymentMethodToUse = useMyAccount
                ? (paymentInfo?.mobile_money_number ? paymentInfo.mobile_money_provider : (paymentInfo?.bank_account_number ? 'BANK' : undefined))
                : (paymentMethod === 'moneywise' ? 'MONEYWISE_PAY' : (paymentMethod === 'mobile' ? momoOperator : 'BANK'));

            const recipientAccountToUse = useMyAccount
                ? (paymentInfo?.mobile_money_number || paymentInfo?.bank_account_number)
                : (paymentMethod === 'moneywise' ? (selectedRecipient?.id || mwQuery) : (paymentMethod === 'mobile' ? phoneNumber : accountNumber));

            const recipientBankCodeToUse = useMyAccount
                ? (paymentInfo?.mobile_money_number ? paymentInfo.mobile_money_provider : (paymentInfo?.bank_name || undefined))
                : (paymentMethod === 'moneywise' ? 'MONEYWISE' : (paymentMethod === 'bank' ? bankId : (paymentMethod === 'mobile' ? momoOperator : undefined)));

            const recipientNameToUse = useMyAccount
                ? (paymentInfo?.mobile_money_name || paymentInfo?.bank_account_name || userName)
                : (paymentMethod === 'moneywise' ? (selectedRecipient?.name || resolvedName) : resolvedName);

            const data: any = {
                description,
                department,
                estimated_total: getTotal(),
                items: makeExpenseList ? lineItems.map(({ description, quantity, unit_price, estimated_amount }) => ({
                    description, quantity: Number(quantity), unit_price: Number(unit_price), estimated_amount: Number(estimated_amount),
                })) : undefined,
                payment_method: paymentMethodToUse,
                recipient_account: recipientAccountToUse,
                recipient_bank_code: recipientBankCodeToUse,
                recipient_name: recipientNameToUse,
                recipient_organization_id: paymentMethod === 'moneywise' ? (selectedRecipient?.organization_id || undefined) : undefined,
            };
            if (importInvoice && scannedInvoice) {
                data.invoice_path = scannedInvoice.path;
                data.invoice_lines_keep = lineItems.filter((i) => String(i.id).startsWith('inv-')).map((i) => Number(String(i.id).slice(4)));
            }
            const created = await requisitionService.create(data);
            // Remember who this was for, so next time it is one tap. Never blocks or fails the payment.
            if (!useMyAccount && currentRecipient) void recipientsService.recordUse(currentRecipient).then(refreshRecipients).catch(() => undefined);
            let sentRequisitionId: string | null = null;
            const sentRecipientName = recipientNameToUse || null;

            if (autoAuthorize && userRole === 'ADMIN' && !useMyAccount) {
                try {
                    const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
                    const normalizedPhone = cleanPhone.startsWith('260') ? '0' + cleanPhone.substring(3) : cleanPhone;
                    const recipientAccount = paymentMethod === 'moneywise'
                        ? (selectedRecipient?.id || mwQuery)
                        : (paymentMethod === 'mobile' ? normalizedPhone : accountNumber);
                    const recipientBankCode = paymentMethod === 'moneywise'
                        ? 'moneywise'
                        : (paymentMethod === 'mobile' ? momoOperator : bankId).toLowerCase();

                    const result = await requisitionService.autoDisburse(created.id, {
                        payment_method: paymentMethod === 'moneywise' ? 'MONEYWISE_PAY' : 'MONEYWISE_WALLET',
                        total_prepared: getTotal(),
                        recipient_account: recipientAccount,
                        recipient_bank_code: recipientBankCode,
                        recipient_account_name: recipientNameToUse || undefined,
                        recipient_organization_id: paymentMethod === 'moneywise' ? (selectedRecipient?.organization_id || undefined) : undefined,
                        ...(cardBank ? { recipient_swift_code: swiftCode.replace(/\s/g, '').toUpperCase(), recipient_phone: holderPhone } : {}),
                        wallet_id: selectedWalletId || undefined,
                    });

                    if (result.lencoStatus === 'pending') {
                        for (let attempt = 0; attempt < 8; attempt++) {
                            await new Promise((r) => setTimeout(r, 4000));
                            const poll = await requisitionService.verifyDisbursement(created.id);
                            if (poll.status === 'successful') break;
                            if (poll.status === 'failed') {
                                throw new Error(poll.error || poll.details?.reasonForFailure || 'The transfer was rejected by Lenco.');
                            }
                        }
                    }
                    sentRequisitionId = created.id;
                } catch (disbErr: any) {
                    setActiveRequisitionId(created.id);
                    setError(`${disbErr.message || 'Disbursement failed.'} The requisition was created — open it to disburse manually.`);
                    setSubmitting(false);
                    return;
                }
            }

            qc.invalidateQueries({ queryKey: ['requisitions'] });
            qc.invalidateQueries({ queryKey: ['wallets'] });
            // A personal payment that has gone out: show the "money sent" popup (account it was filed under + budget left) on the
            // screen we return to.
            if (isPersonal && sentRequisitionId) showSendResult({ requisitionId: sentRequisitionId, amount: getTotal(), recipient: sentRecipientName });
            finishToGrow(safeBack);
        } catch (e: any) {
            setError(e?.message ?? 'Submission failed. Please try again.');
            if (e?.activeRequisitionId) setActiveRequisitionId(e.activeRequisitionId);
        } finally {
            setSubmitting(false);
        }
    };

    const total = getTotal();

    return (
        <KeyboardAvoidingView style={styles.root} behavior="padding">
            <Stack.Screen options={{ headerShown: false }} />

            <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
                <Text style={styles.headerTitle}>{isPersonal ? 'New Transaction' : 'New Requisition'}</Text>
                <Pressable onPress={() => safeBack()} style={styles.closeBtn} hitSlop={8} accessibilityLabel="Close">
                    <X size={16} color={colors.navy} strokeWidth={3} />
                </Pressable>
            </View>

            {!(keyboardUp && activeTab === 'basic' && stage === 3) && <AnimatedSegmented
                value={activeTab}
                onChange={(v) => setActiveTab(v as WizardTab)}
                trackStyle={styles.tabTrack}
                indicatorStyle={styles.tabIndicator}
                itemStyle={styles.tab}
                items={TABS.map((t) => ({
                    value: t.value,
                    content: <Text style={[styles.tabText, activeTab === t.value && styles.tabTextActive]}>{t.label}</Text>,
                }))}
            />}

            <ScrollView
                ref={scrollRef}
                contentContainerStyle={[styles.scroll, kbHeight > 0 && { paddingBottom: kbHeight + 120 }]}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                onScroll={(e) => { scrollY.current = e.nativeEvent.contentOffset.y; }}
                scrollEventThrottle={16}
            >
                <AnimatedTabContent tabKey={activeTab} index={TABS.findIndex((t) => t.value === activeTab)}>
                {activeTab === 'buy' ? (
                    <BuyBills />
                ) : activeTab !== 'basic' ? (
                    <View style={styles.comingSoon}>
                        <View style={styles.comingSoonIcon}><AlertCircle size={28} color={colors.borderStrong} /></View>
                        <Text style={styles.comingSoonTitle}>Order Feature Loading</Text>
                        <Text style={styles.comingSoonSub}>This feature is coming soon. Stay tuned!</Text>
                    </View>
                ) : (
                    <>
                        {outstandingRequisition && (
                            <View style={styles.safeguardCard}>
                                <View style={styles.safeguardHead}>
                                    <AlertCircle size={16} color={colors.warn} />
                                    <Text style={styles.safeguardTitle}>Accountability Safeguard Active</Text>
                                </View>
                                <Text style={styles.safeguardText}>
                                    You have an outstanding requisition that still needs reconciliation. You can still create this requisition as a draft, but no funds can be disbursed for it until your active cycle is completed.
                                </Text>
                                <Pressable
                                    style={styles.safeguardCta}
                                    onPress={() => router.push(`/requisition/${outstandingRequisition.id}`)}
                                >
                                    <Text style={styles.safeguardCtaText}>
                                        Reconcile {outstandingRequisition.reference_number || `#${outstandingRequisition.id.slice(0, 8)}`}
                                    </Text>
                                    <ArrowRight size={14} color="#FFFFFF" />
                                </Pressable>
                            </View>
                        )}

                        {error && (
                            <View style={styles.errorCard}>
                                <AlertCircle size={16} color={colors.danger} />
                                <Text style={styles.errorText}>{error}</Text>
                                {activeRequisitionId && (
                                    <Pressable
                                        style={styles.errorCta}
                                        onPress={() => router.replace(`/requisition/${activeRequisitionId}`)}
                                    >
                                        <Text style={styles.errorCtaText}>Finish Transaction</Text>
                                        <ArrowRight size={14} color="#FFFFFF" />
                                    </Pressable>
                                )}
                            </View>
                        )}

                        {stage === 1 && (
                            <View style={styles.stageGap}>
                                <Text style={styles.stageTitle}>Request Details</Text>

                                <TourTarget id="send-form">
                                <View style={styles.field}>
                                    <Text style={styles.label}>Purpose of funds</Text>
                                    <TextInput
                                        style={styles.input}
                                        value={description}
                                        onChangeText={setDescription}
                                        placeholder="What is this request for?"
                                        placeholderTextColor={colors.textFaint}
                                    />
                                </View>
                                </TourTarget>

                                {useDepartments && (
                                    <View style={styles.field}>
                                        <Text style={styles.label}>Department</Text>
                                        <Pressable style={styles.selectInput} onPress={() => setDeptPickerOpen(true)}>
                                            <Text style={[styles.selectInputText, !department && styles.selectInputPlaceholder]}>
                                                {department || 'Select Department'}
                                            </Text>
                                            <ChevronDown size={16} color={colors.textFaint} />
                                        </Pressable>
                                    </View>
                                )}

                                {!isPersonal && (
                                <ToggleRow
                                    icon={<User size={20} color={useMyAccount ? colors.blue : colors.textFaint} />}
                                    title="Send to my account"
                                    subtitle="Use details from your profile"
                                    value={useMyAccount}
                                    onToggle={() => setUseMyAccount((v) => {
                                        const next = !v;
                                        cacheStoreSync.setItem(PREF_USE_MY_ACCOUNT, String(next));
                                        return next;
                                    })}
                                />
                                )}

                                {useMyAccount && (
                                    loadingProfile ? (
                                        <View style={styles.profileLoading}>
                                            <ActivityIndicator size="small" color={colors.textFaint} />
                                            <Text style={styles.profileLoadingText}>Checking your account details...</Text>
                                        </View>
                                    ) : paymentInfo && (paymentInfo.bank_account_number || paymentInfo.mobile_money_number) ? (
                                        <View style={styles.profileFoundCard}>
                                            <View style={styles.profileFoundHeader}>
                                                <CheckCircle size={14} color={colors.positiveInk} />
                                                <Text style={styles.profileFoundLabel}>Profile Details Found</Text>
                                            </View>
                                            {!!paymentInfo.bank_account_number && (
                                                <View style={styles.profileRow}>
                                                    <Building2 size={14} color={colors.textFaint} />
                                                    <Text style={styles.profileRowText}>{paymentInfo.bank_name} · {paymentInfo.bank_account_number}</Text>
                                                </View>
                                            )}
                                            {!!paymentInfo.mobile_money_number && (
                                                <View style={styles.profileRow}>
                                                    <Smartphone size={14} color={colors.textFaint} />
                                                    <Text style={styles.profileRowText}>{paymentInfo.mobile_money_provider} · {paymentInfo.mobile_money_number}</Text>
                                                </View>
                                            )}
                                        </View>
                                    ) : (
                                        <View style={styles.warnCard}>
                                            <AlertCircle size={16} color={colors.warn} />
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.warnTitle}>No account details found</Text>
                                                <Text style={styles.warnSub}>Please add your bank or mobile money details in Settings → My Profile to use this option.</Text>
                                            </View>
                                        </View>
                                    )
                                )}

                                <ToggleRow
                                    icon={<FileText size={20} color={importInvoice ? colors.blue : colors.textFaint} />}
                                    title="Import invoice"
                                    subtitle="Scan it, prices are filled in and locked"
                                    value={importInvoice}
                                    onToggle={() => {
                                        const next = !importInvoice;
                                        setImportInvoice(next);
                                        if (next) setMakeExpenseList(true);
                                        else { setScannedInvoice(null); setInvoiceScanError(null); setLineItems([blankItem()]); }
                                    }}
                                />
                                {importInvoice && (
                                    <View style={styles.invoiceBox}>
                                        {invoiceScanLoading ? (
                                            <View style={styles.invoiceRow}><ActivityIndicator color={colors.blue} /><Text style={styles.invoiceText}>Reading your invoice…</Text></View>
                                        ) : scannedInvoice ? (
                                            <View style={{ gap: 6 }}>
                                                <Text style={styles.invoiceTitle}>{scannedInvoice.supplier || 'Invoice'}{scannedInvoice.invoice_number ? ` · ${scannedInvoice.invoice_number}` : ''}</Text>
                                                <View style={styles.invoiceRow}><Lock size={13} color={colors.textMuted} /><Text style={styles.invoiceText}>{scannedInvoice.lines.length} lines, {formatKwacha(scannedInvoice.total_zmw)} · prices locked</Text></View>
                                                {(scannedInvoice.warnings || []).map((w: string, i: number) => <Text key={i} style={styles.invoiceWarn}>{w}</Text>)}
                                                <Pressable onPress={chooseInvoiceFile}><Text style={styles.invoiceLink}>Use a different invoice</Text></Pressable>
                                            </View>
                                        ) : (
                                            <View style={styles.invoiceRow}>
                                                <Pressable style={styles.invoiceBtn} onPress={takeInvoicePhoto}><Camera size={18} color={colors.blue} /><Text style={styles.invoiceBtnText}>Take photo</Text></Pressable>
                                                <Pressable style={styles.invoiceBtn} onPress={chooseInvoiceFile}><Upload size={18} color={colors.blue} /><Text style={styles.invoiceBtnText}>Choose file</Text></Pressable>
                                            </View>
                                        )}
                                        {invoiceScanError ? <Text style={styles.invoiceError}>{invoiceScanError}</Text> : null}
                                    </View>
                                )}
                                <ToggleRow
                                    icon={<List size={20} color={makeExpenseList ? colors.blue : colors.textFaint} />}
                                    title="Create item list"
                                    subtitle="Add specific items and prices"
                                    value={makeExpenseList}
                                    onToggle={() => setMakeExpenseList((v) => {
                                        const next = !v;
                                        if (next) { setImportInvoice(false); setScannedInvoice(null); }
                                        cacheStoreSync.setItem(PREF_MAKE_EXPENSE_LIST, String(next));
                                        return next;
                                    })}
                                />
                            </View>
                        )}

                        {stage === 2 && (
                            <View style={styles.stageGap}>
                                <View style={styles.rowBetween}>
                                    <Text style={styles.stageTitle}>Expense List</Text>
                                    <Text style={styles.stageTotalHeader}>{formatKwacha(total)}</Text>
                                </View>
                                {lineItems.map((item, idx) => (
                                    <View key={item.id} style={styles.itemBlock}>
                                        <View style={styles.itemTopRow}>
                                            <View style={styles.itemIndexBadge}><Text style={styles.itemIndexText}>{idx + 1}</Text></View>
                                            <TextInput
                                                style={styles.itemDescInput}
                                                value={item.description}
                                                editable={!item.price_locked}
                                                onChangeText={(v) => updateLineItem(item.id, { description: v })}
                                                placeholder="Item Description"
                                                placeholderTextColor={colors.textFaint}
                                            />
                                            <Text style={styles.itemAmount}>{item.estimated_amount > 0 ? formatKwacha(item.estimated_amount) : '-'}</Text>
                                            <Pressable onPress={() => removeLineItem(item.id)} hitSlop={8}>
                                                <Trash2 size={18} color={colors.textFaint} />
                                            </Pressable>
                                        </View>
                                        <View style={styles.itemBottomRow}>
                                            <View style={styles.itemPriceWrap}>
                                                <Text style={styles.itemPricePrefix}>K</Text>
                                                <TextInput
                                                    style={styles.itemPriceInput}
                                                    value={item.unit_price ? String(item.unit_price) : ''}
                                                    editable={!item.price_locked}
                                                    onChangeText={(v) => updateLineItem(item.id, { unit_price: Number(v.replace(/[^0-9.]/g, '')) || 0 })}
                                                    keyboardType="decimal-pad" inputAccessoryViewID={KB_DONE_ID}
                                                    placeholder="0.00"
                                                    placeholderTextColor={colors.textFaint}
                                                />
                                            </View>
                                            <View style={styles.qtyStepper}>
                                                <Pressable style={styles.qtyBtn} onPress={() => updateLineItem(item.id, { quantity: Math.max(1, item.quantity - 1) })}>
                                                    <Minus size={14} color={colors.textMuted} />
                                                </Pressable>
                                                <Text style={styles.qtyValue}>{item.quantity}</Text>
                                                <Pressable style={styles.qtyBtn} onPress={() => updateLineItem(item.id, { quantity: item.quantity + 1 })}>
                                                    <Plus size={14} color={colors.textMuted} />
                                                </Pressable>
                                            </View>
                                        </View>
                                    </View>
                                ))}
                                <Pressable style={styles.addItemBtn} onPress={addLineItem}>
                                    <Plus size={18} color={colors.textFaint} />
                                    <Text style={styles.addItemText}>Add Another Item</Text>
                                </Pressable>
                            </View>
                        )}

                        {stage === 5 && (
                            <View style={styles.stageGap}>
                                <View>
                                    <Text style={styles.stageTitle}>Amount Requested</Text>
                                    <Text style={styles.stageSub}>Enter the total amount you are requesting.</Text>
                                </View>
                                <View style={styles.field}>
                                    <Text style={styles.label}>Amount (ZMW)</Text>
                                    <View style={styles.amountWrap}>
                                        <Text style={styles.amountPrefix}>K</Text>
                                        <TextInput
                                            style={styles.amountInput}
                                            value={manualAmount}
                                            onChangeText={(v) => setManualAmount(v.replace(/[^0-9.]/g, ''))}
                                            keyboardType="decimal-pad" inputAccessoryViewID={KB_DONE_ID}
                                            placeholder="0.00"
                                            placeholderTextColor={colors.textFaint}
                                            autoFocus
                                        />
                                    </View>
                                </View>
                            </View>
                        )}

                        {stage === 3 && (
                            <View style={styles.stageGap}>
                                <Text style={styles.stageTitle}>Payment Method</Text>

                                {!useMyAccount && saved.data && (
                                    <SavedRecipientsStrip
                                        favorites={saved.data.favorites}
                                        recents={saved.data.recents}
                                        onPick={(r) => { void pickSaved(r); }}
                                        onToggleFavorite={(r) => { void toggleFavoriteOf({ method: r.method, account: r.account, bankCode: r.bankCode, name: r.name }, r.favorite); }}
                                    />
                                )}

                                <View ref={methodSelectRef} collapsable={false}>
                                <AnimatedSegmented
                                    value={paymentMethod}
                                    onChange={(v) => setPaymentMethod(v as 'moneywise' | 'mobile' | 'bank')}
                                    trackStyle={styles.methodTrack}
                                    indicatorStyle={styles.methodIndicator}
                                    itemStyle={styles.methodBtn}
                                    items={[
                                        {
                                            value: 'moneywise',
                                            content: <Text style={[styles.methodBtnText, paymentMethod === 'moneywise' && styles.methodBtnTextActive]}>MoneyWise</Text>,
                                        },
                                        {
                                            value: 'mobile',
                                            content: <Text style={[styles.methodBtnText, paymentMethod === 'mobile' && styles.methodBtnTextActive]}>Mobile Money</Text>,
                                        },
                                        {
                                            value: 'bank',
                                            content: <Text style={[styles.methodBtnText, paymentMethod === 'bank' && styles.methodBtnTextActive]}>Bank Account</Text>,
                                        },
                                    ]}
                                />
                                </View>

                                <AnimatedTabContent
                                    tabKey={paymentMethod}
                                    index={paymentMethod === 'moneywise' ? 0 : paymentMethod === 'mobile' ? 1 : 2}
                                    style={{ gap: 18 }}
                                >
                                {paymentMethod === 'moneywise' ? (
                                    <View style={{ gap: 16 }}>
                                        {selectedRecipient ? (
                                            /* Verified Recipient Card */
                                            <View style={styles.verifiedRecipientCard}>
                                                <View style={styles.verifiedHeaderRow}>
                                                    <View style={styles.verifiedBadge}>
                                                        <ShieldCheck size={14} color="#059669" />
                                                        <Text style={styles.verifiedBadgeText}>Verified MoneyWise Account</Text>
                                                    </View>
                                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                                        {currentRecipient && <FavoriteStar on={isFavorite} busy={starBusy} onPress={() => { void toggleFavoriteOf(currentRecipient, isFavorite); }} />}
                                                        <Pressable style={styles.changeRecipientBtn} onPress={handleClearRecipient}>
                                                            <Text style={styles.changeRecipientText}>Change</Text>
                                                        </Pressable>
                                                    </View>
                                                </View>

                                                <View style={styles.recipientInfoRow}>
                                                    <RecipientAvatar
                                                        name={selectedRecipient.name}
                                                        logoUrl={selectedRecipient.logo_url}
                                                        size={48}
                                                    />
                                                    <View style={{ flex: 1, gap: 2 }}>
                                                        <Text style={styles.recipientNameText}>{selectedRecipient.name}</Text>
                                                        <Text style={styles.recipientHandleText}>
                                                            {selectedRecipient.username ? `@${selectedRecipient.username}` : (selectedRecipient.email || selectedRecipient.phone)}
                                                        </Text>
                                                    </View>
                                                </View>

                                                <View style={styles.instantP2PFooter}>
                                                    <Text style={styles.instantP2PText}>Instant wallet-to-wallet transfer · Zero platform fee</Text>
                                                </View>
                                            </View>
                                        ) : (
                                            /* Recipient Search & Autosuggest */
                                            <View style={{ gap: 12 }}>
                                                <View style={styles.field}>
                                                    <Text style={styles.label}>Search Recipient</Text>
                                                    <View ref={mwFieldRef} style={styles.searchRecipientWrap}>
                                                        <Search size={18} color={colors.textFaint} style={{ marginLeft: 14 }} />
                                                        <TextInput
                                                            style={styles.searchRecipientInput}
                                                            value={mwQuery}
                                                            onChangeText={setMwQuery}
                                                            onFocus={() => bringIntoView(mwFieldRef)}
                                                            placeholder="Email, @username, phone, or MW-ID"
                                                            placeholderTextColor={colors.textFaint}
                                                            autoCapitalize="none"
                                                            autoCorrect={false}
                                                        />
                                                        {searchingMw ? (
                                                            <ActivityIndicator size="small" color={colors.blue} style={{ marginRight: 14 }} />
                                                        ) : mwQuery.length > 0 ? (
                                                            <Pressable onPress={() => setMwQuery('')} hitSlop={8} style={{ marginRight: 14 }}>
                                                                <X size={16} color={colors.textFaint} />
                                                            </Pressable>
                                                        ) : null}
                                                    </View>
                                                </View>

                                                {/* Suggestions matches list */}
                                                {mwSuggestions.length > 0 ? (
                                                    <View style={styles.suggestionsContainer}>
                                                        <Text style={styles.suggestionsHeader}>Matches on MoneyWise</Text>
                                                        {mwSuggestions.map((item) => (
                                                            <Pressable
                                                                key={item.id}
                                                                style={({ pressed }) => [styles.suggestionRow, pressed && { backgroundColor: colors.canvasAlt }]}
                                                                onPress={() => handleSelectRecipient(item)}
                                                            >
                                                                <RecipientAvatar
                                                                    name={item.name}
                                                                    logoUrl={item.logo_url}
                                                                    size={38}
                                                                />
                                                                <View style={{ flex: 1, gap: 2 }}>
                                                                    <View style={styles.rowBetween}>
                                                                        <Text style={styles.suggestionName}>{item.name}</Text>
                                                                        <View style={[
                                                                            styles.accountTypeBadge,
                                                                            item.account_type === 'PERSONAL' ? styles.typePersonal : styles.typeBusiness
                                                                        ]}>
                                                                            <Text style={[
                                                                                styles.accountTypeText,
                                                                                item.account_type === 'PERSONAL' ? { color: colors.blue } : { color: '#059669' }
                                                                            ]}>
                                                                                {item.account_type === 'PERSONAL' ? 'Personal' : 'Business'}
                                                                            </Text>
                                                                        </View>
                                                                    </View>
                                                                    <Text style={styles.suggestionSub}>
                                                                        {item.username ? `@${item.username}` : (item.email || item.phone)} · {item.organization_name}
                                                                    </Text>
                                                                </View>
                                                                <ArrowRight size={16} color={colors.textFaint} />
                                                            </Pressable>
                                                        ))}
                                                    </View>
                                                ) : mwQuery.trim().length >= 2 && !searchingMw ? (
                                                    <View style={styles.noMatchCard}>
                                                        <AlertCircle size={16} color={colors.textFaint} />
                                                        <Text style={styles.noMatchText}>No MoneyWise account found matching "{mwQuery}"</Text>
                                                    </View>
                                                ) : null}
                                            </View>
                                        )}
                                    </View>
                                ) : paymentMethod === 'mobile' ? (
                                    <View style={styles.field}>
                                        <Text style={styles.label}>Phone Number or Contact</Text>
                                        <Text style={styles.fieldHint}>Enter a number to verify the account holder, or type a name to search your contacts.</Text>
                                        <View ref={phoneFieldRef} style={styles.phoneWrap} collapsable={false}>
                                            <TextInput
                                                style={[styles.phoneInput, { paddingRight: momoOperator ? 128 : 56 }]}
                                                value={momoText}
                                                onChangeText={onMomoTextChange}
                                                placeholder="Number, or search a contact by name"
                                                placeholderTextColor={colors.textFaint}
                                                autoCapitalize="none"
                                                autoCorrect={false}
                                                onFocus={() => bringIntoView(phoneFieldRef)}
                                            />
                                            <Pressable
                                                style={[styles.contactsBtn, { right: momoOperator ? 78 : 10 }]}
                                                onPress={() => setContactPickerOpen(true)}
                                                hitSlop={8}
                                                accessibilityLabel="Choose from contacts"
                                            >
                                                <BookUser size={18} color={colors.blue} />
                                            </Pressable>
                                            {!!momoOperator && (
                                                <View style={styles.operatorBadge}>
                                                    <Text style={[
                                                        styles.operatorBadgeText,
                                                        momoOperator === 'AIRTEL' && { color: '#EF4444' },
                                                        momoOperator === 'MTN' && { color: '#D97706' },
                                                        momoOperator === 'ZAMTEL' && { color: '#059669' },
                                                    ]}>{momoOperator}</Text>
                                                </View>
                                            )}
                                        </View>
                                        {!!contactQuery && <ContactSuggestions query={contactQuery} book={contactBook} onPick={pickContact} />}
                                        {!!pickedContactName && !contactQuery && (
                                            <Text style={styles.pickedContact}>Sending to {pickedContactName}</Text>
                                        )}
                                    </View>
                                ) : (
                                    <>
                                        <View style={styles.field}>
                                            <Text style={styles.label}>Bank</Text>
                                            <View ref={bankFieldRef} collapsable={false}>
                                                <InlineSearchSelect
                                                    items={banks.map((b) => ({ id: String(b.id ?? b.code), label: b.name }))}
                                                    selectedId={bankId || null}
                                                    placeholder="Select Bank"
                                                    searchPlaceholder="Search banks…"
                                                    onSelect={(item) => setBankId(item.id)}
                                                    renderIcon={(label) => <BankAvatar name={label} size={22} />}
                                                    onOpen={() => bringIntoView(bankFieldRef)}
                                                    onQueryChange={() => bringIntoView(bankFieldRef)}
                                                />
                                            </View>
                                        </View>
                                        <View style={styles.field}>
                                            <Text style={styles.label}>Account Number</Text>
                                            <TextInput
                                                style={styles.input}
                                                value={accountNumber}
                                                onChangeText={setAccountNumber}
                                                placeholder="Enter account number"
                                                placeholderTextColor={colors.textFaint}
                                                keyboardType="number-pad" inputAccessoryViewID={KB_DONE_ID}
                                            />
                                        </View>
                                    </>
                                )}
                                </AnimatedTabContent>

                                {paymentMethod !== 'moneywise' && (phoneNumber.length >= 10 || accountNumber.length >= 5) && (
                                    <View style={styles.holderCard}>
                                        {confirmingName
                                            ? <ActivityIndicator size="small" color={colors.blue} />
                                            : resolvedName
                                                ? <CheckCircle size={16} color={colors.positiveInk} />
                                                : <AlertCircle size={16} color={colors.warn} />}
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.holderLabel}>Account Holder</Text>
                                            <Text style={styles.holderName}>{confirmingName ? 'Verifying account...' : (resolvedName || 'Waiting for valid details...')}</Text>
                                        </View>
                                        {currentRecipient && <FavoriteStar on={isFavorite} busy={starBusy} onPress={() => { void toggleFavoriteOf(currentRecipient, isFavorite); }} />}
                                    </View>
                                )}
                            </View>
                        )}

                        {stage === 4 && (
                            <View style={styles.stageGap}>
                                <Text style={styles.reviewHeader}>Transaction Summary</Text>

                                <View style={styles.heroWrap}>
                                    <View style={styles.heroLabelRow}>
                                        <Mail size={16} color={colors.textMuted} />
                                        <Text style={styles.heroLabel}>Total Amount</Text>
                                    </View>
                                    <Text style={styles.heroAmount}>{formatKwacha(total)}</Text>
                                </View>

                                <View style={styles.reviewCard}>
                                    <View style={styles.reviewRow}>
                                        <Text style={styles.reviewLabel}>Payment Method</Text>
                                        <Text style={styles.reviewValue}>
                                            {paymentMethod === 'moneywise' ? 'MoneyWise Pay' : paymentMethod === 'mobile' ? 'Mobile Money' : 'Bank Transfer'}
                                        </Text>
                                    </View>

                                    {paymentMethod === 'moneywise' && selectedRecipient ? (
                                        <>
                                            <View style={styles.reviewRow}>
                                                <Text style={styles.reviewLabel}>Recipient</Text>
                                                <Text style={styles.reviewValue}>{selectedRecipient.name}</Text>
                                            </View>
                                            <View style={styles.reviewRow}>
                                                <Text style={styles.reviewLabel}>Account</Text>
                                                <Text style={styles.reviewValue}>
                                                    {selectedRecipient.username ? `@${selectedRecipient.username}` : (selectedRecipient.email || selectedRecipient.moneywise_id)}
                                                </Text>
                                            </View>
                                            <View style={styles.reviewRow}>
                                                <Text style={styles.reviewLabel}>Destination Workspace</Text>
                                                <Text style={styles.reviewValue}>{selectedRecipient.organization_name}</Text>
                                            </View>
                                            <View style={styles.reviewRow}>
                                                <Text style={styles.reviewLabel}>Transfer Fee</Text>
                                                <Text style={[styles.reviewValue, { color: '#059669' }]}>K0.00 (Instant Free Transfer)</Text>
                                            </View>
                                        </>
                                    ) : (
                                        <>
                                            <View style={styles.reviewRow}>
                                                <Text style={styles.reviewLabel}>Account Number</Text>
                                                <Text style={styles.reviewValue}>{paymentMethod === 'mobile' ? phoneNumber : accountNumber}</Text>
                                            </View>
                                            <View style={styles.reviewRow}>
                                                <Text style={styles.reviewLabel}>Account Name</Text>
                                                <Text style={styles.reviewValue}>{useMyAccount ? (paymentInfo?.mobile_money_name || paymentInfo?.bank_account_name || 'My Account') : (resolvedName || '—')}</Text>
                                            </View>
                                        </>
                                    )}
                                </View>

                                {autoAuthorize && !useMyAccount && wallets.length > 1 && (
                                    <View style={styles.reviewCard}>
                                        <Text style={styles.label}>Send From Wallet</Text>
                                        <Pressable style={[styles.selectInput, { marginTop: 8 }]} onPress={() => setWalletPickerOpen(true)}>
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.selectInputText}>{wallets.find((w) => w.id === selectedWalletId)?.name || 'Select Wallet'}</Text>
                                                {!!selectedWalletLine && <Text style={styles.selectInputSub}>{selectedWalletLine}</Text>}
                                                {!!selectedWalletRow?.is_card_wallet && <Text style={styles.selectInputSub}>Paid from your Card Wallet. A payout charge of {formatKwacha(cardFee)} is added.</Text>}
                                            </View>
                                            <ChevronDown size={16} color={colors.textFaint} />
                                        </Pressable>
                                        {!!selectedWalletRow?.is_card_wallet && paymentMethod === 'bank' && (
                                            <View style={{ marginTop: 12, gap: 8 }}>
                                                <Text style={styles.label}>Bank</Text>
                                                <InlineSearchSelect
                                                    items={(lipilaBanks.data?.banks ?? []).map((b) => ({ id: b.swiftCode, label: `${b.name} (${b.swiftCode})` }))}
                                                    selectedId={swiftCode || null}
                                                    placeholder={lipilaBanks.data ? 'Choose the bank' : 'Loading banks…'}
                                                    searchPlaceholder="Search banks…"
                                                    onSelect={(i) => { setSwiftCode(i.id); setError(null); }}
                                                />
                                                <Text style={styles.label}>Account holder’s phone number</Text>
                                                <TextInput style={styles.input} value={holderPhone} onChangeText={(t) => { setHolderPhone(t); setError(null); }} keyboardType="phone-pad" placeholder="097…" placeholderTextColor={colors.textFaint} />
                                            </View>
                                        )}
                                    </View>
                                )}

                                {makeExpenseList && (
                                    <View style={styles.reviewCard}>
                                        {lineItems.filter((i) => i.description).map((item) => (
                                            <View key={item.id} style={styles.reviewRow}>
                                                <Text style={styles.reviewItemDesc}>{item.description}</Text>
                                                <Text style={styles.reviewValue}>{formatKwacha(item.estimated_amount)}</Text>
                                            </View>
                                        ))}
                                        <View style={styles.reviewTotalRow}>
                                            <Text style={styles.reviewTotalLabel}>Requisition Total</Text>
                                            <Text style={styles.reviewTotalLabel}>{formatKwacha(total)}</Text>
                                        </View>
                                    </View>
                                )}
                            </View>
                        )}
                    </>
                )}
                </AnimatedTabContent>
            </ScrollView>

            {activeTab === 'basic' && (
                // With the keyboard up the bar stays, slimmer and right above it, so Back / Next never need the keyboard closed first.
                <View style={[styles.footer, keyboardUp ? styles.footerCompact : { paddingBottom: insets.bottom + 20 }]}>
                    {stage === 4 && isWalletBalanceInsufficient && !keyboardUp && (
                        <View style={styles.fundsAlert} accessibilityRole="alert">
                            <View style={styles.fundsAlertIcon}><AlertCircle size={20} color={colors.danger} /></View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.fundsAlertTitle}>Insufficient funds</Text>
                                <Text style={styles.fundsAlertBody}>
                                    {selectedWalletBalance && selectedWalletBalance > 0
                                        ? `Your wallet has ${formatKwacha(selectedWalletBalance)} but this needs ${formatKwacha(total)}. Add ${formatKwacha(total - selectedWalletBalance)} to continue`
                                        : `Your wallet is empty and this needs ${formatKwacha(total)}. Add money to continue`}
                                    {wallets.length > 1 ? ', or send from another wallet.' : '.'}
                                </Text>
                                <Pressable
                                    style={({ pressed }) => [styles.fundsAlertBtn, pressed && { opacity: 0.85 }]}
                                    onPress={() => router.push({ pathname: '/wallet/deposit', params: { amount: String(Math.ceil(Math.max(0, total - (selectedWalletBalance || 0)))), walletId: selectedWalletId ?? '' } })}
                                    accessibilityLabel="Deposit funds"
                                >
                                    <ArrowDownToLine size={16} color="#FFFFFF" />
                                    <Text style={styles.fundsAlertBtnText}>Deposit funds</Text>
                                </Pressable>
                            </View>
                        </View>
                    )}
                    {stage !== 4 ? (
                        <View style={styles.footerRow}>
                            <Pressable style={[styles.backBtn, keyboardUp && styles.btnCompact]} onPress={handleBack}>
                                <ArrowLeft size={22} color={colors.blue} />
                            </Pressable>
                            <View style={styles.footerSpacer} />
                            <Pressable style={[styles.proceedBtn, keyboardUp && styles.btnCompact]} onPress={handleProceed}>
                                <ArrowRight size={22} color="#FFFFFF" />
                            </Pressable>
                        </View>
                    ) : (
                        <View style={styles.footerRow}>
                            <Pressable style={[styles.backBtn, keyboardUp && styles.btnCompact]} onPress={handleBack}>
                                <ArrowLeft size={22} color={colors.blue} />
                            </Pressable>
                            <Pressable
                                style={[styles.submitBtn, keyboardUp && styles.submitCompact, (submitting || isWalletBalanceInsufficient) && styles.submitBtnDisabled]}
                                onPress={handleSubmit}
                                disabled={submitting || isWalletBalanceInsufficient}
                            >
                                {submitting ? (
                                    <ActivityIndicator color="#FFFFFF" />
                                ) : (
                                    <>
                                        <Text style={styles.submitBtnText}>{autoAuthorize && !useMyAccount ? 'Send' : 'Submit Request'}</Text>
                                        <ArrowRight size={18} color="#FFFFFF" />
                                    </>
                                )}
                            </Pressable>
                        </View>
                    )}
                </View>
            )}

            <PickerSheet
                visible={deptPickerOpen}
                onClose={() => setDeptPickerOpen(false)}
                title="Select Department"
                items={orgDepartments.map((d) => ({ id: d.id, label: d.name }))}
                onSelect={(item) => { setDepartment(item.label); setDeptPickerOpen(false); }}
            />

            <ContactPickerSheet
                visible={contactPickerOpen}
                onClose={() => setContactPickerOpen(false)}
                onPick={pickContact}
                book={contactBook}
            />

            <PickerSheet
                visible={walletPickerOpen}
                onClose={() => setWalletPickerOpen(false)}
                title="Select Wallet"
                items={wallets.map((w) => ({ id: w.id, label: w.name, sublabel: walletBalanceText(w.balance), selected: w.id === selectedWalletId }))}
                onSelect={(item) => { setSelectedWalletId(item.id); setWalletPickerOpen(false); }}
            />
        </KeyboardAvoidingView>
    );
}

const ToggleRow: React.FC<{
    icon: React.ReactNode; title: string; subtitle: string; value: boolean; onToggle: () => void;
}> = ({ icon, title, subtitle, value, onToggle }) => (
    <Pressable style={styles.toggleRow} onPress={onToggle}>
        <View style={styles.toggleLeft}>
            <View style={[styles.toggleIconWrap, value ? styles.toggleIconActive : styles.toggleIconInactive]}>{icon}</View>
            <View style={{ flex: 1 }}>
                <Text style={styles.toggleTitle}>{title}</Text>
                <Text style={styles.toggleSub}>{subtitle}</Text>
            </View>
        </View>
        <View style={[styles.switchTrack, value ? styles.switchTrackActive : styles.switchTrackInactive]}>
            <View style={[styles.switchDot, value ? styles.switchDotActive : styles.switchDotInactive]} />
        </View>
    </Pressable>
);

/** "K27.50 available", or nothing when the balance isn't known. */
const walletBalanceText = (balance: unknown): string | null =>
    balance === null || balance === undefined || Number.isNaN(Number(balance)) ? null : `${formatKwacha(Number(balance))} available`;

const PickerSheet: React.FC<{
    visible: boolean; onClose: () => void; title: string;
    items: { id: string; label: string; /** A second line under the label, e.g. a wallet's balance. */ sublabel?: string | null; selected?: boolean }[]; searchable?: boolean;
    onSelect: (item: { id: string; label: string }) => void;
    /** Optional leading icon per row, e.g. a bank logo — keyed by the row's label. */
    renderIcon?: (label: string) => React.ReactNode;
}> = ({ visible, onClose, title, items, searchable, onSelect, renderIcon }) => {
    const [query, setQuery] = useState('');
    const filtered = query ? items.filter((i) => i.label.toLowerCase().includes(query.toLowerCase())) : items;

    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <Pressable style={styles.pickerBackdrop} onPress={onClose}>
                <Pressable style={styles.pickerSheet} onPress={(e) => e.stopPropagation()}>
                    <Text style={styles.pickerTitle}>{title}</Text>
                    {searchable && (
                        <View style={styles.pickerSearchWrap}>
                            <Search size={15} color={colors.textFaint} />
                            <TextInput
                                style={styles.pickerSearchInput}
                                value={query}
                                onChangeText={setQuery}
                                placeholder="Search"
                                placeholderTextColor={colors.textFaint}
                            />
                        </View>
                    )}
                    <FlatList
                        data={filtered}
                        keyExtractor={(item) => item.id}
                        style={styles.pickerList}
                        keyboardShouldPersistTaps="handled"
                        renderItem={({ item }) => (
                            <Pressable style={styles.pickerRow} onPress={() => onSelect(item)}>
                                {renderIcon?.(item.label)}
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.pickerRowText}>{item.label}</Text>
                                    {!!item.sublabel && <Text style={styles.pickerRowSub}>{item.sublabel}</Text>}
                                </View>
                                {item.selected && <Check size={16} color={colors.blue} />}
                            </Pressable>
                        )}
                    />
                </Pressable>
            </Pressable>
        </Modal>
    );
};

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.surface },
    header: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24,
        paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.canvasAlt,
    },
    headerTitle: { fontFamily: fonts.bodyBold, fontSize: 18, color: colors.navy },
    closeBtn: {
        width: 32, height: 32, borderRadius: 16, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center',
        shadowColor: colors.blue, shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 4,
    },
    tabTrack: {
        flexDirection: 'row', gap: 4, marginHorizontal: 24, marginTop: 8, padding: 4,
        backgroundColor: colors.chipActiveBg, borderRadius: radius.pill,
    },
    tab: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
    tabIndicator: {
        borderRadius: radius.pill,
        backgroundColor: colors.surface,
        shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1,
    },
    tabText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    tabTextActive: { color: colors.text },
    scroll: { padding: 24, paddingBottom: 40 },
    comingSoon: { alignItems: 'center', justifyContent: 'center', paddingVertical: 80, paddingHorizontal: 32 },
    comingSoonIcon: { width: 64, height: 64, borderRadius: 20, backgroundColor: colors.canvasAlt, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
    comingSoonTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.textFaint, marginBottom: 4 },
    comingSoonSub: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.borderStrong, textAlign: 'center' },
    safeguardCard: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: radius.lg, padding: 14, gap: 10, marginBottom: 20 },
    safeguardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    safeguardTitle: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#78350F', textTransform: 'uppercase', letterSpacing: 1 },
    safeguardText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#92400E', lineHeight: 18 },
    safeguardCta: { backgroundColor: '#D97706', borderRadius: radius.md, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    safeguardCtaText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#FFFFFF' },
    errorCard: { backgroundColor: '#FEF2F2', borderRadius: radius.lg, padding: 14, gap: 10, marginBottom: 20 },
    errorText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.danger, lineHeight: 18 },
    errorCta: { backgroundColor: colors.danger, borderRadius: radius.md, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    errorCtaText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#FFFFFF' },
    stageGap: { gap: 18 },
    stageTitle: { fontFamily: fonts.bodyBold, fontSize: 20, color: colors.navy },
    stageSub: { fontFamily: fonts.body, fontSize: 13, color: colors.textFaint, marginTop: 4 },
    rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    stageTotalHeader: { fontFamily: fonts.bodyBold, fontSize: 18, color: colors.navy },
    field: { gap: 6 },
    label: { fontFamily: fonts.bodyBold, fontSize: 10, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.5 },
    input: {
        fontFamily: fonts.body, fontSize: 14, color: colors.text, backgroundColor: colors.canvasAlt,
        borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingHorizontal: 18, height: 52,
    },
    selectInput: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.canvasAlt,
        borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingHorizontal: 18, minHeight: 52, paddingVertical: 6,
    },
    selectInputMain: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
    selectInputText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    selectInputPlaceholder: { color: colors.textFaint, fontFamily: fonts.body },
    toggleRow: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14,
        borderRadius: radius.lg, backgroundColor: colors.canvasAlt, borderWidth: 1, borderColor: colors.border,
    },
    toggleLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
    toggleIconWrap: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    toggleIconActive: { backgroundColor: 'rgba(0,106,255,0.1)' },
    toggleIconInactive: { backgroundColor: '#E5E7EB' },
    toggleTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.navy },
    toggleSub: { fontFamily: fonts.body, fontSize: 11, color: colors.textFaint, marginTop: 1 },
    switchTrack: { width: 44, height: 24, borderRadius: 12, padding: 2, justifyContent: 'center' },
    switchTrackActive: { backgroundColor: colors.blue },
    switchTrackInactive: { backgroundColor: '#D1D5DB' },
    switchDot: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#FFFFFF' },
    switchDotActive: { alignSelf: 'flex-end' },
    switchDotInactive: { alignSelf: 'flex-start' },
    profileLoading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 },
    profileLoadingText: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint },
    profileFoundCard: { backgroundColor: '#EEF4FF', borderWidth: 1, borderColor: 'rgba(0,106,255,0.1)', borderRadius: radius.lg, padding: 14, gap: 8 },
    profileFoundHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    profileFoundLabel: { fontFamily: fonts.bodyBold, fontSize: 10, color: colors.blue, textTransform: 'uppercase', letterSpacing: 0.5 },
    profileRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    profileRowText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.navy },
    invoiceBox: { backgroundColor: '#F5F9FF', borderWidth: 1, borderColor: '#D6E4FF', borderRadius: radius.lg, padding: 14, gap: 8 },
    invoiceRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    invoiceTitle: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    invoiceText: { fontFamily: fonts.body, fontSize: 12, color: colors.textMuted },
    invoiceWarn: { fontFamily: fonts.bodyBold, fontSize: 11, color: '#92400E', backgroundColor: '#FFFBEB', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
    invoiceError: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#B91C1C' },
    invoiceLink: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.blue },
    invoiceBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: '#D6E4FF', borderRadius: radius.lg, paddingVertical: 14 },
    invoiceBtnText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
    warnCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: radius.lg, padding: 14 },
    warnTitle: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#92400E' },
    warnSub: { fontFamily: fonts.body, fontSize: 11, color: '#B45309', marginTop: 2, lineHeight: 15 },
    itemBlock: { gap: 10, paddingBottom: 18, marginBottom: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    itemTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    itemIndexBadge: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#EEF4FF', alignItems: 'center', justifyContent: 'center' },
    itemIndexText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
    itemDescInput: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 15, color: colors.navy, padding: 0 },
    itemAmount: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.navy },
    itemBottomRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 38 },
    itemPriceWrap: { flex: 1.4, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.pill, paddingHorizontal: 16, height: 42 },
    itemPricePrefix: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textFaint, marginRight: 4 },
    itemPriceInput: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text, textAlign: 'right', padding: 0 },
    qtyStepper: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.canvasAlt, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 4, minWidth: 100 },
    qtyBtn: { width: 30, height: 36, alignItems: 'center', justifyContent: 'center' },
    qtyValue: { flex: 1, textAlign: 'center', fontFamily: fonts.bodyBold, fontSize: 13, color: colors.navy },
    addItemBtn: {
        height: 56, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.border, borderRadius: radius.xl,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    },
    addItemText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textFaint },
    amountWrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.canvasAlt, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingHorizontal: 18, height: 64 },
    amountPrefix: { fontFamily: fonts.bodyBold, fontSize: 20, color: colors.textMuted, marginRight: 6 },
    amountInput: { flex: 1, fontFamily: fonts.display, fontSize: 24, color: colors.navy, padding: 0 },
    methodTrack: { flexDirection: 'row', padding: 4, backgroundColor: colors.canvasAlt, borderRadius: radius.lg },
    methodBtn: { flex: 1, paddingVertical: 12, borderRadius: radius.md, alignItems: 'center' },
    methodIndicator: { borderRadius: radius.md, backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
    methodBtnText: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.5 },
    methodBtnTextActive: { color: '#152037' },
    phoneWrap: { position: 'relative', justifyContent: 'center' },
    phoneInput: {
        fontFamily: fonts.body, fontSize: 14, color: colors.text, backgroundColor: colors.canvasAlt,
        borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingHorizontal: 18, paddingRight: 80, height: 52,
    },
    operatorBadge: { position: 'absolute', right: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
    contactsBtn: { position: 'absolute', width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EAF1FF' },
    fieldHint: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textFaint, lineHeight: 16, marginTop: -2, marginBottom: 6 },
    pickedContact: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.textMuted, marginTop: 6 },
    operatorBadgeText: { fontFamily: fonts.bodyBold, fontSize: 9, letterSpacing: 0.5 },
    holderCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#EEF4FF', borderWidth: 1, borderColor: 'rgba(0,106,255,0.1)', borderRadius: radius.lg, padding: 14 },
    holderLabel: { fontFamily: fonts.bodyBold, fontSize: 10, color: colors.blue, textTransform: 'uppercase', letterSpacing: 0.5 },
    holderName: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.navy, marginTop: 2 },
    autoAuthWarn: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 8, paddingHorizontal: 4 },
    autoAuthWarnText: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 11, color: colors.warn, lineHeight: 15 },
    reviewHeader: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textMuted, textAlign: 'center' },
    heroWrap: { alignItems: 'center', gap: 8, paddingVertical: 8 },
    heroLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    heroLabel: { fontFamily: fonts.bodyBold, fontSize: 11, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5 },
    heroAmount: { fontFamily: fonts.display, fontSize: 48, color: colors.text, letterSpacing: -1 },
    reviewCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, padding: 20, gap: 14 },
    reviewRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    reviewLabel: { fontFamily: fonts.body, fontSize: 13, color: colors.textMuted },
    reviewValue: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    reviewItemDesc: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.textMuted, flex: 1, marginRight: 12 },
    reviewTotalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.border },
    reviewTotalLabel: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
    fundsAlert: {
        flexDirection: 'row', gap: 12, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA',
        borderRadius: radius.lg, padding: 14, marginBottom: 12,
    },
    fundsAlertIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#FEE2E2', alignItems: 'center', justifyContent: 'center' },
    fundsAlertTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#991B1B' },
    fundsAlertBody: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18, color: '#7F1D1D', marginTop: 3 },
    fundsAlertBtn: {
        alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: colors.blue,
        borderRadius: radius.pill, paddingHorizontal: 16, paddingVertical: 10, marginTop: 12,
    },
    fundsAlertBtnText: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#FFFFFF' },
    insufficientText: { fontFamily: fonts.bodyMedium, fontSize: 11, color: '#92400E', backgroundColor: '#FFFBEB', borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 8, marginTop: 4 },
    footer: { paddingHorizontal: 24, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
    footerCompact: { paddingTop: 8, paddingBottom: 8 },
    btnCompact: { width: 44, height: 44, borderRadius: 22 },
    submitCompact: { height: 44, borderRadius: 22 },
    footerRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
    footerSpacer: { flex: 1 },
    proceedBtn: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    backBtn: { width: 56, height: 56, borderRadius: 28, borderWidth: 1.5, borderColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
    submitBtn: { flex: 1, height: 56, borderRadius: 28, backgroundColor: colors.blue, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    submitBtnDisabled: { opacity: 0.5 },
    submitBtnText: { fontFamily: fonts.bodyBold, fontSize: 15, color: '#FFFFFF' },
    pickerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', justifyContent: 'flex-end' },
    pickerSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 16, paddingHorizontal: 4, maxHeight: '70%' },
    pickerTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text, paddingHorizontal: 20, marginBottom: 10 },
    pickerSearchWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 20, backgroundColor: colors.canvasAlt, borderRadius: radius.pill, paddingHorizontal: 14, height: 40, marginBottom: 8 },
    pickerSearchInput: { flex: 1, fontFamily: fonts.body, fontSize: 13, color: colors.text },
    pickerList: { paddingBottom: 32 },
    pickerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 14 },
    pickerRowText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    pickerRowSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 2 },
    selectInputSub: { fontFamily: fonts.body, fontSize: 11.5, color: colors.textFaint, marginTop: 1 },
    // MoneyWise Pay Styles
    verifiedRecipientCard: {
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.borderStrong,
        borderRadius: radius.xl,
        padding: 18,
        gap: 14,
    },
    verifiedHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingBottom: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.border,
    },
    verifiedBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: radius.pill,
    },
    verifiedBadgeText: {
        fontFamily: fonts.bodyBold,
        fontSize: 11,
        color: '#059669',
    },
    changeRecipientBtn: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: radius.pill,
    },
    changeRecipientText: {
        fontFamily: fonts.bodyBold,
        fontSize: 12,
        color: colors.blue,
    },
    recipientInfoRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
    },
    recipientNameText: {
        fontFamily: fonts.bodyBold,
        fontSize: 16,
        color: colors.navy,
    },
    recipientHandleText: {
        fontFamily: fonts.bodyMedium,
        fontSize: 13,
        color: colors.textFaint,
    },
    recipientMetaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginTop: 2,
    },
    accountTypeBadge: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
    },
    typePersonal: {
        backgroundColor: '#EEF4FF',
    },
    typeBusiness: {
        backgroundColor: '#ECFDF5',
    },
    accountTypeText: {
        fontFamily: fonts.bodyBold,
        fontSize: 10,
        textTransform: 'uppercase',
        letterSpacing: 0.5,
    },
    recipientOrgText: {
        fontFamily: fonts.bodyMedium,
        fontSize: 11,
        color: colors.textMuted,
        flexShrink: 1,
    },
    instantP2PFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: colors.canvasAlt,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: radius.md,
    },
    instantP2PText: {
        fontFamily: fonts.bodyMedium,
        fontSize: 11,
        color: colors.textMuted,
        flex: 1,
    },
    searchRecipientWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: colors.canvasAlt,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: radius.lg,
        height: 52,
    },
    searchRecipientInput: {
        flex: 1,
        fontFamily: fonts.body,
        fontSize: 14,
        color: colors.text,
        paddingHorizontal: 10,
        height: '100%',
    },
    suggestionsContainer: {
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: radius.lg,
        overflow: 'hidden',
    },
    suggestionsHeader: {
        fontFamily: fonts.bodyBold,
        fontSize: 11,
        color: colors.textFaint,
        textTransform: 'uppercase',
        letterSpacing: 0.5,
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: 6,
    },
    suggestionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border,
    },
    suggestionName: {
        fontFamily: fonts.bodyBold,
        fontSize: 14,
        color: colors.navy,
    },
    suggestionSub: {
        fontFamily: fonts.body,
        fontSize: 12,
        color: colors.textFaint,
    },
    noMatchCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: colors.canvasAlt,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: radius.lg,
        padding: 14,
    },
    noMatchText: {
        fontFamily: fonts.bodyMedium,
        fontSize: 12,
        color: colors.textFaint,
        flex: 1,
    },
    searchHintCard: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        backgroundColor: '#EEF4FF',
        borderWidth: 1,
        borderColor: 'rgba(0,106,255,0.1)',
        borderRadius: radius.lg,
        padding: 14,
    },
    searchHintText: {
        fontFamily: fonts.bodyMedium,
        fontSize: 12,
        color: colors.blue,
        lineHeight: 17,
        flex: 1,
    },
});
