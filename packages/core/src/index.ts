/**
 * `core` — everything the web app and the native app agree on.
 *
 * Nothing in here may touch the DOM, Vite's import.meta, or a native module.
 * Host-specific behaviour arrives through `configureCore` (see platform.ts).
 *
 * Migration is incremental by design: each module moves here and the old
 * apps/web file becomes a one-line re-export, so the web build stays green at
 * every commit and there is never a window where main is broken. See
 * docs/mobile-app/PLAN.md §3.
 */

export {
    configureCore,
    getCore,
    requireCapability,
} from './platform';

export type {
    CoreConfig,
    CoreEnv,
    KeyValueStore,
    Telemetry,
    TrackProps,
    EventStatus,
    FileAdapter,
    FilePickOptions,
    PickedFile,
    StreamAdapter,
} from './platform';

export {
    SUPPORT_PHONE,
    SUPPORT_PHONE_DISPLAY,
    SUPPORT_WHATSAPP_URL,
    SUPPORT_TEL_URL,
    NETWORK_RETRY_MINUTES,
    isNetworkTransferFailure,
    retryAfterLabel,
} from './support';

export { apiFetch, apiJson, setActiveOrganizationId, getActiveOrganizationId } from './api/apiFetch';
export { ApiError, isApiError } from './api/ApiError';

export { userService } from './services/user.service';
export type {
    UserProfile,
    UserStatus,
    CreateUserInput,
    CreateUserResult,
    MutationAck,
    PaymentInfo,
    Employer,
    BankAccount,
    MobileMoneyAccount,
    UserPreferences,
    PreferencesResponse,
    NotifyChannel,
    PushTopic,
    SalaryDestination,
    MyProfile,
    MoneyWiseRecipient,
} from './services/user.service';

export { accountService } from './services/account.service';
export type { Account } from './services/account.service';

export { budgetService } from './services/budget.service';
export type { Budget, SetBudgetPayload } from './services/budget.service';
export { BUDGET_BASES, periodContaining, shiftPeriod, accountBasis, effectiveBudget, budgetsForRange, isoToday, amountInMonth, budgetForMonth, dueOffset } from './budgets/periods';
export type { BudgetBasis, BudgetPeriod, EffectiveBudget } from './budgets/periods';

export { departmentService } from './services/department.service';
export type { Department, DepartmentConfig } from './services/department.service';

export { highlightsService } from './services/highlights.service';
export type {
    HighlightCard,
    HighlightHeadline,
    HighlightsPayload,
    Achievement,
} from './services/highlights.service';

export { loadAchievementsState, saveAchievementsState, badgesUnlockedByVisit, INITIAL_ACHIEVEMENTS, TIER_STYLE, GUIDED_TOURS } from './achievements';
export type { OnboardingAchievement, MissionStep, BadgeTier, GuidedTour } from './achievements';

export { reportService } from './services/report.service';
export type {
    ExpenditureAggregation,
    ExpenditureItem,
    ExpenditureMode,
} from './services/report.service';

export { scheduleService } from './services/schedule.service';
export type {
    ScheduledItem,
    ScheduledItemRun,
    ScheduleCategory,
    ScheduleCadence,
    CategoryCounts,
    CreateScheduledItemPayload,
} from './services/schedule.service';

export { automationService } from './services/automation.service';
export type {
    Automation,
    AutomationAction,
    AutomationRun,
    AutomationRunStatus,
    AutomationStatus,
    RunNowResult,
} from './services/automation.service';

export { voucherService } from './services/voucher.service';
export type { Voucher, VoucherLine } from './services/voucher.service';

export { aiService } from './services/ai.service';
export type { AccountingRule, AIMetric } from './services/ai.service';

export { cashbookService } from './services/cashbook.service';
export { lipilaService, matchLipilaBank } from './services/lipila.service';
export { tapService, parseTapCode } from './services/tap.service';
export type { TapMode, TapRequest, TapRequestView, TapRequestStatus } from './services/tap.service';
export type { LipilaBankOption, LipilaCardStart, LipilaCardOutcome, LipilaWalletSummary, LipilaCardPayment, LipilaSettingsView } from './services/lipila.service';
export type { ManualEntryResult, TransferOptions } from './services/cashbook.service';
export type { CashbookEntry, CashbookSummary } from './services/cashbook.service';
export type { HeldPerson } from './services/cashbook.service';

