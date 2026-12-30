import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { TourTarget } from '../../src/components/walkthrough/TourTarget';
import { KB_DONE_ID } from '../../src/components/KeyboardDoneBar';
import {
    View, Text, TextInput, Pressable, ScrollView, StyleSheet,
    ActivityIndicator, KeyboardAvoidingView, Modal, FlatList, Image, Keyboard, BackHandler, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, Stack, useFocusEffect } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    X, ArrowRight, Plus, Minus, Trash2, AlertCircle,
    Check, Search, BookUser, Lock, Camera, Upload, ChevronDown, ChevronRight, User, List, Smartphone, Landmark, Hash, PenLine,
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
import { colors, fonts, radius } from '../../src/theme/tokens';
import { useGoBack } from '../../src/hooks/useGoBack';
import { showSendResult } from '../../src/lib/sendResult';
import { ContactSuggestions, ContactPickerSheet, useContactBook } from '../../src/components/payments/ContactPicker';
import { InlineSearchSelect } from '../../src/components/InlineSearchSelect';
import { SavedRecipientsList, FavoriteLink, useSavedRecipients, sameRecipient, RECIPIENTS_QUERY_KEY } from '../../src/components/payments/SavedRecipients';
import { AmountDisplay, Keypad } from '../../src/components/payments/AmountPad';
import { WalletDropdown } from '../../src/components/payments/WalletDropdown';
import { AccountTag, type AccountKind } from '../../src/components/payments/AccountTag';
import { SparkleMark } from '../../src/components/icons/SparkleMark';
import { StepHeader } from '../../src/components/payments/StepHeader';
import { StepTransition } from '../../src/components/payments/StepTransition';
import { PrimaryButton } from '../../src/components/payments/PrimaryButton';
import { RecipientCard } from '../../src/components/payments/RecipientCard';
import { fieldStyles, FIELD_ICON } from '../../src/components/payments/fields';
import { suggestNotes } from '../../src/lib/paymentNotes';
import { hapticError, hapticImpact, hapticSuccess, hapticTick } from '../../src/lib/haptics';
import { celebrate } from '../../src/engagement/celebrate';
import type { ContactNumber } from '../../src/lib/contacts';
import { useFinishToGrow } from '../../src/lib/goToGrow';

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

// Amount first, then who, then a last check. Items and invoices are an extra step off the check.
type Step = 'amount' | 'who' | 'review' | 'items';
type Method = 'moneywise' | 'mobile' | 'bank';
const METHODS: { value: Method; label: string }[] = [
    { value: 'moneywise', label: 'MoneyWise' },
    { value: 'mobile', label: 'Mobile money' },
    { value: 'bank', label: 'Bank' },
];


