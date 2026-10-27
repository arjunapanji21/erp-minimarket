import { Navigate, Route, Routes } from 'react-router-dom'
import { AppProviders } from '@/providers/app-providers'
import { AppShell } from '@/pages/app-shell'
import { AnalyticsPage } from '@/pages/analytics-page'
import { DashboardPage } from '@/pages/dashboard-page'
import { AccountsPayablePage } from '@/pages/accounts-payable-page'
import { AccountsReceivablePage } from '@/pages/accounts-receivable-page'
import { CashBankPage } from '@/pages/cash-bank-page'
import { FixedAssetsPage } from '@/pages/fixed-assets-page'
import { FinancialStatementsPage } from '@/pages/financial-statements-page'
import { GeneralLedgerPage } from '@/pages/general-ledger-page'
import { ErpPlaceholderPage } from '@/pages/erp-placeholder-page'
import { FilesPage } from '@/pages/files-page'
import { HelpPage } from '@/pages/help-page'
import { InventoryPage } from '@/pages/inventory-page'
import { LoginPage } from '@/pages/login-page'
import { SetupWizardPage } from '@/pages/setup-wizard-page'
import { GoodsReceiptPage } from '@/pages/goods-receipt-page'
import { PurchaseOrdersPage } from '@/pages/purchase-orders-page'
import { PurchaseRequisitionsPage } from '@/pages/purchase-requisitions-page'
import { RequestForQuotationPage } from '@/pages/request-for-quotation-page'
import { VendorManagementPage } from '@/pages/vendor-management-page'
import { StockMovementsPage } from '@/pages/stock-movements-page'
import { StockTakingPage } from '@/pages/stock-taking-page'
import { ValuationsReportsPage } from '@/pages/valuations-reports-page'
import { PosPage } from '@/pages/pos-page'
import { LeadsPipelinePage } from '@/pages/leads-pipeline-page'
import { SalesQuotationsPage } from '@/pages/sales-quotations-page'
import { SalesOrdersPage } from '@/pages/sales-orders-page'
import { DeliveryOrdersPage } from '@/pages/delivery-orders-page'
import { CustomerManagementPage } from '@/pages/customer-management-page'
import { PromotionsPage } from '@/pages/promotions-page'
import { MembersPage } from '@/pages/members-page'
import { BillOfMaterialsPage } from '@/pages/bill-of-materials-page'
import { QualityChecksPage } from '@/pages/quality-checks-page'
import { MaterialIssuancePage } from '@/pages/material-issuance-page'
import { ProductionsPage } from '@/pages/productions-page'
import { BudgetingExpensePage } from '@/pages/budgeting-expense-page'
import { ProjectDetailPage } from '@/pages/project-detail-page'
import { ProjectsPage } from '@/pages/projects-page'
import { MessagesPage } from '@/pages/messages-page'
import { NotificationsPage } from '@/pages/notifications-page'
import { ApprovalInboxPage } from '@/pages/approval-inbox-page'
import { RemindersPage } from '@/pages/reminders-page'
import { SettingsPage } from '@/pages/settings-page'
import { EmployeesPage } from '@/pages/employees-page'
import { AttendanceLeavesPage } from '@/pages/attendance-leaves-page'
import { PayrollPage } from '@/pages/payroll-page'
import { PerformancePage } from '@/pages/performance-page'
import { TimesheetsPage } from '@/pages/timesheets-page'
import { getPlaceholderItems } from '@/lib/erp-modules'
import { LicenseGate } from '@/components/licensing/license-gate'
import { LanStatusBanner } from '@/components/lan-status-banner'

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
  return (
    <AppProviders>
      <LanStatusBanner />
      <LicenseGate>
      <Routes>
        <Route path="/setup" element={<SetupWizardPage />} />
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
          <Route
            path="/inventory/stock-movements"
            element={<StockMovementsPage />}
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
            path="/procurement/purchase-requisitions"
            element={<PurchaseRequisitionsPage />}
          />
          <Route
            path="/procurement/rfq"
            element={<RequestForQuotationPage />}
          />
          <Route
            path="/procurement/purchase-orders"
            element={<PurchaseOrdersPage />}
          />
          <Route
            path="/procurement/goods-receipt"
            element={<GoodsReceiptPage />}
          />
          <Route
            path="/procurement/vendors"
            element={<VendorManagementPage />}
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
      </LicenseGate>
    </AppProviders>
  )
}