export { PL_SECTIONS, onboardingService, personalOnboardingService, PersonalStepError } from './services/onboarding.service';
export type { PersonalOnboardingState, PersonalMoney, PersonalAccount, PersonalHolding, HoldingKind, MoneyProviderType, GmailFindings } from './services/onboarding.service';
export {
    PERSONAL_STEPS, PERSONAL_STEP_KEYS, PERSONAL_CHAPTERS, personalStepDef, builtPersonalSteps, hidePersonalSteps, firstOpenPersonalStep,
    personalRequiredDone, personalChecklist, personalProgress, PERSONAL_INTENTS, zambianNetwork, zambianMobileDigits,
    BILL_SUGGESTIONS, BILL_CADENCE_LABEL, billMonthly, nextBillDue, SAVINGS_IDEAS, savingsSuggestions,
} from './onboarding/personalSteps';
export type { BillCadence, BillCategory, BillSuggestion, SavingsMode, SavingsSuggestion } from './onboarding/personalSteps';
export type { PersonalStepKey, PersonalChapter, PersonalStepState, PersonalStepRecord, PersonalStepsMap, PersonalStepDef } from './onboarding/personalSteps';
export {
    BUSINESS_STEPS, BUSINESS_CHAPTERS, BUSINESS_GOALS, BUSINESS_PAIN_POINTS, BUSINESS_TEAM_SIZES, BUSINESS_RECORD_FORMATS,
    BUSINESS_RECORD_KINDS, BUSINESS_ACCOUNTING_APPS, BUSINESS_PAYMENT_METHODS, BUSINESS_REFERRAL_SOURCES, BUSINESS_CUSTOMER_CHANNELS, BUSINESS_PAYMENT_CONFIRMATIONS, channelSourceBoost, sourceReason, LEGACY_STEP_KEYS,
    answersFromSteps, businessFocus, businessFlow, hasRecordsToImport, hasTeam, isPlaceholderBusinessName,
    wantsStore, sourcesFromSteps, sourcesChosen, walletRequired, isStepRequired, tasksForSteps,
} from './onboarding/businessSteps';
export { ONBOARDING_TASKS, TASK_STEP_FOR_KIND, onboardingTasks, taskReason } from './onboarding/businessTasks';
export type { OnboardingTaskKind, OnboardingTaskKey, OnboardingTaskDef, TaskFacts, TaskResult, TaskStepKey } from './onboarding/businessTasks';
export {
    RECURRING_TEMPLATES, INDUSTRY_PACKS, CHECKLIST_ITEMS, packsFor, recurringSuggestions, packSourceBoost, orderedChecklist, weeklySubjectFor,
} from './onboarding/businessPacks';
export type { RecurringTemplate, RecurringCategory, RecurringCadence, IndustryPack, ChecklistKey, ChecklistItemDef, ChecklistFacts } from './onboarding/businessPacks';
export type {
    BusinessStepKey, BusinessChapter, BusinessStepState, BusinessStepRecord, BusinessStepsMap, BusinessStepDef, ChoiceOption as BusinessChoiceOption,
    BusinessAnswers, BusinessFocus,
} from './onboarding/businessSteps';
export type { OnboardingProgress, BusinessProfile, OnboardingState, PlSection, CoaAccount, WalletStatus, PageProfile, BusinessFindings, ClassifyPreviewResult, RecordKind, RecordImportResult, GettingStarted } from './services/onboarding.service';

export { organizationService } from './services/organization.service';
export type { Organization } from './services/organization.service';

export { integrationService, masterFeesService, sageService } from './services/integration.service';
export type {
    IntegrationStatus,
    MasterFeesStatus,
    MasterFeesCategory,
    MasterFeesReconciliation,
    SageStatus,
    SageAccount,
    SageMapping,
    SageSyncResult,
} from './services/integration.service';

