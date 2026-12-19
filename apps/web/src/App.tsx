import { lazy, Suspense, useEffect } from 'react'
import { startAppUpdateCheck } from '@/lib/app-update'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppProviders } from '@/providers/app-providers'
import { AppShell } from '@/pages/app-shell'
import { LoginPage } from '@/pages/login-page'
import { SetupWizardPage } from '@/pages/setup-wizard-page'
import { getPlaceholderItems } from '@/lib/erp-modules'
import { LicenseGate } from '@/components/licensing/license-gate'
import { LanStatusBanner } from '@/components/lan-status-banner'
import { RouteFallback } from '@/components/route-fallback'
import { SystemCheckPage } from '@/pages/system-check-page'
import { isSystemCheckUrl } from '@/lib/system-check-url'

// 2f: halaman dimuat per rute (bundle awal kecil; Tauri memuat chunk dari disk lokal).
const AnalyticsPage = lazy(() => import('@/pages/analytics-page').then((m) => ({ default: m.AnalyticsPage })))
const DashboardPage = lazy(() => import('@/pages/dashboard-page').then((m) => ({ default: m.DashboardPage })))
const AccountsPayablePage = lazy(() => import('@/pages/accounts-payable-page').then((m) => ({ default: m.AccountsPayablePage })))
const AccountsReceivablePage = lazy(() => import('@/pages/accounts-receivable-page').then((m) => ({ default: m.AccountsReceivablePage })))
const CashBankPage = lazy(() => import('@/pages/cash-bank-page').then((m) => ({ default: m.CashBankPage })))
const FixedAssetsPage = lazy(() => import('@/pages/fixed-assets-page').then((m) => ({ default: m.FixedAssetsPage })))
const FinancialStatementsPage = lazy(() => import('@/pages/financial-statements-page').then((m) => ({ default: m.FinancialStatementsPage })))
const GeneralLedgerPage = lazy(() => import('@/pages/general-ledger-page').then((m) => ({ default: m.GeneralLedgerPage })))
const ErpPlaceholderPage = lazy(() => import('@/pages/erp-placeholder-page').then((m) => ({ default: m.ErpPlaceholderPage })))
const FilesPage = lazy(() => import('@/pages/files-page').then((m) => ({ default: m.FilesPage })))
const HelpPage = lazy(() => import('@/pages/help-page').then((m) => ({ default: m.HelpPage })))
const InventoryPage = lazy(() => import('@/pages/inventory-page').then((m) => ({ default: m.InventoryPage })))
const GoodsReceiptPage = lazy(() => import('@/pages/goods-receipt-page').then((m) => ({ default: m.GoodsReceiptPage })))
const GoodsReceiptFormPage = lazy(() => import('@/pages/goods-receipt-form-page').then((m) => ({ default: m.GoodsReceiptFormPage })))
const PurchaseReportsPage = lazy(() => import('@/pages/purchase-reports-page').then((m) => ({ default: m.PurchaseReportsPage })))
const PurchaseOrderFormPage = lazy(() => import('@/pages/purchase-order-form-page').then((m) => ({ default: m.PurchaseOrderFormPage })))
const PurchaseOrdersPage = lazy(() => import('@/pages/purchase-orders-page').then((m) => ({ default: m.PurchaseOrdersPage })))
const VendorManagementPage = lazy(() => import('@/pages/vendor-management-page').then((m) => ({ default: m.VendorManagementPage })))
const StockMovementsPage = lazy(() => import('@/pages/stock-movements-page').then((m) => ({ default: m.StockMovementsPage })))
const StockViewsPage = lazy(() => import('@/pages/stock-views-page').then((m) => ({ default: m.StockViewsPage })))
const StockTakingPage = lazy(() => import('@/pages/stock-taking-page').then((m) => ({ default: m.StockTakingPage })))
const StockTakingFormPage = lazy(() => import('@/pages/stock-taking-form-page').then((m) => ({ default: m.StockTakingFormPage })))
const PriceLabelsPage = lazy(() => import('@/pages/price-labels-page').then((m) => ({ default: m.PriceLabelsPage })))
const ValuationsReportsPage = lazy(() => import('@/pages/valuations-reports-page').then((m) => ({ default: m.ValuationsReportsPage })))
const PosPage = lazy(() => import('@/pages/pos-page').then((m) => ({ default: m.PosPage })))
const LeadsPipelinePage = lazy(() => import('@/pages/leads-pipeline-page').then((m) => ({ default: m.LeadsPipelinePage })))
const SalesQuotationsPage = lazy(() => import('@/pages/sales-quotations-page').then((m) => ({ default: m.SalesQuotationsPage })))
const SalesOrdersPage = lazy(() => import('@/pages/sales-orders-page').then((m) => ({ default: m.SalesOrdersPage })))
const SalesReportsPage = lazy(() => import('@/pages/sales-reports-page').then((m) => ({ default: m.SalesReportsPage })))
const LegacyArchivePage = lazy(() => import('@/pages/legacy-archive-page').then((m) => ({ default: m.LegacyArchivePage })))
const ShiftHistoryPage = lazy(() => import('@/pages/shift-history-page').then((m) => ({ default: m.ShiftHistoryPage })))
const DeliveryOrdersPage = lazy(() => import('@/pages/delivery-orders-page').then((m) => ({ default: m.DeliveryOrdersPage })))
const CustomerManagementPage = lazy(() => import('@/pages/customer-management-page').then((m) => ({ default: m.CustomerManagementPage })))
const PromotionsPage = lazy(() => import('@/pages/promotions-page').then((m) => ({ default: m.PromotionsPage })))
const MembersPage = lazy(() => import('@/pages/members-page').then((m) => ({ default: m.MembersPage })))
const BillOfMaterialsPage = lazy(() => import('@/pages/bill-of-materials-page').then((m) => ({ default: m.BillOfMaterialsPage })))
const QualityChecksPage = lazy(() => import('@/pages/quality-checks-page').then((m) => ({ default: m.QualityChecksPage })))
const MaterialIssuancePage = lazy(() => import('@/pages/material-issuance-page').then((m) => ({ default: m.MaterialIssuancePage })))
const ProductionsPage = lazy(() => import('@/pages/productions-page').then((m) => ({ default: m.ProductionsPage })))
const BudgetingExpensePage = lazy(() => import('@/pages/budgeting-expense-page').then((m) => ({ default: m.BudgetingExpensePage })))
const ProjectDetailPage = lazy(() => import('@/pages/project-detail-page').then((m) => ({ default: m.ProjectDetailPage })))
const ProjectsPage = lazy(() => import('@/pages/projects-page').then((m) => ({ default: m.ProjectsPage })))
const MessagesPage = lazy(() => import('@/pages/messages-page').then((m) => ({ default: m.MessagesPage })))
const NotificationsPage = lazy(() => import('@/pages/notifications-page').then((m) => ({ default: m.NotificationsPage })))
const ApprovalInboxPage = lazy(() => import('@/pages/approval-inbox-page').then((m) => ({ default: m.ApprovalInboxPage })))
const RemindersPage = lazy(() => import('@/pages/reminders-page').then((m) => ({ default: m.RemindersPage })))
const SettingsPage = lazy(() => import('@/pages/settings-page').then((m) => ({ default: m.SettingsPage })))
const EmployeesPage = lazy(() => import('@/pages/employees-page').then((m) => ({ default: m.EmployeesPage })))
const AttendanceLeavesPage = lazy(() => import('@/pages/attendance-leaves-page').then((m) => ({ default: m.AttendanceLeavesPage })))
const PayrollPage = lazy(() => import('@/pages/payroll-page').then((m) => ({ default: m.PayrollPage })))
const PerformancePage = lazy(() => import('@/pages/performance-page').then((m) => ({ default: m.PerformancePage })))
const TimesheetsPage = lazy(() => import('@/pages/timesheets-page').then((m) => ({ default: m.TimesheetsPage })))

