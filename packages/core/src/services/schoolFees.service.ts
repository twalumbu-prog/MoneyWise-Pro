import { apiJson } from '../api/apiFetch';

export interface FeeLine {
    id: string; invoice_id: string | null; invoice_number: string | null; name: string; balance: number; term: number | string | null; year: number | string | null;
    /** Master-Fees' own category word for it (tuition, transport...), when it has one. */
    category: string | null;
    /** When the school wants it paid by (YYYY-MM-DD) and whether that has passed. */
    due_date: string | null; overdue: boolean;
}
export interface FeeChild {
    student_id: string; name: string; admission_number: string | null; grade: string | null; class: string | null;
    school: { id: string; name: string; logo: string | null };
    /** False when the school can't take payments through MoneyWise yet. */
    can_pay: boolean;
    /** What is owed. */
    balance: number;
    /** Money paid ahead that the school holds for the child. */
    credit: number;
    items: FeeLine[];
}
/** What the parent chose to pay for. Prices, balances and discounts are checked again by the school's system. */
export interface FeeCart {
    lines?: { id: string; amount: number }[];
    extras?: { fee_item_id: string; quantity: number }[];
    discountIds?: string[];
    term?: number; year?: number;
}
/** One child's part of a payment that covers several children at the same school. */
export interface FeeChildCart { studentId: string; cart: FeeCart }
export interface FeeService { id: string; name: string; description: string | null; amount: number; cycle: string; max_quantity: number }
export interface FeeCategory { key: string; name: string; slug: string; items: FeeService[] }
export interface FeeDiscount {
    id: string; name: string; description: string | null; type: 'percentage' | 'fixed'; amount: number;
    kind: 'sibling' | 'staff' | 'early'; eligible: boolean; reason: string | null;
}
export interface FeeTerm { term: number; year: number; label: string; current: boolean }
export interface FeeCatalog { child: FeeChild; categories: FeeCategory[]; discounts: FeeDiscount[]; terms: FeeTerm[] }
export interface FeeQuote {
    /** What the school receives (after discounts). */
    amount: number; subtotal: number; discount_total: number;
    lines: { id: string; name: string; amount: number; student_id?: string; student_name?: string }[];
    extras: { fee_item_id: string; name: string; amount: number; quantity: number; student_id?: string; student_name?: string }[];
    discounts: { id: string; name: string; amount: number; student_id?: string; student_name?: string }[];
    /** What each child's part comes to (after their discounts). */
    students?: { student_id: string; name: string; amount: number }[];
    term: number; year: number; platformFee: number; flatFee: number; payoutSurcharge: number; processingFee: number; serviceFee: number; gatewayAmount: number; total: number; max_total: number }
export interface FeeStarted { reference: string; school_id: string; amount: number; subtotal: number; discount_total: number; total: number; serviceFee: number; operator: 'airtel' | 'mtn' | 'zamtel' }
export interface FeeStatus { status: 'pending' | 'successful' | 'failed'; message?: string }

/** Paying a child's school fees (Master-Fees). Everything is matched to the phone number entered for school fees (no code check). */
export const schoolFeesService = {
    /** `phone` is the saved number (+260…) or null when none has been entered yet. */
    status(): Promise<{ available: boolean; phone: string | null }> { return apiJson('/school-fees/status'); },
    setPhone(phone: string): Promise<{ phone: string }> { return apiJson('/school-fees/phone', { method: 'PUT', body: JSON.stringify({ phone }) }); },
    children(): Promise<{ children: FeeChild[]; maxTotal: number }> { return apiJson('/school-fees/children'); },
    /** Owed lines with due dates, the services the school sells for this child's grade, and the discounts that can be claimed. */
    catalog(studentId: string): Promise<FeeCatalog> { return apiJson(`/school-fees/catalog/${encodeURIComponent(studentId)}`); },
    quote(studentId: string, cart: FeeCart): Promise<FeeQuote> { return apiJson('/school-fees/quote', { method: 'POST', body: JSON.stringify({ studentId, ...cart }) }); },
    /** The key stays the same for retries of one payment, so a timeout can never start two prompts. */
    pay(p: { studentId: string; cart: FeeCart; payerPhone: string; idempotencyKey: string }): Promise<FeeStarted> { return apiJson('/school-fees/pay', { method: 'POST', body: JSON.stringify({ studentId: p.studentId, ...p.cart, payerPhone: p.payerPhone, idempotencyKey: p.idempotencyKey }) }); },
    /** One payment for several children at the same school. */
    quoteMany(students: FeeChildCart[]): Promise<FeeQuote> { return apiJson('/school-fees/quote', { method: 'POST', body: JSON.stringify({ students: students.map((x) => ({ studentId: x.studentId, ...x.cart })) }) }); },
    payMany(p: { students: FeeChildCart[]; payerPhone: string; idempotencyKey: string }): Promise<FeeStarted> { return apiJson('/school-fees/pay', { method: 'POST', body: JSON.stringify({ students: p.students.map((x) => ({ studentId: x.studentId, ...x.cart })), payerPhone: p.payerPhone, idempotencyKey: p.idempotencyKey }) }); },
    paymentStatus(reference: string): Promise<FeeStatus> { return apiJson(`/school-fees/status/${encodeURIComponent(reference)}`); },
};