export { lencoService } from './services/lenco.service';
export { billsService } from './services/bills.service';
export type { BillProduct, BillPayment, BillsStatus } from './services/bills.service';
export { schoolFeesService } from './services/schoolFees.service';
export type { FeeChild, FeeLine, FeeQuote, FeeStarted, FeeStatus, FeeCart, FeeChildCart, FeeCatalog, FeeCategory, FeeService, FeeDiscount, FeeTerm } from './services/schoolFees.service';
export { investmentService } from './services/investment.service';
export type { Portfolio, PortfolioHolding, FundPosition, FundPurchase, InvestmentWithdrawal, WithdrawalPayout } from './services/investment.service';
export { savingsService } from './services/savings.service';
export { coupleService } from './services/couple.service';
export { recipientsService } from './services/recipients.service';
export type { SavedRecipient, RecipientInput, RecipientMethod } from './services/recipients.service';
export { engagementService } from './services/engagement.service';
export type { CategoryChange, ClassifyImpact, WaitingFriend, StepWin, PathMetric, PathStep, ChallengePath, LeagueInfo, PersonalRecords, LinkedAccounts, PersonProfile, PublicAward, DisciplinePart, DisciplineScore, DisciplineView, FriendRequest, Friend, FriendList, Leaderboard, LeaderboardEntry, PersonResult, LeaderboardScope, LeaderboardVisibility } from './services/engagement.service';
export type { ActivityKind, PointsNow, StreakView, ActivityResult, ProgressView, BadgeProgress, ProgressTier, NewBadge, ChallengeView } from './services/engagement.service';
export type { PartnerKind, PartnerSummary, PartnerDetail, CoupleShareLevel, CoupleAccountLevel, CoupleMyItem, CouplePartnerAccount, CouplePartnerSavings, CheckinAnswer, PartnerApproval, ApprovalKind, ApprovalStatus } from './services/couple.service';
export { rewardsService } from './services/rewards.service';
export { payLinkService } from './services/payLink.service';
export type { PayTarget, PayResult } from './services/payLink.service';
export type { RewardCard, RewardsOverview, RewardDetail, RewardPointEntry, RewardAchievement, RewardInvite, RewardVoucher, RewardProgramSettings, RewardOption, RewardItem, RewardItemInput, RewardType, PurchaseClaim, PurchasePreview, VoucherCheck } from './services/rewards.service';
export { captureService } from './services/capture.service';
export { transactionReceiptService } from './services/transactionReceipt.service';
export type { TransactionReceipt, ReceiptData } from './services/transactionReceipt.service';
export type { CaptureRow, CaptureDetail, CaptureConversation, CaptureSettings, CaptureStatus, CustomerCapture } from './services/capture.service';
export { momoCaptureService, MOMO_CAPTURE_KINDS } from './services/momoCapture.service';
export type { MomoMisfiledAccount, MomoMisfiledEntry, MomoMisfiledFix, MomoMisfiledPreview, MomoBalance, MomoBalanceCheck, MomoCaptureActivity, MomoDiagnosis, MomoIgnoredMessage, MomoCapture, MomoAccountingOptions, MomoCaptureDevice, MomoCaptureFields, MomoPostingInput, MomoPostingLine, MomoPostingPreview, MomoEverythingItem, MomoCaptureSettings, MomoCaptureSource, MomoCaptureKind, MomoCaptureStatus, MomoAutoPlan, MomoAutoProposal, MomoSuggestion, MomoSuggestedAnswer } from './services/momoCapture.service';
export type {
    SavingsKind, SavingsFrequency, SavingsItem, SavingsOverview, SavingsDetail, SavingsMember, SavingsContribution, SavingsMemberSummary,
    SavingsInvitePreview, SavingsPerson,
} from './services/savings.service';
export type {
    InvestmentTarget, InvestorAccountStatus, MyInvestorAccount, InvestorApplicationSummary,
    InvestorApplicationDetail, PayoutSettings, KycProfile,
} from './services/investment.service';
export {
    ID_TYPES, GENDERS, OCCUPATIONS, INCOME_SOURCES, RELATIONSHIPS, ZAMBIA_BANK_NAMES, NATIONALITIES, EMPTY_APPLICANT,
    DOC_LIMITS, APPLICATION_STEPS, INVESTOR_STATUS_LABEL,
    idNeedsBack, flagFromIso2, nationalityFlag,
    toIsoDate, splitIsoDate, ageFromIso, validateApplicantStep, validateDocumentStep,
} from './reference/investorOnboarding';
export type {
    IdType, InvestorApplicant, InvestorDocuments, InvestorDocKey, IdExtraction, FieldErrors, ApplicationStepId,
} from './reference/investorOnboarding';

export { payrollService, payslipFileName } from './services/payroll.service';
export type {
    StaffAllowance,
    StaffDeduction,
    AllowanceConfig,
    DeductionConfig,
    PayrollConfig,
    StaffMember,
    PayrollRun,
    PayrollRunItem,
    PayrollRunDetail,
    PayrollDocument,
    StaffPayrollHistoryItem,
    CreatePayrollRunItem,
    CreatePayrollRunPayload,
} from './services/payroll.service';

export { crmService } from './services/crm.service';

export { invoiceService } from './services/invoice.service';
export type {
    CustomerInvoice,
    InvoiceLine,
    InvoiceStatus,
    InvoicePaymentRow,
    CreateCreditSaleInput,
    EntryAllocation,
    InvoicePayLink,
    ReminderSettings,
} from './services/invoice.service';
export type {
    Customer,
    CrmProduct,
    CrmProductSummary,
    CustomerTransaction,
    CreateCustomerInput,
    UpdateCustomerInput,
    LoyaltySegment,
    LoyaltyOverview,
    LoyaltySummary,
    CustomerLoyalty,
    FavouriteProduct,
    CampaignAudience,
    CampaignPreview,
    SendCampaignInput,
    DraftCampaignInput,
    EmailDesign,
    SendCampaignResult,
} from './services/crm.service';

