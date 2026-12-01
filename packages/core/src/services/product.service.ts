import { apiFetch, apiJson } from '../api/apiFetch';

export type ProductType = 'PRODUCT' | 'SERVICE_FIXED' | 'SERVICE_VARIABLE' | 'DONATION' | 'SERVICE_BOOKING' | 'SERVICE_BOOKING_DAILY' | 'DIGITAL' | 'SERVICE_APPOINTMENT';

/** A file sold as a digital product, stored in the private `product-assets`
 *  bucket and delivered to the buyer by email once they pay. */
export interface DigitalAsset {
    name: string;
    path: string;
    size?: number;
    content_type?: string;
}

/** Single source of truth for the product-type choices shown wherever a
 *  listing is created or edited (Settings' product manager, onboarding). */
export const PRODUCT_TYPE_OPTIONS: { value: ProductType; label: string; hint: string }[] = [
    { value: 'PRODUCT', label: 'Product (tangible)', hint: 'A physical item sold at a fixed price, by quantity.' },
    { value: 'SERVICE_FIXED', label: 'Service — fixed price', hint: 'A service offered at one established price.' },
    { value: 'SERVICE_VARIABLE', label: 'Service — variable price', hint: 'Price is set by you when sharing a one-time link.' },
    { value: 'SERVICE_BOOKING', label: 'Service (Booking – Apartments)', hint: 'Guests pick check-in / check-out on a calendar. Total = nights × nightly rate. Booked dates are blocked so you never double-book.' },
    { value: 'SERVICE_BOOKING_DAILY', label: 'Service (Booking – Daily Rental)', hint: 'Customers pick a pickup and drop-off date on a calendar. Total = days × daily rate. Booked dates are blocked so you never double-book.' },
    { value: 'SERVICE_APPOINTMENT', label: 'Service (Appointment – Time Slots)', hint: 'For salons, clinics and studios: customers pick a day on a calendar, then an available time slot, then pay. You set opening hours, service length and how many clients per slot.' },
    { value: 'DONATION', label: 'Donation', hint: 'The payer decides the amount to give.' },
    { value: 'DIGITAL', label: 'Digital product', hint: 'Upload a file (e-book, template, audio, software). The buyer is emailed the file automatically the moment they pay.' },
];

/** One product line item behind an inflow — the same order metadata InflowDetailDrawer shows on web. */
export interface ProductSale {
    id: string;
    product_id: string;
    customer_name: string;
    customer_phone: string;
    quantity: number;
    amount_paid: number;
    status: string;
    created_at: string;
    customer_responses?: { id: string; label: string; value: string }[] | null;
    reference?: string;
    delivery_status?: 'PENDING' | 'DELIVERED' | null;
    delivered_at?: string | null;
    order_details?: {
        mode?: 'deliver' | 'pickup';
        country?: string;
        state?: string;
        street?: string;
        apartment?: string;
        rider_service?: string;
        rider_service_name?: string;
        delivery_charge?: number;
    } | null;
    products?: {
        id: string;
        name: string;
        description?: string;
        image_url?: string | null;
        product_type?: string;
        price?: number;
        requires_delivery?: boolean;
    } | null;
}

export interface InflowDetailEntry {
    id: string;
    description: string;
    debit: number;
    date: string;
    created_at?: string;
    reference_number?: string | null;
    external_reference?: string | null;
    account_type?: string | null;
    status?: string | null;
    sender_name?: string | null;
    sender_phone?: string | null;
    qb_sync_status?: string | null;
    accounts?: { id: string; code?: string; name: string; category?: string } | null;
    organization_wallets?: { id: string; name: string } | null;
    users?: { name: string } | null;
}

export interface InflowJournal {
    id: string;
    entry_date: string;
    description?: string | null;
    reference_number?: string | null;
    source_type: string;
    journal_lines: {
        id: string;
        debit: number;
        credit: number;
        accounts?: { id: string; code?: string; name: string; category?: string } | null;
    }[];
}