/** Placeholders under `/projects/*` must be registered before `/projects/:id`. */
const PROJECT_PLACEHOLDER_PREFIX = '/projects/'
const allPlaceholders = getPlaceholderItems()
const projectPlaceholders = allPlaceholders.filter(({ item }) =>
  item.url.startsWith(PROJECT_PLACEHOLDER_PREFIX),
)
const otherPlaceholders = allPlaceholders.filter(
  ({ item }) => !item.url.startsWith(PROJECT_PLACEHOLDER_PREFIX),
)

export default function App() {
  useEffect(() => {
    startAppUpdateCheck()
  }, [])

  // R10: halaman darurat Cek & Perbaiki Sistem — di luar gerbang lisensi & login.
  if (isSystemCheckUrl()) {
    return (
      <AppProviders>
        <SystemCheckPage />
      </AppProviders>
    )
  }
  return (
    <AppProviders>
      <LanStatusBanner />
      <LicenseGate>
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/setup" element={<SetupWizardPage />} />
        {/* ADR-014: browser tidak lagi dipasangkan; tautan lama ke halaman klaim → login. */}
        <Route path="/pair-browser" element={<Navigate to="/login" replace />} />
        <Route path="/login" element={<LoginPage />} />
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          {projectPlaceholders.map(({ item }) => (
            <Route
              key={item.url}
              path={item.url}
              element={<ErpPlaceholderPage />}
            />
          ))}
          <Route path="/projects/timesheets" element={<TimesheetsPage />} />
          <Route
            path="/projects/budgeting"
            element={<BudgetingExpensePage />}
          />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
          <Route path="/hr/employees" element={<EmployeesPage />} />
          <Route path="/hr/attendance" element={<AttendanceLeavesPage />} />
          <Route path="/hr/payroll" element={<PayrollPage />} />
          <Route path="/hr/performance" element={<PerformancePage />} />
          <Route path="/employees" element={<Navigate to="/hr/employees" replace />} />
          <Route
            path="/users"
            element={<Navigate to="/settings?tab=users" replace />}
          />
          <Route
            path="/team"
            element={<Navigate to="/settings?tab=users" replace />}
          />
          <Route
            path="/settings/users"
            element={<Navigate to="/settings?tab=users" replace />}
          />
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/chats" element={<Navigate to="/messages" replace />} />
          <Route path="/pos" element={<PosPage />} />
          <Route path="/sales/promotions" element={<PromotionsPage />} />
          <Route path="/sales/members" element={<MembersPage />} />
          <Route path="/sales/leads" element={<LeadsPipelinePage />} />
          <Route path="/sales/quotations" element={<SalesQuotationsPage />} />
          <Route path="/sales/orders" element={<SalesOrdersPage />} />
          <Route path="/sales/delivery-orders" element={<DeliveryOrdersPage />} />
          <Route path="/sales/customers" element={<CustomerManagementPage />} />
          <Route path="/sales/reports" element={<SalesReportsPage />} />
          <Route path="/sales/legacy-archive" element={<LegacyArchivePage />} />
          <Route path="/sales/shifts" element={<ShiftHistoryPage />} />
          <Route path="/manufacturing/bom" element={<BillOfMaterialsPage />} />
          <Route
            path="/manufacturing/output-qc"
            element={<QualityChecksPage />}
          />
          <Route
            path="/manufacturing/material-issuance"
            element={<MaterialIssuancePage />}
          />
          <Route
            path="/manufacturing/work-orders"
            element={<ProductionsPage />}
          />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/inventory/price-labels" element={<PriceLabelsPage />} />
          <Route path="/inventory/stock" element={<StockViewsPage />} />
          <Route
            path="/inventory/stock-movements"
            element={<StockMovementsPage />}
          />
          <Route
            path="/inventory/stock-taking/new"
            element={<StockTakingFormPage />}
          />
          <Route
            path="/inventory/stock-taking/:id"
            element={<StockTakingFormPage />}
          />
          <Route
            path="/inventory/stock-taking"
            element={<StockTakingPage />}
          />
          <Route
            path="/inventory/valuation"
            element={<ValuationsReportsPage />}
          />
          <Route
            path="/procurement/purchase-orders/new"
            element={<PurchaseOrderFormPage />}
          />
          <Route
            path="/procurement/purchase-orders/:id"
            element={<PurchaseOrderFormPage />}
          />
          <Route
            path="/procurement/purchase-orders"
            element={<PurchaseOrdersPage />}
          />
          <Route
            path="/procurement/goods-receipt/new"
            element={<GoodsReceiptFormPage />}
          />
          <Route
            path="/procurement/goods-receipt/:id"
            element={<GoodsReceiptFormPage />}
          />
          <Route
            path="/procurement/goods-receipt"
            element={<GoodsReceiptPage />}
          />
          <Route
            path="/procurement/vendors"
            element={<VendorManagementPage />}
          />
          <Route
            path="/procurement/reports"
            element={<PurchaseReportsPage />}
          />
          <Route path="/finance/cash-bank" element={<CashBankPage />} />
          <Route path="/finance/ar" element={<AccountsReceivablePage />} />
          <Route path="/finance/ap" element={<AccountsPayablePage />} />
          <Route path="/finance/gl" element={<GeneralLedgerPage />} />
          <Route path="/finance/fixed-assets" element={<FixedAssetsPage />} />
          <Route
            path="/finance/statements"
            element={<FinancialStatementsPage />}
          />
          <Route path="/files" element={<FilesPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route
            path="/settings/approval-workflows"
            element={<Navigate to="/settings?tab=approvals" replace />}
          />
          <Route
            path="/settings/audit-log"
            element={<Navigate to="/settings?tab=audit" replace />}
          />
          <Route
            path="/account"
            element={<Navigate to="/settings?tab=profile" replace />}
          />
          <Route
            path="/billing"
            element={<Navigate to="/settings?tab=license" replace />}
          />
          <Route
            path="/billings"
            element={<Navigate to="/settings?tab=license" replace />}
          />
          <Route path="/approval-inbox" element={<ApprovalInboxPage />} />
          <Route
            path="/approvals"
            element={<Navigate to="/approval-inbox" replace />}
          />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/reminders" element={<RemindersPage />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="/search" element={<Navigate to="/pos" replace />} />

          {otherPlaceholders.map(({ item }) => (
            <Route
              key={item.url}
              path={item.url}
              element={<ErpPlaceholderPage />}
            />
          ))}
        </Route>
        <Route path="/" element={<Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
      </Suspense>
      </LicenseGate>
    </AppProviders>
  )
}