export {
    PRODUCT_TYPE_OPTIONS,
    isBookingProductType,
    getBookingTerminology,
    formatBookingDuration,
    isAppointmentProductType,
    formatSlotTime,
    DEFAULT_APPOINTMENT_CONFIG,
    productService,
    paymentLinkService,
} from './services/product.service';
export type {
    ProductType,
    DigitalAsset,
    BookingRange,
    BookingTerminology,
    AppointmentConfig,
    AppointmentInfo,
    AppointmentSlot,
    Product,
    ProductSale,
    InflowDetail,
    InflowDetailEntry,
    InflowJournal,
    OrderDeliveryDetails,
    CheckoutField,
    InvoiceLinkSnapshotItem,
    PaymentLink,
    UpdateInvoiceLinkPayload,
    InvoiceLinkItem,
    InvoiceLinkPayload,
} from './services/product.service';

export {
    REQUISITION_STATUS_CONFIG,
    getStatusConfig,
    requisitionService,
} from './services/requisition.service';
export type {
    Requisition,
    RequisitionMessage,
    SendSummary,
} from './services/requisition.service';

export {
    formatKwacha,
    formatMoney,
    formatKwachaCompact,
    formatShortDate,
    formatRelative,
    groupByDate,
} from './format';
export type { DateGroup } from './format';

export { parseStatementRows, parseCsv, StatementFormatError } from './statements';
export type { ParsedStatementRow } from './statements';

export { PROVIDER_BANKS, PROVIDER_MOMO, providersFor } from './reference/providers';
export type { Provider, ExternalProviderType } from './reference/providers';

export {
    canAuthoriseRequisition,
    canDisburse,
    canManageVouchers,
    isPrivilegedRole,
    isRequestorRole,
} from './reference/roles';
export type { UserRole } from './reference/roles';

export { agentClient } from './agent/client';
export type {
    ChartSpec, TableSpec, KpiSpec, FileSpec, QrSpec, ChoiceSpec, ChoiceOption, Widget, Proposal,
    AgentEvent, AssistantModel, StoredMessage, ThreadSummary,
} from './agent/client';

export { buildReportGroups, computeReportTotals, getPercentageChange } from './reporting/aggregate';
export type {
    ReportView, ReportLineItem, ReportGroup, ReportGroups,
    BuildReportGroupsOptions, ReportTotals, PercentageChange,
} from './reporting/aggregate';

export {
    SCHEDULE_CATEGORIES, SCHEDULE_CADENCES, scheduleCategoryLabel, scheduleCadenceLabel,
} from './reference/schedules';

export {
    DEFAULT_STATUTORY_RULES, mergeStatutoryRules, calcPAYE, calcGross, calcPayrollLine, sumValues,
} from './payroll/calc';
export type { PayrollRunLineInput, PayrollRulesInput, PayrollLinePreview } from './payroll/calc';

export { detectMobileNetwork } from './reference/mobileMoney';
export { isPersonalOrgName } from './reference/orgType';

export {
    generateDailyHistory, generateIntradayHistory, sliceForTimeframe, formatAxisDate,
} from './invest/chartData';
export type { InvestProductType, PricePoint, Timeframe } from './invest/chartData';

export { buildInflowReceipt, renderReceiptHtml, channelLabel, paymentMethodLabel, isDeliverable, formatReceiptDate } from './receipt/inflowReceipt';
export type { InflowReceipt, ReceiptItem, ReceiptJournalLine } from './receipt/inflowReceipt';

export { growService } from './services/grow.service';
export {
    GROW_FREQUENCIES, GROW_FREQUENCY_LABEL, GROW_FREQUENCY_UNIT, GROW_TARGET_KEYS,
    monthKeyOf, parseMonthKey, addMonths, monthsBetween, monthRange, monthName, monthLabelWithYear,
    amountForMonth, monthlyEquivalent, planLength, GROW_HISTORY_MONTHS, growHistoryKeys, trimGrowHistory, projectGrowPlan, gradeMonth, summariseGrowMonth, growChangeSince, sanitizeGrowPlan,
    isGrowStartKey, growStartMonthKey, growNeedsStart,
} from './grow';
export type {
    GrowFrequency, GrowTargetKey, GrowTarget, GrowPlan, GrowMonthPlan, GrowProjection,
    GrowMonthActuals, GrowTargetStatus, GrowMonthStatus, GrowMonthResult, GrowLedgerRow, GrowHistoryMonth, GrowStartKey,
} from './grow';

// Starter listings by type of business (onboarding and Products & Services).
export { BUSINESS_TEMPLATES, needsPrice, templatesForIndustries, productFromTemplate } from './onboarding/businessTemplates';
export type { BusinessTemplate, TemplateItem } from './onboarding/businessTemplates';

// Where a requisition's payout stands, as shown in its chat.
export { payoutStateFor, latestPayoutState, waitsForPayout, isPayoutCard } from './requisitions/payoutState';
export type { PayoutState } from './requisitions/payoutState';