export interface InflowDetail {
    organization: { name: string; logo_url?: string | null } | null;
    entries: InflowDetailEntry[];
    sales: ProductSale[];
    journals: InflowJournal[];
    /** Set when this deposit is money moved in from an external account (cash / mobile money / bank) rather than income. */
    transfer?: { source_account_type: string; source_label: string; net_amount: number; fee_amount: number | null } | null;
}

/** Per-product rules for SERVICE_APPOINTMENT (stored on products.appointment_config). */
export interface AppointmentConfig {
    duration_minutes: number;
    slot_interval_minutes: number;
    capacity: number;
    min_notice_hours: number;
    max_advance_days: number;
    timezone: string;
    /** 0=Sun … 6=Sat; a missing day is closed. */
    hours: Record<string, { start: string; end: string }>;
    closed_dates: string[];
}

export const DEFAULT_APPOINTMENT_CONFIG: AppointmentConfig = {
    duration_minutes: 60,
    slot_interval_minutes: 60,
    capacity: 1,
    min_notice_hours: 2,
    max_advance_days: 60,
    timezone: 'Africa/Lusaka',
    hours: Object.fromEntries([1, 2, 3, 4, 5, 6].map(d => [String(d), { start: '09:00', end: '17:00' }])),
    closed_dates: [],
};

export interface AppointmentInfo {
    /** Who can do this service (a salon's hairdressers). Empty when the service isn't staffed. */
    staff?: { id: string; name: string }[];
    /** The full price, and the deposit amounts a client may pay now instead of all of it (each less than the price). */
    price?: number;
    deposit_options?: number[];
    duration_minutes: number;
    open_weekdays: number[];
    closed_dates: string[];
    min_date: string;
    max_date: string;
    timezone: string;
}

export interface AppointmentSlot { start: string; end: string }

export const isAppointmentProductType = (t?: string | null): boolean => t === 'SERVICE_APPOINTMENT';