/** "K1,250" on buttons; the cents only when there are any. */
const short = (n: number) => formatKwacha(n).replace(/\.00$/, '');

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
    const isPersonal = /workspace|personal|individual|private/i.test(activeOrgName);

    const [step, setStep] = useState<Step>('amount');
    const [amount, setAmount] = useState('');
    const [shake, setShake] = useState(0);
    const [description, setDescription] = useState('');
    const [department, setDepartment] = useState('');
    const [deptPickerOpen, setDeptPickerOpen] = useState(false);
    // Paying the requester's own bank or mobile money account (business accounts only).
    const [useMyAccount, setUseMyAccount] = useState(false);

    // Items and invoices: once used, their total is the amount and it can't be typed over.
    const [useItems, setUseItems] = useState(false);
    const [lineItems, setLineItems] = useState<LineItem[]>([blankItem()]);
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

    const [paymentMethod, setPaymentMethod] = useState<Method>('moneywise');
    const [bankId, setBankId] = useState('');
    const [accountNumber, setAccountNumber] = useState('');
    const [phoneNumber, setPhoneNumber] = useState('');
    const [momoOperator, setMomoOperator] = useState('');
    const [resolvedName, setResolvedName] = useState('');
    const [confirmingName, setConfirmingName] = useState(false);
    const [selectedWalletId, setSelectedWalletId] = useState<string | null>(null);
    // A bank transfer from the Card Wallet (Lipila) needs the bank's SWIFT code and the account holder's phone number.
    const [swiftCode, setSwiftCode] = useState('');
    const [holderPhone, setHolderPhone] = useState('');
    const [selectedWalletBalance, setSelectedWalletBalance] = useState<number | null>(null);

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
    const wallets: any[] = Array.isArray(walletsRaw) ? walletsRaw : (walletsRaw?.data || []);
    const selectedWalletRow = wallets.find((w) => w.id === selectedWalletId);
    const isCardWallet = !!selectedWalletRow?.is_card_wallet;

    useEffect(() => {
        if (wallets.length > 0 && !wallets.some((w) => w.id === selectedWalletId)) {
            setSelectedWalletId((wallets.find((w) => w.is_main) || wallets.find((w) => !w.is_card_wallet) || wallets[0]).id);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wallets.length]);

    const chooseWallet = (id: string) => {
        setSelectedWalletBalance(null);
        setSelectedWalletId(id);
        setError(null);
        if (wallets.find((w) => w.id === id)?.is_card_wallet && paymentMethod === 'moneywise') setPaymentMethod('mobile');
    };

    // Re-read the balance every time this screen comes back into view, so topping up in the wallet and returning
    // here clears the "not enough" warning straight away.
    useFocusEffect(useCallback(() => {
        if (!selectedWalletId) { setSelectedWalletBalance(null); return; }
        // The Card Wallet isn't a MoneyWise wallet: its balance came with the wallet list.
        const card = wallets.find((w: any) => w.id === selectedWalletId && w.is_card_wallet);
        if (card) { setSelectedWalletBalance(Number(card.balance) || 0); return; }
        let cancelled = false;
        cashbookService.getBalance('MONEYWISE_WALLET', undefined, selectedWalletId)
            .then((balance: any) => { if (!cancelled) setSelectedWalletBalance(Number(balance) || 0); })
            .catch(() => { if (!cancelled) setSelectedWalletBalance(null); });
        return () => { cancelled = true; };
    }, [selectedWalletId, walletsRaw]));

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
        hapticTick();
        Keyboard.dismiss();
        setUseMyAccount(false);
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

    // Only the answer to the newest number counts.
    const lookupSeq = useRef(0);
    const handleResolveName = async () => {
        const run = async (look: () => Promise<any>) => {
            const mine = ++lookupSeq.current;
            setConfirmingName(true);
            try {
                const res = await look();
                if (mine === lookupSeq.current) setResolvedName(res.accountName || res.account_name || res.name || '');
            } catch (e: any) {
                if (mine === lookupSeq.current) setResolvedName(lookupFailureText(e));
            } finally {
                if (mine === lookupSeq.current) setConfirmingName(false);
            }
        };
        if (paymentMethod === 'mobile') {
            if (phoneNumber.length < 10 || !momoOperator) return;
            await run(() => lencoService.resolveMobileMoney(phoneNumber, momoOperator, organizationId ?? undefined));
        } else if (paymentMethod === 'bank') {
            if (accountNumber.length < 5 || !bankId) return;
            await run(() => lencoService.resolveBankAccount(accountNumber, bankId, organizationId ?? undefined));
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
        setResolvedName('');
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
    const [contactPickerOpen, setContactPickerOpen] = useState(false);
    const [pickedContactName, setPickedContactName] = useState('');
    const whoScroll = useRef<ScrollView>(null);

    const onMomoTextChange = (val: string) => {
        setUseMyAccount(false);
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
        hapticImpact('Light');
        setStarBusy(true);
        try {
            await recipientsService.setFavorite(r, !now);
            refreshRecipients();
            celebrate({ tier: 'tick', title: now ? 'Removed from favourites' : 'Saved to favourites', detail: r.name || r.account });
        } catch (e: any) { setError(e?.message || 'Could not update your favourites.'); }
        finally { setStarBusy(false); }
    };

    const pickSaved = async (r: SavedRecipient) => {
        hapticImpact('Light');
        Keyboard.dismiss();
        setError(null);
        setUseMyAccount(false);
        whoScroll.current?.scrollTo({ y: 0, animated: true });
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
            // The Card Wallet can't pay a MoneyWise account.
            if (isCardWallet) chooseWallet((wallets.find((w) => w.is_main) || wallets.find((w) => !w.is_card_wallet) || wallets[0]).id);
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

    const itemsTotal = lineItems.reduce((s, i) => s + Number(i.estimated_amount), 0);
    const getTotal = () => (useItems ? itemsTotal : (Number(amount) || 0));
    const total = getTotal();

    // Lipila's charge is added on top for a Card Wallet payout.
    const cardFee = !useMyAccount && isCardWallet ? lencoService.calculateLipilaPayoutFee(total, paymentMethod === 'bank' ? 'bank' : 'mobile') : 0;
    // The banks Lipila can pay, each with the SWIFT code Lipila itself uses (picked, never typed), filled in from the bank chosen where the lists agree.
    const lipilaBanks = useQuery({ queryKey: ['lipila', 'banks'], queryFn: () => lipilaService.banks(), enabled: isCardWallet && paymentMethod === 'bank', staleTime: 3_600_000, retry: false });
    useEffect(() => {
        if (!(isCardWallet && paymentMethod === 'bank') || !lipilaBanks.data) return;
        const name = banks.find((b: any) => String(b.id ?? b.code) === bankId)?.name ?? '';
        const found = matchLipilaBank(name, lipilaBanks.data.banks)?.swiftCode ?? '';
        setSwiftCode(found);
        if (found) setError((e) => (e && /SWIFT/i.test(e) ? null : e));
    }, [bankId, lipilaBanks.data, isCardWallet, paymentMethod]); // eslint-disable-line react-hooks/exhaustive-deps

    const shortBy = !useMyAccount && selectedWalletId && selectedWalletBalance !== null ? Math.max(0, total + cardFee - selectedWalletBalance) : 0;
    const isWalletBalanceInsufficient = shortBy > 0;
    // An admin paying someone else sends straight away; everything else is a request, approved as before.
    const willSend = userRole === 'ADMIN' && !useMyAccount;
    const addMoney = () => router.push({ pathname: '/wallet/deposit', params: { amount: String(Math.ceil(shortBy)), walletId: selectedWalletId ?? '' } });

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

    const recipientReady = paymentMethod === 'moneywise'
        ? !!selectedRecipient
        : !confirmingName && !!resolvedName && resolvedName !== 'Name not confirmed' && (paymentMethod === 'mobile' ? phoneNumber.length >= 10 : accountNumber.length >= 5 && !!bankId);

    // Someone is chosen or entered: the favourites and recents have done their job and step aside.
    const chosen = paymentMethod === 'moneywise' ? !!selectedRecipient
        : paymentMethod === 'mobile' ? phoneNumber.length >= 10
            : accountNumber.length >= 5 && !!bankId;
    const clearEntry = () => {
        hapticTick();
        setError(null);
        setResolvedName('');
        setConfirmingName(false);
        lookupSeq.current++; // a name still on its way belongs to the old number
        if (paymentMethod === 'mobile') { setMomoText(''); setContactQuery(''); setPickedContactName(''); onPhoneChange(''); }
        else { setAccountNumber(''); setBankId(''); setSwiftCode(''); setHolderPhone(''); }
    };

    const goTo = (next: Step) => { Keyboard.dismiss(); setError(null); setStep(next); };
    const back = () => {
        if (submitting) return;
        if (step === 'amount') return safeBack();
        if (step === 'who') return goTo('amount');
        if (step === 'items') return goTo('review');
        setUseMyAccount(false);
        goTo('who');
    };
    const backRef = useRef(back);
    backRef.current = back;
    useFocusEffect(useCallback(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => { backRef.current(); return true; });
        return () => sub.remove();
    }, []));

    // What the same payment was called before comes first.
    const history = useQuery({ queryKey: ['requisitions', organizationId], queryFn: () => requisitionService.getAll(), enabled: !!organizationId && step !== 'amount', retry: false });
    const notes = suggestNotes(
        Array.isArray(history.data) ? history.data : [],
        {
            account: useMyAccount ? (paymentInfo?.mobile_money_number || paymentInfo?.bank_account_number) : paymentMethod === 'moneywise' ? selectedRecipient?.id : paymentMethod === 'mobile' ? phoneNumber : accountNumber,
            name: paymentMethod === 'moneywise' ? selectedRecipient?.name : resolvedName,
            amount: total,
        },
        description,
    );
    const noteInput = useRef<TextInput>(null);
    const [noteMissing, setNoteMissing] = useState(false);
    const askForNote = () => { setNoteMissing(true); hapticError(); noteInput.current?.focus(); };

    const handleSubmit = async () => {
        Keyboard.dismiss();
        if (total <= 0) { setError('Enter an amount greater than zero.'); return; }
        if (!description.trim()) { askForNote(); return; }
        if (useDepartments && !department) { setError('Choose a department.'); return; }
        const cardBank = !useMyAccount && isCardWallet && paymentMethod === 'bank';
        if (cardBank) {
            if (!/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(swiftCode.replace(/\s/g, '').toUpperCase())) { setError('Enter the bank\u2019s SWIFT code (8 or 11 letters and digits, for example SCBLZMLX). A bank transfer from the Card Wallet needs it.'); return; }
            if (holderPhone.replace(/\D/g, '').length < 9) { setError('Enter the account holder\u2019s phone number. A bank transfer from the Card Wallet needs it.'); return; }
        }
        if (isWalletBalanceInsufficient) {
            setError(`This wallet only has ${formatKwacha(selectedWalletBalance || 0)} available, but ${formatKwacha(total)} is needed. Choose another wallet or top it up first.`);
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
                description: description.trim(),
                department,
                estimated_total: getTotal(),
                items: useItems ? lineItems.filter((i) => i.description || i.estimated_amount).map(({ description, quantity, unit_price, estimated_amount }) => ({
                    description, quantity: Number(quantity), unit_price: Number(unit_price), estimated_amount: Number(estimated_amount),
                })) : undefined,
                payment_method: paymentMethodToUse,
                recipient_account: recipientAccountToUse,
                recipient_bank_code: recipientBankCodeToUse,
                recipient_name: recipientNameToUse,
                recipient_organization_id: !useMyAccount && paymentMethod === 'moneywise' ? (selectedRecipient?.organization_id || undefined) : undefined,
            };
            if (useItems && scannedInvoice) {
                data.invoice_path = scannedInvoice.path;
                data.invoice_lines_keep = lineItems.filter((i) => String(i.id).startsWith('inv-')).map((i) => Number(String(i.id).slice(4)));
            }
            const created = await requisitionService.create(data);
            // Remember who this was for, so next time it is one tap. Never blocks or fails the payment.
            if (!useMyAccount && currentRecipient) void recipientsService.recordUse(currentRecipient).then(refreshRecipients).catch(() => undefined);
            let sentRequisitionId: string | null = null;
            const sentRecipientName = recipientNameToUse || null;

            if (willSend) {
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
            hapticSuccess();
            finishToGrow(safeBack);
        } catch (e: any) {
            setError(e?.message ?? 'Submission failed. Please try again.');
            if (e?.activeRequisitionId) setActiveRequisitionId(e.activeRequisitionId);
        } finally {
            setSubmitting(false);
        }
    };

    const recipientName = useMyAccount
        ? (paymentInfo?.mobile_money_name || paymentInfo?.bank_account_name || 'My account')
        : paymentMethod === 'moneywise' ? (selectedRecipient?.name ?? '') : resolvedName;
    // Where the money goes: the number or account on one line, and how it gets there as a label under it.
    const bankNameOf = (id: string) => banks.find((b: any) => String(b.id ?? b.code) === id)?.name;
    const destination = useMyAccount
        ? (paymentInfo?.mobile_money_number || paymentInfo?.bank_account_number || '')
        : paymentMethod === 'moneywise'
            ? (selectedRecipient?.username ? `@${selectedRecipient.username}` : (selectedRecipient?.organization_name ?? ''))
            : paymentMethod === 'mobile' ? phoneNumber : accountNumber;
    const reviewKind: AccountKind = useMyAccount
        ? (paymentInfo?.mobile_money_number ? { method: 'MOBILE', bankCode: paymentInfo.mobile_money_provider } : { method: 'BANK', bankName: paymentInfo?.bank_name })
        : paymentMethod === 'moneywise' ? { method: 'MONEYWISE' }
            : paymentMethod === 'mobile' ? { method: 'MOBILE', bankCode: momoOperator }
                : { method: 'BANK', bankCode: bankId, bankName: bankNameOf(bankId) };
    const hasMyAccount = !!(paymentInfo?.mobile_money_number || paymentInfo?.bank_account_number);
    const methods = isCardWallet ? METHODS.filter((m) => m.value !== 'moneywise') : METHODS;

    const safeguard = outstandingRequisition ? (
        <Pressable style={styles.safeguard} onPress={() => router.push(`/requisition/${outstandingRequisition.id}`)} accessibilityRole="button">
            <AlertCircle size={18} color={colors.warn} />
            <Text style={styles.safeguardText}>Nothing new can be paid out until {outstandingRequisition.reference_number || `#${outstandingRequisition.id.slice(0, 8)}`} is reconciled.</Text>
            <ChevronRight size={18} color={colors.warn} />
        </Pressable>
    ) : null;

    const errorCard = error ? (
        <View style={styles.errorCard} accessibilityRole="alert">
            <Text style={styles.errorText}>{error}</Text>
            {activeRequisitionId && (
                <Pressable onPress={() => router.replace(`/requisition/${activeRequisitionId}`)} hitSlop={8}>
                    <Text style={styles.link}>Finish transaction</Text>
                </Pressable>
            )}
        </View>
    ) : null;

    const title = step === 'amount' ? (willSend ? 'Send' : 'New request')
        : step === 'who' ? `${willSend ? 'Send' : 'Request'} ${short(total)}`
            : step === 'items' ? 'Items' : 'Review';

    return (
        <KeyboardAvoidingView style={styles.root} behavior="padding">
            <Stack.Screen options={{ headerShown: false, gestureEnabled: step === 'amount' }} />
            <StepHeader title={title} onBack={back} close={step === 'amount'} />

            <StepTransition step={step} index={['amount', 'who', 'review', 'items'].indexOf(step)}>
            {step === 'amount' && (
                <View style={[styles.padScreen, { paddingBottom: insets.bottom + 12 }]}>
                    {safeguard}
                    <View style={styles.amountArea}>
                        <TourTarget id="send-form">
                            <AmountDisplay value={useItems ? String(itemsTotal) : amount} shake={shake} tone={shortBy > 0 ? 'over' : 'normal'} />
                        </TourTarget>
                        {useItems && (
                            <Pressable onPress={() => goTo('items')} hitSlop={10}><Text style={styles.link}>Total of your items · Edit</Text></Pressable>
                        )}
                        <WalletDropdown onAddWallet={userRole === 'REQUESTOR' ? undefined : () => router.push('/wallet/new?kind=MONEYWISE')} wallets={wallets} selectedId={selectedWalletId} balance={selectedWalletBalance} onSelect={chooseWallet} />
                        {shortBy > 0 && <Text style={styles.over}>{formatKwacha(shortBy)} more than this wallet has</Text>}
                    </View>
                    <Keypad value={amount} onChange={setAmount} onRefused={() => setShake((n) => n + 1)} disabled={useItems} />
                    {shortBy > 0 && willSend
                        ? <PrimaryButton label="Add money" onPress={addMoney} />
                        : <PrimaryButton label={total > 0 ? 'Next' : 'Enter an amount'} disabled={total <= 0} onPress={() => goTo('who')} />}
                </View>
            )}

            {step === 'who' && (
                <>
                    <ScrollView ref={whoScroll} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
                        <AnimatedSegmented
                            value={paymentMethod}
                            onChange={(v) => { hapticTick(); setUseMyAccount(false); setPaymentMethod(v as Method); }}
                            trackStyle={styles.methodTrack}
                            indicatorStyle={styles.methodIndicator}
                            itemStyle={styles.methodBtn}
                            items={methods.map((m) => ({
                                value: m.value,
                                content: <Text style={[styles.methodBtnText, paymentMethod === m.value && styles.methodBtnTextActive]}>{m.label}</Text>,
                            }))}
                        />
                        {errorCard}

                        <AnimatedTabContent tabKey={paymentMethod} index={METHODS.findIndex((m) => m.value === paymentMethod)} style={{ gap: 16 }}>
                        {paymentMethod === 'moneywise' ? (
                            <View style={{ gap: 16 }}>
                                        {selectedRecipient ? (
                                            <RecipientCard
                                                name={selectedRecipient.name}
                                                kind={{ method: 'MONEYWISE' }}
                                                line={selectedRecipient.username ? `@${selectedRecipient.username}` : (selectedRecipient.email || selectedRecipient.phone || selectedRecipient.organization_name)}
                                                logoUrl={selectedRecipient.logo_url}
                                                state="verified"
                                                onClear={handleClearRecipient}
                                            />
                                        ) : (
                                            /* Recipient Search & Autosuggest */
                                            <View style={{ gap: 12 }}>
                                                <View style={styles.field}>
                                                    <Text style={styles.label}>Search recipient</Text>
                                                    <View style={fieldStyles.box}>
                                                        <Search size={FIELD_ICON} color={colors.textFaint} />
                                                        <TextInput
                                                            style={fieldStyles.input}
                                                            value={mwQuery}
                                                            onChangeText={setMwQuery}
                                                            placeholder="Email, @username, phone, or MW-ID"
                                                            placeholderTextColor={colors.textFaint}
                                                            autoCapitalize="none"
                                                            autoCorrect={false}
                                                        />
                                                        {searchingMw ? (
                                                            <ActivityIndicator size="small" color={colors.blue} />
                                                        ) : mwQuery.length > 0 ? (
                                                            <Pressable onPress={() => setMwQuery('')} hitSlop={8}>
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
                                <Text style={styles.label}>Phone number or contact</Text>
                                <View style={[fieldStyles.box, { paddingRight: 4 }]}>
                                    <Smartphone size={FIELD_ICON} color={colors.textFaint} />
                                    <TextInput
                                        style={fieldStyles.input}
                                        value={momoText}
                                        onChangeText={onMomoTextChange}
                                        placeholder="097… or a contact’s name"
                                        placeholderTextColor={colors.textFaint}
                                        autoCapitalize="none"
                                        autoCorrect={false}
                                    />
                                    {!!momoOperator && <View style={styles.operatorBadge}><Text style={styles.operatorBadgeText}>{momoOperator}</Text></View>}
                                    <Pressable style={styles.contactsBtn} onPress={() => setContactPickerOpen(true)} accessibilityRole="button" accessibilityLabel="Choose from contacts">
                                        <BookUser size={FIELD_ICON} color={colors.blue} />
                                    </Pressable>
                                </View>
                                {!!contactQuery && <ContactSuggestions query={contactQuery} book={contactBook} onPick={pickContact} />}
                                {!!pickedContactName && !contactQuery && phoneNumber.length < 10 && <Text style={styles.quiet}>Sending to {pickedContactName}</Text>}
                            </View>
                        ) : (
                            <>
                                <View style={styles.field}>
                                    <Text style={styles.label}>Bank</Text>
                                    <InlineSearchSelect
                                        items={banks.map((b) => ({ id: String(b.id ?? b.code), label: b.name }))}
                                        selectedId={bankId || null}
                                        pill
                                        leftIcon={<Landmark size={FIELD_ICON} color={colors.textFaint} />}
                                        placeholder="Select bank"
                                        searchPlaceholder="Search banks…"
                                        onSelect={(item) => { setUseMyAccount(false); setResolvedName(''); setBankId(item.id); }}
                                        renderIcon={(label) => <BankAvatar name={label} size={22} />}
                                    />
                                </View>
                                <View style={styles.field}>
                                    <Text style={styles.label}>Account number</Text>
                                    <View style={fieldStyles.box}>
                                        <Hash size={FIELD_ICON} color={colors.textFaint} />
                                        <TextInput
                                            style={fieldStyles.input}
                                            value={accountNumber}
                                            onChangeText={(v) => { setUseMyAccount(false); setResolvedName(''); setAccountNumber(v); }}
                                            placeholder="Enter account number"
                                            placeholderTextColor={colors.textFaint}
                                            keyboardType="number-pad" inputAccessoryViewID={KB_DONE_ID}
                                        />
                                    </View>
                                </View>
                            </>
                        )}

                        {paymentMethod !== 'moneywise' && (paymentMethod === 'mobile' ? phoneNumber.length >= 10 : accountNumber.length >= 5) && (
                            <RecipientCard
                                name={resolvedName || 'Waiting for valid details…'}
                                kind={paymentMethod === 'mobile' ? { method: 'MOBILE', bankCode: momoOperator } : bankId ? { method: 'BANK', bankCode: bankId, bankName: banks.find((b: any) => String(b.id ?? b.code) === bankId)?.name } : undefined}
                                line={paymentMethod === 'mobile' ? phoneNumber : accountNumber}
                                state={confirmingName ? 'checking' : recipientReady ? 'verified' : 'problem'}
                                onClear={clearEntry}
                            />
                        )}

                        {chosen && currentRecipient && (paymentMethod === 'moneywise' || recipientReady) && (
                            <FavoriteLink on={isFavorite} busy={starBusy} onPress={() => { void toggleFavoriteOf(currentRecipient, isFavorite); }} />
                        )}

                        {!chosen && !isPersonal && (hasMyAccount ? (
                            <Pressable style={styles.myAccount} onPress={() => { hapticImpact('Light'); setUseMyAccount(true); goTo('review'); }} accessibilityRole="button" accessibilityLabel="Pay to my account">
                                <View style={styles.circle}><User size={20} color={colors.blue} /></View>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.name}>My account</Text>
                                    <Text style={styles.quiet} numberOfLines={1}>{paymentInfo?.mobile_money_number ? `${paymentInfo.mobile_money_provider} · ${paymentInfo.mobile_money_number}` : `${paymentInfo?.bank_name} · ${paymentInfo?.bank_account_number}`}</Text>
                                </View>
                                <ChevronRight size={18} color={colors.textFaint} />
                            </Pressable>
                        ) : !loadingProfile ? (
                            <Text style={styles.quiet}>To pay yourself, add your bank or mobile money details in Settings → My Profile.</Text>
                        ) : null)}

                        {!chosen && saved.data && (
                            <SavedRecipientsList
                                bankNames={Object.fromEntries(banks.map((b: any) => [String(b.id ?? b.code), String(b.name)]))}
                                favorites={saved.data.favorites}
                                recents={saved.data.recents}
                                onPick={(r) => { void pickSaved(r); }}
                                onToggleFavorite={(r) => { void toggleFavoriteOf({ method: r.method, account: r.account, bankCode: r.bankCode, name: r.name }, r.favorite); }}
                            />
                        )}
                        </AnimatedTabContent>
                    </ScrollView>
                    <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
                        <PrimaryButton label={recipientReady ? 'Next' : 'Choose who to pay'} disabled={!recipientReady} onPress={() => goTo('review')} />
                    </View>
                </>
            )}

            {step === 'review' && (
                <>
                    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
                        {safeguard}
                        <View style={styles.hero}>
                            <Text style={styles.heroAmount} adjustsFontSizeToFit numberOfLines={1}>{formatKwacha(total)}</Text>
                            <Text style={styles.heroTo}>to {recipientName}</Text>
                            {!!destination && <Text style={styles.quiet}>{destination}</Text>}
                            <View style={styles.heroTag}><AccountTag {...reviewKind} /></View>
                        </View>

                        <View style={styles.field}>
                            <Text style={styles.label}>What is it for?</Text>
                            <View style={[fieldStyles.box, noteMissing && styles.boxError]}>
                                <PenLine size={FIELD_ICON} color={noteMissing ? '#B42318' : colors.textFaint} />
                                <TextInput
                                    ref={noteInput}
                                    style={fieldStyles.input}
                                    value={description}
                                    onChangeText={(v) => { setDescription(v); setNoteMissing(false); setError(null); }}
                                    placeholder="e.g. Fuel for deliveries"
                                    placeholderTextColor={colors.textFaint}
                                    returnKeyType="done"
                                />
                            </View>
                            {noteMissing && <Text style={styles.over} accessibilityRole="alert">Say what this is for. It is how the payment gets accounted for.</Text>}
                            {notes.length > 0 && (
                                <>
                                    <View style={styles.suggestedRow}>
                                        <SparkleMark />
                                    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.chipsScroll} contentContainerStyle={styles.chips}>
                                        {notes.map((n) => (
                                            <Pressable key={n} onPress={() => { hapticTick(); setDescription(n); setNoteMissing(false); setError(null); }} style={styles.chip} accessibilityRole="button" accessibilityLabel={`Use ${n}`}>
                                                <Text style={styles.chipText}>{n}</Text>
                                            </Pressable>
                                        ))}
                                    </ScrollView>
                                    </View>
                                </>
                            )}
                        </View>

                        {useDepartments && (
                            <Pressable style={styles.row} onPress={() => setDeptPickerOpen(true)} accessibilityRole="button">
                                <Text style={styles.rowKey}>Department</Text>
                                <Text style={[styles.rowValue, !department && { color: colors.blue }]}>{department || 'Choose'}</Text>
                                <ChevronDown size={18} color={colors.textFaint} />
                            </Pressable>
                        )}

                        {!useMyAccount && (
                            <WalletDropdown onAddWallet={userRole === 'REQUESTOR' ? undefined : () => router.push('/wallet/new?kind=MONEYWISE')} align="stretch" wallets={paymentMethod === 'moneywise' ? wallets.filter((w) => !w.is_card_wallet) : wallets} selectedId={selectedWalletId} balance={selectedWalletBalance} onSelect={chooseWallet} />
                        )}
                        {cardFee > 0 && <Text style={styles.quiet}>Paid from your Card Wallet. A payout charge of {formatKwacha(cardFee)} is added.</Text>}
                        {paymentMethod === 'moneywise' && !useMyAccount && <Text style={styles.quiet}>Arrives at once. No fee.</Text>}

                        {!useMyAccount && isCardWallet && paymentMethod === 'bank' && (
                            <View style={styles.field}>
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

                        <Pressable style={styles.row} onPress={() => goTo('items')} accessibilityRole="button">
                            <List size={20} color={colors.blue} />
                            <Text style={[styles.rowKey, { color: colors.text }]}>{useItems ? `${lineItems.length} item${lineItems.length === 1 ? '' : 's'}${scannedInvoice ? ' from your invoice' : ''}` : 'Add items or invoice'}</Text>
                            <ChevronRight size={18} color={colors.textFaint} />
                        </Pressable>
                    </ScrollView>
                    <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
                        {errorCard}
                        {isWalletBalanceInsufficient ? (
                            <>
                                <Text style={[styles.over, { textAlign: 'center' }]}>{formatKwacha(shortBy)} more than this wallet has</Text>
                                <PrimaryButton label="Add money" onPress={addMoney} />
                            </>
                        ) : (
                            <PrimaryButton label={`${willSend ? 'Send' : 'Request'} ${short(total)}`} busy={submitting} disabled={total <= 0} muted={!description.trim()} onPress={() => { if (!description.trim()) { askForNote(); return; } void handleSubmit(); }} />
                        )}
                    </View>
                </>
            )}

            {step === 'items' && (
                <>
                    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
                        <View style={styles.invoiceBox}>
                            {invoiceScanLoading ? (
                                <View style={styles.invoiceRow}><ActivityIndicator color={colors.blue} /><Text style={styles.quiet}>Reading your invoice…</Text></View>
                            ) : scannedInvoice ? (
                                <View style={{ gap: 6 }}>
                                    <Text style={styles.name}>{scannedInvoice.supplier || 'Invoice'}{scannedInvoice.invoice_number ? ` · ${scannedInvoice.invoice_number}` : ''}</Text>
                                    <View style={styles.invoiceRow}><Lock size={14} color={colors.textMuted} /><Text style={styles.quiet}>{scannedInvoice.lines.length} lines, {formatKwacha(scannedInvoice.total_zmw)} · prices locked</Text></View>
                                    {(scannedInvoice.warnings || []).map((w: string, i: number) => <Text key={i} style={styles.invoiceWarn}>{w}</Text>)}
                                    <Pressable onPress={chooseInvoiceFile} hitSlop={8}><Text style={styles.link}>Use a different invoice</Text></Pressable>
                                </View>
                            ) : (
                                <>
                                    <Text style={styles.quiet}>Scan an invoice and the prices are filled in and locked.</Text>
                                    <View style={styles.invoiceRow}>
                                        <Pressable style={styles.invoiceBtn} onPress={takeInvoicePhoto}><Camera size={18} color={colors.blue} /><Text style={styles.link}>Take photo</Text></Pressable>
                                        <Pressable style={styles.invoiceBtn} onPress={chooseInvoiceFile}><Upload size={18} color={colors.blue} /><Text style={styles.link}>Choose file</Text></Pressable>
                                    </View>
                                </>
                            )}
                            {invoiceScanError ? <Text style={styles.over}>{invoiceScanError}</Text> : null}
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
                        {(useItems || !!scannedInvoice) && (
                            <Pressable onPress={() => { setUseItems(false); setScannedInvoice(null); setInvoiceScanError(null); setLineItems([blankItem()]); goTo('review'); }} style={styles.removeItems}>
                                <Text style={styles.over}>Remove all items</Text>
                            </Pressable>
                        )}
                    </ScrollView>
                    <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
                        <PrimaryButton label={itemsTotal > 0 ? `Use ${short(itemsTotal)}` : 'Add a price'} disabled={itemsTotal <= 0} onPress={() => { setUseItems(true); goTo('review'); }} />
                    </View>
                </>
            )}

            </StepTransition>

            <PickerSheet
                visible={deptPickerOpen}
                onClose={() => setDeptPickerOpen(false)}
                title="Select Department"
                items={orgDepartments.map((d) => ({ id: d.id, label: d.name }))}
                onSelect={(item) => { setDepartment(item.label); setError(null); setDeptPickerOpen(false); }}
            />

            <ContactPickerSheet
                visible={contactPickerOpen}
                onClose={() => setContactPickerOpen(false)}
                onPick={pickContact}
                book={contactBook}
            />
        </KeyboardAvoidingView>
    );
}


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
    boxError: { borderColor: '#B42318', backgroundColor: '#FEF2F2' },
    root: { flex: 1, backgroundColor: colors.surface },
    padScreen: { flex: 1, paddingHorizontal: 20, gap: 8 },
    amountArea: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
    scroll: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 32, gap: 16 },
    footer: { paddingHorizontal: 20, paddingTop: 8, gap: 8, backgroundColor: colors.surface },
    link: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.blue },
    over: { fontFamily: fonts.bodyBold, fontSize: 13, color: '#B42318' },
    quiet: { fontFamily: fonts.body, fontSize: 13, color: '#5B6472' },
    name: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    field: { gap: 8 },
    label: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    input: { flex: 0, minHeight: 56, borderRadius: 16, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.canvasAlt, paddingHorizontal: 16, fontFamily: fonts.bodyMedium, fontSize: 16, color: colors.text },
    safeguard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFFBEB', borderRadius: 16, padding: 12 },
    safeguardText: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 13, color: '#92400E' },
    errorCard: { backgroundColor: '#FEF2F2', borderRadius: 16, padding: 14, gap: 8 },
    errorText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: '#B42318' },
    methodTrack: { flexDirection: 'row', padding: 4, backgroundColor: colors.canvasAlt, borderRadius: radius.pill },
    methodBtn: { flex: 1, minHeight: 40, justifyContent: 'center', borderRadius: radius.pill, alignItems: 'center' },
    methodIndicator: { borderRadius: radius.pill, backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
    methodBtnText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.textMuted },
    methodBtnTextActive: { color: colors.navy },
    contactsBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    operatorBadge: { borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
    operatorBadgeText: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.text },
    myAccount: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
    circle: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#EAF1FF', alignItems: 'center', justifyContent: 'center' },
    hero: { alignItems: 'center', gap: 4, paddingVertical: 8 },
    heroAmount: { fontFamily: fonts.bodyBold, fontSize: 48, color: colors.navy, fontVariant: ['tabular-nums'] },
    heroTag: { flexDirection: 'row', justifyContent: 'center', marginTop: 4 },
    heroTo: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text, textAlign: 'center' },
    suggestedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4, marginBottom: 16 },
    // Bleeds to the screen edges so a cut-off chip shows there is more to scroll to.
    chipsScroll: { flex: 1, marginRight: -20, flexGrow: 1 },
    chips: { flexDirection: 'row', gap: 8, paddingRight: 20 },
    chip: { minHeight: 36, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
    chipText: { fontFamily: fonts.bodyMedium, fontSize: 13, color: colors.text },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.borderStrong },
    rowKey: { flex: 1, fontFamily: fonts.bodyMedium, fontSize: 14, color: '#5B6472' },
    rowValue: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
    invoiceBox: { backgroundColor: '#F5F9FF', borderRadius: 16, padding: 14, gap: 10 },
    invoiceRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    invoiceBtn: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.surface, borderRadius: 999 },
    invoiceWarn: { fontFamily: fonts.bodyBold, fontSize: 12, color: '#92400E', backgroundColor: '#FFFBEB', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
    removeItems: { alignItems: 'center', minHeight: 44, justifyContent: 'center' },
    rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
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
    pickerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', justifyContent: 'flex-end' },
    pickerSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 16, paddingHorizontal: 4, maxHeight: '70%' },
    pickerTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text, paddingHorizontal: 20, marginBottom: 10 },
    pickerSearchWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 20, backgroundColor: colors.canvasAlt, borderRadius: radius.pill, paddingHorizontal: 14, height: 40, marginBottom: 8 },
    pickerSearchInput: { flex: 1, fontFamily: fonts.body, fontSize: 13, color: colors.text },
    pickerList: { paddingBottom: 32 },
    pickerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 14 },
    pickerRowText: { fontFamily: fonts.bodyMedium, fontSize: 14, color: colors.text },
    pickerRowSub: { fontFamily: fonts.body, fontSize: 12, color: colors.textFaint, marginTop: 2 },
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
        fontSize: 12,
        textTransform: 'uppercase',
        letterSpacing: 0.5,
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
        fontSize: 12,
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
});