/** "14:30" → "2:30 PM" */
export const formatSlotTime = (hhmm: string): string => {
    const [h, m] = hhmm.split(':').map(Number);
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

export interface BookingRange {
    check_in: string;  // YYYY-MM-DD
    check_out: string; // YYYY-MM-DD (exclusive — turnover day stays bookable)
}

/** Both booking flavors (apartments / daily rental) share identical date-range,
 *  availability, and pricing mechanics — only the customer-facing wording differs. */
export const isBookingProductType = (t?: string | null): boolean =>
    t === 'SERVICE_BOOKING' || t === 'SERVICE_BOOKING_DAILY';

export interface BookingTerminology {
    unit: 'night' | 'day';
    /** e.g. "Check-in" / "Pickup" */
    startLabel: string;
    /** e.g. "Check-out" / "Drop-off" */
    endLabel: string;
}

/** Single source of truth for the wording swap between the two booking flavors. */
export const getBookingTerminology = (t?: string | null): BookingTerminology =>
    t === 'SERVICE_BOOKING_DAILY'
        ? { unit: 'day', startLabel: 'Pickup', endLabel: 'Drop-off' }
        : { unit: 'night', startLabel: 'Check-in', endLabel: 'Check-out' };

/** "3 nights" / "1 day" — the pluralized unit count used across cart lines,
 *  order summaries, and the calendar footer. */
export const formatBookingDuration = (count: number, t?: string | null): string => {
    const { unit } = getBookingTerminology(t);
    return `${count} ${unit}${count === 1 ? '' : 's'}`;
};

export interface Product {
    id: string;
    organization_id: string;
    name: string;
    description?: string;
    price: number;
    /** The currency the price is in: ZMW (kwacha, the default) or USD (US dollars). */
    currency?: 'ZMW' | 'USD';
    is_active: boolean;
    image_url?: string | null;
    product_type?: ProductType;
    appointment_config?: AppointmentConfig | null;
    wallet_id?: string | null;
    income_account_id?: string | null;
    category?: string | null;
    digital_assets?: DigitalAsset[] | null;
    /** Whether this product requires physical delivery / pick-up at checkout. */
    requires_delivery?: boolean;
    /** Whether the seller has chosen to list this product in the in-app Marketplace. */
    marketplace_listed?: boolean;
    /** When true, the checkout shows the rider-service selector;
     *  when false, the merchant handles delivery at a flat charge. */
    allow_external_delivery?: boolean;
    /** Flat delivery fee (ZMW) when the merchant manages their own delivery. */
    own_delivery_charge?: number;
    /** Additional product images for the store detail carousel (ordered array of URLs). */
    additional_images?: string[];
    /** Bullet-point list of features / inclusions shown on the store detail page. */
    whats_included?: string[];
    /** Info fields the buyer fills in on the store's information page before paying. */
    checkout_fields?: CheckoutField[];
    created_at?: string;
    updated_at?: string;
}

/** A merchant-defined info field collected from the buyer before payment. */
export interface CheckoutField {
    id: string;
    label: string;
    type: 'text' | 'select';
    required: boolean;
    options?: string[];
}

/** Delivery details captured at checkout and stored with each sale. */
export interface OrderDeliveryDetails {
    mode: 'deliver' | 'pickup';
    country?: string;
    state?: string;
    street?: string;
    apartment?: string;
    rider_service?: string;
    rider_service_name?: string;
    delivery_charge?: number;
}

/** Snapshot of a single line item stored inside payment_links.items */
export interface InvoiceLinkSnapshotItem {
    product_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    check_in?: string;
    check_out?: string;
}

export interface PaymentLink {
    id: string;
    organization_id: string;
    /** null for multi-item invoice links */
    product_id?: string | null;
    token: string;
    customer_name: string;
    customer_phone: string;
    customer_email?: string | null;
    amount: number;
    wallet_id?: string | null;
    status: 'ACTIVE' | 'PAID' | 'CANCELLED';
    reference?: string | null;
    created_at?: string;
    paid_at?: string | null;
    path?: string;
    email_sent?: boolean;
    is_archived?: boolean;
    /** Present on invoice-type links (product_id is null); null on single-product links */
    items?: InvoiceLinkSnapshotItem[] | null;
}

export interface UpdateInvoiceLinkPayload {
    customer_name: string;
    customer_phone: string;
    customer_email?: string | null;
}

export interface InvoiceLinkItem {
    product_id: string;
    quantity: number;
    /** Client-set amount for DONATION products only (server prices everything else). */
    price?: number;
    check_in?: string;
    check_out?: string;
}

export interface InvoiceLinkPayload {
    items: InvoiceLinkItem[];
    customer_name: string;
    customer_phone: string;
    customer_email?: string;
    wallet_id?: string | null;
    send_email: boolean;
}

export const productService = {
    getProducts(): Promise<Product[]> {
        return apiJson<Product[]>('/organizations/products');
    },

    createProduct(product: Partial<Product>): Promise<Product> {
        return apiJson<Product>('/organizations/products', {
            method: 'POST',
            body: JSON.stringify(product),
        });
    },

    updateProduct(id: string, product: Partial<Product>): Promise<Product> {
        return apiJson<Product>(`/organizations/products/${id}`, {
            method: 'PUT',
            body: JSON.stringify(product),
        });
    },

    async deleteProduct(id: string): Promise<void> {
        await apiFetch(`/organizations/products/${id}`, { method: 'DELETE' });
    },

    getProductSales(id: string): Promise<any[]> {
        return apiJson<any[]>(`/organizations/products/${id}/sales`);
    },

    /** Product line items for a given inflow's receipt/reference — 404 means it wasn't a product sale. */
    getSalesByReference(reference: string): Promise<ProductSale[]> {
        return apiJson<ProductSale[]>(`/organizations/products/sales-by-reference/${encodeURIComponent(reference)}`);
    },

    /** Full detail behind one inflow: ledger entry, sold items + buyer answers, delivery state, journal. */
    getInflowDetail(entryId: string, reference?: string): Promise<InflowDetail> {
        const q = new URLSearchParams();
        if (entryId) q.set('entryId', entryId);
        if (reference) q.set('reference', reference);
        return apiJson<InflowDetail>(`/organizations/products/inflow-detail?${q.toString()}`);
    },

    setSaleDelivery(saleId: string, delivered: boolean): Promise<{ id: string; delivery_status: string; delivered_at: string | null }> {
        return apiJson(`/organizations/products/sales/${saleId}/delivery`, {
            method: 'PATCH',
            body: JSON.stringify({ delivered }),
        });
    },

    /**
     * Public (no auth): confirmed booked date ranges for a bookable product,
     * used by the portal calendar to grey out unavailable nights. Reached by
     * signed-out customers, so apiFetch simply sends no Authorization header.
     */
    async getAvailability(productId: string): Promise<BookingRange[]> {
        const data = await apiJson<{ bookings?: BookingRange[] }>(
            `/lenco/public-product-availability/${productId}`,
        );
        return data?.bookings || [];
    },

    /** Public (no auth): open weekdays / date window for an appointment service. */
    getAppointmentInfo(productId: string): Promise<AppointmentInfo> {
        return apiJson<AppointmentInfo>(`/lenco/public-product-appointment-info/${productId}`);
    },

    /** Public (no auth): bookable time slots on one day (YYYY-MM-DD). */
    async getAppointmentSlots(productId: string, date: string, staff?: string): Promise<AppointmentSlot[]> {
        const data = await apiJson<{ slots?: AppointmentSlot[] }>(
            `/lenco/public-product-slots/${productId}?date=${encodeURIComponent(date)}${staff && staff !== 'any' ? `&staff=${encodeURIComponent(staff)}` : ''}`,
        );
        return data?.slots || [];
    },
};

export const paymentLinkService = {
    createPaymentLink(payload: {
        product_id: string;
        customer_name: string;
        customer_phone: string;
        amount: number;
        /** The link's own currency; leave out to use the product's. In USD, `amount` is dollars. */
        currency?: 'ZMW' | 'USD';
    }): Promise<PaymentLink> {
        return apiJson<PaymentLink>('/organizations/payment-links', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
    },

    /** Multi-item invoice link built from a New Sale cart; optionally emailed. */
    createInvoiceLink(payload: InvoiceLinkPayload): Promise<PaymentLink> {
        return apiJson<PaymentLink>('/organizations/payment-links/invoice', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
    },

    listPaymentLinks(productId?: string): Promise<PaymentLink[]> {
        const qs = productId ? `?${new URLSearchParams({ product_id: productId })}` : '';
        return apiJson<PaymentLink[]>(`/organizations/payment-links${qs}`);
    },

    /**
     * Invoice-type payment links only — those with a multi-item items[] snapshot.
     * Passes ?invoice=true so the API filters server-side; avoids pulling every
     * single-product link just to discard them on the client.
     */
    listInvoiceLinks(): Promise<PaymentLink[]> {
        return apiJson<PaymentLink[]>('/organizations/payment-links?invoice=true');
    },

    deactivatePaymentLink(id: string): Promise<PaymentLink> {
        return apiJson<PaymentLink>(`/organizations/payment-links/${id}/deactivate`, {
            method: 'POST',
            body: JSON.stringify({}),
        });
    },

    archiveInvoiceLink(id: string, archived = true): Promise<PaymentLink> {
        return apiJson<PaymentLink>(`/organizations/payment-links/${id}/archive`, {
            method: 'PATCH',
            body: JSON.stringify({ archived }),
        });
    },

    updateInvoiceLink(id: string, payload: UpdateInvoiceLinkPayload): Promise<PaymentLink> {
        return apiJson<PaymentLink>(`/organizations/payment-links/${id}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
        });
    },
};
