import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import {
  BellIcon,
  BlocksIcon,
  Building2Icon,
  CircleDollarSignIcon,
  CreditCardIcon,
  FileTextIcon,
  PaletteIcon,
  UserCogIcon,
  UserIcon,
  WorkflowIcon,
  KeyRoundIcon,
  MapPinnedIcon,
  NetworkIcon,
  PrinterIcon,
  RulerIcon,
  ShieldCheckIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { translateKnownLabel, useLanguage } from "@/lib/i18n";
import { AppLogo } from "@/components/app-logo";
import { PasswordInput } from "@/components/password-input";
import { Avatar, AvatarFallback, AvatarImage } from "@starter/ui/avatar";
import { Badge } from "@starter/ui/badge";
import { Button } from "@starter/ui/button";
import { Input } from "@starter/ui/input";
import { Label } from "@starter/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select";
import { Separator } from "@starter/ui/separator";
import { Switch } from "@starter/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs";
import { Textarea } from "@starter/ui/textarea";
import { getSession, setSession } from "@/lib/auth";
import {
  clearBrandingLogo,
  DEFAULT_BRANDING_SETTINGS,
  DEFAULT_LOGO_SRC,
  getLogoSrc,
  loadBrandingSettings,
  readLogoFileAsDataUrl,
  saveBrandingSettings,
  type BrandingSettings,
} from "@/lib/branding-settings";
import {
  CURRENCY_LOCALE_OPTIONS,
  CURRENCY_OPTIONS,
  DEFAULT_CURRENCY_SETTINGS,
  defaultLocaleForCode,
  formatMoney,
  loadCurrencySettings,
  saveCurrencySettings,
  type CurrencyCode,
  type CurrencySettings,
} from "@/lib/currency-settings";
import {
  DEFAULT_TAX_SETTINGS,
  loadTaxSettings,
  saveTaxSettings,
  type TaxSettings,
} from "@/lib/tax-settings";
import {
  ERP_MODULES,
  loadEnabledModules,
  saveEnabledModules,
  type EnabledErpModules,
  type ErpModuleId,
} from "@/lib/erp-modules";
import {
  DEFAULT_COMPANY_PROFILE,
  loadCompanyProfile,
  saveCompanyProfile,
  type CompanyProfile,
} from "@/lib/company-info";
import { LicenseSettingsPanel } from "@/components/licensing/license-settings-panel";
import { ThemeSettingsPanel } from "@/components/theme-settings-panel";
import { UserManagementPanel } from "@/pages/team-page";
import { ApprovalWorkflowsPanel } from "@/components/approval-workflows-panel";
import { AuditLogsPanel } from "@/components/audit-logs-panel";
import { PrintSettingsPanel } from "@/components/print-settings-panel";
import { PosSecuritySettingsPanel } from "@/components/pos-security-settings-panel";
import { PosExceptionsPanel } from "@/components/pos-exceptions-panel";
import { UnitMasterSettingsPanel } from "@/components/unit-master-settings-panel";
import { AttendanceGeofenceSettingsPanel } from "@/components/hr/attendance-geofence-settings-panel";
import { LanRoleSettingsPanel } from "@/components/lan-role-settings-panel";
import { useIsErpModuleEnabled } from "@/hooks/use-enabled-erp-modules";

const SETTINGS_KEY = "starter.app-settings";
const AVATAR_KEY = "starter.account-avatar";
const NOTIFICATIONS_KEY = "starter.notification-prefs";

type SettingsTab =
  | "profile"
  | "billing"
  | "appearance"
  | "company"
  | "modules"
  | "users"
  | "approvals"
  | "audit"
  | "notifications"
  | "tax-currency"
  | "license"
  | "pos-security"
  | "pos-exceptions"
  | "units"
  | "attendance-location"
  | "lan"
  | "printing";

/** Same order as NAV_GROUPS below (Personal → Company → System → This Device). */
const SETTINGS_TABS: SettingsTab[] = [
  "profile",
  "notifications",
  "appearance",
  "company",
  "billing",
  "tax-currency",
  "units",
  "attendance-location",
  "modules",
  "users",
  "approvals",
  "audit",
  "license",
  "pos-security",
  "pos-exceptions",
  "lan",
  "printing",
];

/** Retired tab ids from merged tabs — old bookmarks/links keep working. */
const SETTINGS_TAB_ALIASES: Record<string, SettingsTab> = {
  account: "profile",
  display: "appearance",
  branding: "company",
  tax: "tax-currency",
  currency: "tax-currency",
};

type AppSettings = {
  emailNotifications: boolean;
  pushNotifications: boolean;
  syncWhenOnline: boolean;
  compactSidebar: boolean;
  bio: string;
  urls: string[];
  language: string;
  timezone: string;
};

type DemoSession = {
  id: string;
  device: string;
  location: string;
  lastActive: string;
  current: boolean;
};

type NotificationPrefs = {
  emailProduct: boolean;
  emailSecurity: boolean;
  emailBilling: boolean;
  pushEnabled: boolean;
  inAppMentions: boolean;
  inAppUpdates: boolean;
};

const DEFAULT_SETTINGS: AppSettings = {
  emailNotifications: true,
  pushNotifications: false,
  syncWhenOnline: true,
  compactSidebar: false,
  bio: "",
  urls: [""],
  language: "en",
  timezone: "Asia/Jakarta",
};

const LANGUAGE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "id", label: "Bahasa Indonesia" },
  { value: "ja", label: "日本語" },
  { value: "es", label: "Español" },
] as const;

const TIMEZONE_OPTIONS = [
  { value: "Asia/Jakarta", label: "Jakarta (WIB)" },
  { value: "Asia/Singapore", label: "Singapore (SGT)" },
  { value: "Asia/Tokyo", label: "Tokyo (JST)" },
  { value: "America/Los_Angeles", label: "Los Angeles (PT)" },
  { value: "America/New_York", label: "New York (ET)" },
  { value: "Europe/London", label: "London (GMT/BST)" },
  { value: "UTC", label: "UTC" },
] as const;

const DEMO_SESSIONS: DemoSession[] = [
  {
    id: "session-this",
    device: "This browser",
    location: "Jakarta, ID",
    lastActive: "Active now",
    current: true,
  },
  {
    id: "session-desktop",
    device: "macOS · Chrome",
    location: "Jakarta, ID",
    lastActive: "2 hours ago",
    current: false,
  },
  {
    id: "session-mobile",
    device: "iPhone · Safari",
    location: "Bandung, ID",
    lastActive: "Yesterday",
    current: false,
  },
];

const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  emailProduct: true,
  emailSecurity: true,
  emailBilling: true,
  pushEnabled: false,
  inAppMentions: true,
  inAppUpdates: true,
};

const DEMO_INVOICES = [
  {
    id: "INV-2026-009",
    date: "2026-09-01",
    amount: "$29.00",
    status: "Paid" as const,
  },
  {
    id: "INV-2026-008",
    date: "2026-08-01",
    amount: "$29.00",
    status: "Paid" as const,
  },
  {
    id: "INV-2026-007",
    date: "2026-07-01",
    amount: "$29.00",
    status: "Paid" as const,
  },
  {
    id: "INV-2026-006",
    date: "2026-06-01",
    amount: "$29.00",
    status: "Paid" as const,
  },
  {
    id: "INV-2026-005",
    date: "2026-05-01",
    amount: "$19.00",
    status: "Refunded" as const,
  },
];

type SettingsNavItem = {
  id: SettingsTab;
  label: string;
  icon: ReactNode;
};

const NAV_GROUPS: { label: string; items: SettingsNavItem[] }[] = [
  {
    label: "Personal",
    items: [
      { id: "profile", label: "Profile & Account", icon: <UserIcon /> },
      { id: "notifications", label: "Notifications", icon: <BellIcon /> },
      { id: "appearance", label: "Appearance", icon: <PaletteIcon /> },
    ],
  },
  {
    label: "Company",
    items: [
      { id: "company", label: "Company Profile", icon: <Building2Icon /> },
      { id: "billing", label: "Billing", icon: <CreditCardIcon /> },
      {
        id: "tax-currency",
        label: "Tax & Currency",
        icon: <CircleDollarSignIcon />,
      },
      { id: "units", label: "Units", icon: <RulerIcon /> },
      {
        id: "attendance-location",
        label: "Attendance Location",
        icon: <MapPinnedIcon />,
      },
    ],
  },
  {
    label: "System & Access",
    items: [
      { id: "modules", label: "Modules", icon: <BlocksIcon /> },
      { id: "users", label: "Users & Roles", icon: <UserCogIcon /> },
      { id: "approvals", label: "Approval Workflows", icon: <WorkflowIcon /> },
      { id: "audit", label: "Audit Logs", icon: <FileTextIcon /> },
      { id: "license", label: "License", icon: <KeyRoundIcon /> },
      { id: "pos-security", label: "POS Security", icon: <ShieldCheckIcon /> },
      { id: "pos-exceptions", label: "POS Exceptions", icon: <TriangleAlertIcon /> },
    ],
  },
  {
    // Per-device settings (stored on this machine only, e.g. printer
    // mapping) — kept apart from workspace-wide System & Access settings.
    label: "This Device",
    items: [
      { id: "lan", label: "LAN Role", icon: <NetworkIcon /> },
      { id: "printing", label: "Printing", icon: <PrinterIcon /> },
    ],
  },
];

function parseSettingsTab(value: string | null): SettingsTab | null {
  if (!value) return null;
  if (SETTINGS_TABS.includes(value as SettingsTab)) {
    return value as SettingsTab;
  }
  return SETTINGS_TAB_ALIASES[value] ?? null;
}

type ProfileInnerTab = "profile" | "account";
type AppearanceInnerTab = "theme" | "display";
type CompanyInnerTab = "branding" | "details";
type TaxCurrencyInnerTab = "tax" | "currency";

/**
 * Inner-tabs shell mirroring Users & Roles (team-page.tsx): a `line`
 * TabsList in a flex row, no count badges — these are form sections,
 * not row lists, so there is no meaningful count to show.
 */
function SettingsInnerTabs<T extends string>({
  value,
  onValueChange,
  triggers,
  children,
}: {
  value: T;
  onValueChange: (value: T) => void;
  triggers: { value: T; label: string }[];
  children: ReactNode;
}) {
  return (
    <Tabs
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className="min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList variant="line" className="justify-start">
          {triggers.map((trigger) => (
            <TabsTrigger key={trigger.value} value={trigger.value}>
              {trigger.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {children}
    </Tabs>
  );
}

function ProfileAccountPanel({
  defaultInnerTab = "profile",
  profile,
  account,
}: {
  defaultInnerTab?: ProfileInnerTab;
  profile: ReactNode;
  account: ReactNode;
}) {
  const [innerTab, setInnerTab] = useState<ProfileInnerTab>(defaultInnerTab);
  return (
    <SettingsInnerTabs
      value={innerTab}
      onValueChange={setInnerTab}
      triggers={[
        { value: "profile", label: "Profile" },
        { value: "account", label: "Account" },
      ]}
    >
      <TabsContent value="profile" className="min-w-0 outline-none">
        {profile}
      </TabsContent>
      <TabsContent value="account" className="min-w-0 outline-none">
        {account}
      </TabsContent>
    </SettingsInnerTabs>
  );
}

function AppearancePanel({
  defaultInnerTab = "theme",
  theme,
  display,
}: {
  defaultInnerTab?: AppearanceInnerTab;
  theme: ReactNode;
  display: ReactNode;
}) {
  const [innerTab, setInnerTab] = useState<AppearanceInnerTab>(defaultInnerTab);
  return (
    <SettingsInnerTabs
      value={innerTab}
      onValueChange={setInnerTab}
      triggers={[
        { value: "theme", label: "Theme" },
        { value: "display", label: "Display" },
      ]}
    >
      <TabsContent value="theme" className="min-w-0 outline-none">
        {theme}
      </TabsContent>
      <TabsContent value="display" className="min-w-0 outline-none">
        {display}
      </TabsContent>
    </SettingsInnerTabs>
  );
}

function CompanyPanel({
  defaultInnerTab = "branding",
  branding,
  details,
}: {
  defaultInnerTab?: CompanyInnerTab;
  branding: ReactNode;
  details: ReactNode;
}) {
  const [innerTab, setInnerTab] = useState<CompanyInnerTab>(defaultInnerTab);
  return (
    <SettingsInnerTabs
      value={innerTab}
      onValueChange={setInnerTab}
      triggers={[
        { value: "branding", label: "Branding" },
        // "Company Details", not "Company Profile": the outer tab/page
        // heading already says Company Profile.
        { value: "details", label: "Company Details" },
      ]}
    >
      <TabsContent value="branding" className="min-w-0 outline-none">
        {branding}
      </TabsContent>
      <TabsContent value="details" className="min-w-0 outline-none">
        {details}
      </TabsContent>
    </SettingsInnerTabs>
  );
}

function TaxCurrencyPanel({
  defaultInnerTab = "tax",
  tax,
  currency,
}: {
  defaultInnerTab?: TaxCurrencyInnerTab;
  tax: ReactNode;
  currency: ReactNode;
}) {
  const [innerTab, setInnerTab] =
    useState<TaxCurrencyInnerTab>(defaultInnerTab);
  return (
    <SettingsInnerTabs
      value={innerTab}
      onValueChange={setInnerTab}
      triggers={[
        { value: "tax", label: "Tax" },
        { value: "currency", label: "Currency" },
      ]}
    >
      <TabsContent value="tax" className="min-w-0 outline-none">
        {tax}
      </TabsContent>
      <TabsContent value="currency" className="min-w-0 outline-none">
        {currency}
      </TabsContent>
    </SettingsInnerTabs>
  );
}

function loadAvatarUrl() {
  try {
    return localStorage.getItem(AVATAR_KEY) ?? "";
  } catch {
    return "";
  }
}

function initialsFor(name: string) {
  return (
    name
      .split(" ")
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "U"
  );
}

function loadNotificationPrefs(): NotificationPrefs {
  try {
    const raw = localStorage.getItem(NOTIFICATIONS_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    return {
      ...DEFAULT_NOTIFICATION_PREFS,
      ...(JSON.parse(raw) as Partial<NotificationPrefs>),
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

function saveNotificationPrefs(prefs: NotificationPrefs) {
  localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(prefs));
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings> & {
      website?: string;
    };
    const urls = parsed.urls?.length
      ? parsed.urls
      : parsed.website
        ? [parsed.website]
        : DEFAULT_SETTINGS.urls;
    return { ...DEFAULT_SETTINGS, ...parsed, urls };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function saveSettings(settings: AppSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function SettingsPage() {
  const { lang, setLang, t } = useLanguage()
  const session = getSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const hrEnabled = useIsErpModuleEnabled("hr");
  // Raw (pre-alias) tab param: parseSettingsTab maps retired ids like
  // `account` -> `profile` and loses which alias was used. Keeping the raw
  // value lets merged panels preselect their inner tab (account -> Account,
  // display -> Display, tax -> Tax, ...). Only used as a useState
  // initializer via defaultInnerTab props — panels mount per outer tab, so
  // switching away and back re-derives it from the then-current param.
  const requestedTab = searchParams.get("tab");
  const [tab, setTab] = useState<SettingsTab>(
    () => parseSettingsTab(searchParams.get("tab")) ?? "profile",
  );
  const [name, setName] = useState(session?.name ?? "");
  const [email, setEmail] = useState(session?.email ?? "");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPrefs>(
    DEFAULT_NOTIFICATION_PREFS,
  );
  const [taxSettings, setTaxSettings] =
    useState<TaxSettings>(DEFAULT_TAX_SETTINGS);
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    DEFAULT_CURRENCY_SETTINGS,
  );
  const [brandingSettings, setBrandingSettings] = useState<BrandingSettings>(
    DEFAULT_BRANDING_SETTINGS,
  );
  const [erpModules, setErpModules] = useState<EnabledErpModules>(() =>
    loadEnabledModules(),
  );
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile>(
    DEFAULT_COMPANY_PROFILE,
  );
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSettings(loadSettings());
    setNotificationPrefs(loadNotificationPrefs());
    setAvatarUrl(loadAvatarUrl());
    setTaxSettings(loadTaxSettings());
    setCurrencySettings(loadCurrencySettings());
    setBrandingSettings(loadBrandingSettings());
    setErpModules(loadEnabledModules());
    setCompanyProfile(loadCompanyProfile());
    const current = getSession();
    if (current) {
      setName(current.name);
      setEmail(current.email);
    }
  }, []);

  useEffect(() => {
    const next = parseSettingsTab(searchParams.get("tab"));
    if (next) setTab(next);
  }, [searchParams]);

  useEffect(() => {
    if (!hrEnabled && tab === "attendance-location") {
      setTab("modules");
      setSearchParams({ tab: "modules" }, { replace: true });
    }
  }, [hrEnabled, tab, setSearchParams]);

  function selectTab(id: SettingsTab) {
    setTab(id);
    setSearchParams({ tab: id }, { replace: true });
  }

  const visibleNavGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => item.id !== "attendance-location" || hrEnabled,
    ),
  })).filter((group) => group.items.length > 0);

  function updateSetting<K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
  ) {
    setSettings((prev) => ({ ...prev, [key]: value }));
  }

  function updateNotificationPref<K extends keyof NotificationPrefs>(
    key: K,
    value: NotificationPrefs[K],
  ) {
    setNotificationPrefs((prev) => ({ ...prev, [key]: value }));
  }

  function updateTaxSetting<K extends keyof TaxSettings>(
    key: K,
    value: TaxSettings[K],
  ) {
    setTaxSettings((prev) => ({ ...prev, [key]: value }));
  }

  function updateCurrencySetting<K extends keyof CurrencySettings>(
    key: K,
    value: CurrencySettings[K],
  ) {
    setCurrencySettings((prev) => ({ ...prev, [key]: value }));
  }

  function persistPreferences() {
    saveSettings(settings);
    toast.success("Settings saved");
  }

  function persistTaxSettings() {
    const saved = saveTaxSettings(taxSettings);
    setTaxSettings(saved);
    toast.success("Tax settings saved");
  }

  function persistCurrencySettings() {
    const saved = saveCurrencySettings(currencySettings);
    setCurrencySettings(saved);
    toast.success("Currency settings saved");
  }

  function updateCompanyField<K extends keyof CompanyProfile>(
    key: K,
    value: CompanyProfile[K],
  ) {
    setCompanyProfile((prev) => ({ ...prev, [key]: value }));
  }

  function persistCompanyProfile(event: FormEvent) {
    event.preventDefault();
    saveCompanyProfile(companyProfile);
    toast.success("Company profile saved");
  }

  async function onLogoFileChange(file: File | undefined) {
    if (!file) return;
    try {
      const logoDataUrl = await readLogoFileAsDataUrl(file);
      const saved = saveBrandingSettings({ logoDataUrl });
      setBrandingSettings(saved);
      toast.success("Logo updated");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not update logo",
      );
    } finally {
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  }

  function resetLogoToDefault() {
    const saved = clearBrandingLogo();
    setBrandingSettings(saved);
    toast.success("Logo reset to default");
  }

  function onSaveProfile(event: FormEvent) {
    event.preventDefault();
    const current = getSession();
    const nextEmail = (email.trim() || current?.email || "").trim();
    if (!nextEmail) {
      toast.error("Sign in again to update your profile");
      return;
    }
    setSession({
      name: name.trim() || nextEmail.split("@")[0] || "User",
      email: nextEmail,
    });
    localStorage.setItem(AVATAR_KEY, avatarUrl.trim());
    saveSettings(settings);
    toast.success("Profile updated");
  }

  function onSaveAccount(event: FormEvent) {
    event.preventDefault();
    if (!email.trim()) {
      toast.error("Email is required");
      return;
    }
    const current = getSession();
    setSession({
      name: (
        name.trim() ||
        current?.name ||
        email.split("@")[0] ||
        "User"
      ).trim(),
      email: email.trim(),
    });
    saveSettings(settings);
    toast.success("Account updated");
  }

  function onChangePassword(event: FormEvent) {
    event.preventDefault();
    if (!currentPassword || !newPassword) {
      toast.error("Fill in all password fields");
      return;
    }
    if (newPassword.length < 8) {
      toast.error("New password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match");
      return;
    }
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    toast.success("Password updated (demo — not stored)");
  }

  function persistNotificationPrefs() {
    saveNotificationPrefs(notificationPrefs);
    toast.success("Notification preferences saved");
  }

  function toggleErpModule(id: ErpModuleId, checked: boolean) {
    const mod = ERP_MODULES.find((m) => m.id === id);
    if (mod?.alwaysOn) return;
    const next = saveEnabledModules({ ...erpModules, [id]: checked });
    setErpModules(next);
    toast.success(
      checked
        ? `${mod?.label ?? "Module"} enabled`
        : `${mod?.label ?? "Module"} disabled`,
    );
  }

  const accountInitials = initialsFor(name || session?.name || "User");

  // Legacy deep link: Settings used to host the operational inbox/completed tabs.
  const requestedApprovalView = searchParams.get("view");
  if (
    tab === "approvals" &&
    (requestedApprovalView === "inbox" || requestedApprovalView === "completed")
  ) {
    return <Navigate to="/approval-inbox" replace />;
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="space-y-1">
        <h2 className="text-2xl font-semibold tracking-tight">{t("shell.settings")}</h2>
        <p className="text-muted-foreground text-sm">
          {lang === "id"
            ? "Kelola akun, perusahaan, akses, dan preferensi perangkat ini."
            : "Manage your account settings and set e-mail preferences."}
        </p>
      </div>

      <Separator />

      <div className="flex flex-col gap-8 lg:flex-row lg:gap-12">
        <aside className="lg:w-52 lg:shrink-0">
          <nav
            aria-label="Settings"
            className="flex gap-1 overflow-x-auto lg:flex-col lg:gap-0 lg:overflow-visible"
          >
            {visibleNavGroups.map((group, groupIndex) => (
              <div
                key={group.label}
                className={cn(
                  "flex shrink-0 items-center gap-1 lg:flex-col lg:items-stretch lg:gap-0",
                  groupIndex > 0 &&
                    "ml-1 border-l pl-2 lg:mt-6 lg:ml-0 lg:border-l-0 lg:pl-0",
                )}
              >
                {/* Group heading: matches the main sidebar's group-label
                    style (tiny, muted). Hidden on mobile, where groups are
                    separated by a divider in the horizontal scroll row. */}
                <p className="text-muted-foreground hidden px-3 pb-1 text-xs font-medium tracking-wider uppercase lg:block">
                  {translateKnownLabel(group.label, lang)}
                </p>
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    aria-current={tab === item.id ? "page" : undefined}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors",
                      tab === item.id
                        ? "bg-muted font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <span className="[&_svg]:size-4">{item.icon}</span>
                    {t(`settings.tab.${item.id}`)}
                  </button>
                ))}
              </div>
            ))}
          </nav>
        </aside>

        <div className="min-w-0 flex-1">
          {tab === "profile" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Profile &amp; Account</h3>
                <p className="text-muted-foreground text-sm">
                  Your identity, sign-in, and security — in one place.
                </p>
              </div>
              <Separator />

              <ProfileAccountPanel
                defaultInnerTab={
                  requestedTab === "account" ? "account" : "profile"
                }
                profile={
                  <form className="space-y-6" onSubmit={onSaveProfile}>
                    <div className="flex max-w-xl items-center gap-4">
                      <Avatar className="size-16 rounded-full">
                        <AvatarImage src={avatarUrl || undefined} alt={name} />
                        <AvatarFallback className="rounded-full text-base">
                          {accountInitials}
                        </AvatarFallback>
                      </Avatar>
                      <div className="grid min-w-0 flex-1 gap-2">
                        <Label htmlFor="profile-avatar">Avatar URL</Label>
                        <Input
                          id="profile-avatar"
                          value={avatarUrl}
                          onChange={(e) => setAvatarUrl(e.target.value)}
                          placeholder="https://example.com/avatar.jpg"
                        />
                        <p className="text-muted-foreground text-xs">
                          Stored in this browser only.
                        </p>
                      </div>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="settings-name">Display name</Label>
                      <Input
                        id="settings-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Demo User"
                      />
                      <p className="text-muted-foreground text-sm">
                        Shown in the sidebar and across the workspace. Can be
                        your real name or a short handle.
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="settings-bio">Bio</Label>
                      <Textarea
                        id="settings-bio"
                        value={settings.bio}
                        onChange={(e) => updateSetting("bio", e.target.value)}
                        placeholder="Store lead · coffee and offline sync."
                        rows={4}
                      />
                      <p className="text-muted-foreground text-sm">
                        A short line about your role or preferences.
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-3">
                      <div className="space-y-1">
                        <Label>Links</Label>
                        <p className="text-muted-foreground text-sm">
                          Website, portfolio, or social profiles others can
                          open.
                        </p>
                      </div>
                      <div className="space-y-2">
                        {settings.urls.map((url, index) => (
                          <Input
                            key={index}
                            value={url}
                            onChange={(e) => {
                              const next = [...settings.urls];
                              next[index] = e.target.value;
                              updateSetting("urls", next);
                            }}
                            placeholder="https://example.com"
                          />
                        ))}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="w-fit"
                        onClick={() =>
                          updateSetting("urls", [...settings.urls, ""])
                        }
                      >
                        Add URL
                      </Button>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="profile-language">Language</Label>
                      <Select
                        value={settings.language}
                        onValueChange={(value) =>
                          updateSetting("language", value)
                        }
                      >
                        <SelectTrigger id="profile-language" className="w-full">
                          <SelectValue placeholder="Select language" />
                        </SelectTrigger>
                        <SelectContent>
                          {LANGUAGE_OPTIONS.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-muted-foreground text-xs">
                        Preferred language for your personal UI copy (demo
                        preference).
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="profile-timezone">Timezone</Label>
                      <Select
                        value={settings.timezone}
                        onValueChange={(value) =>
                          updateSetting("timezone", value)
                        }
                      >
                        <SelectTrigger id="profile-timezone" className="w-full">
                          <SelectValue placeholder="Select timezone" />
                        </SelectTrigger>
                        <SelectContent>
                          {TIMEZONE_OPTIONS.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                          {!TIMEZONE_OPTIONS.some(
                            (option) => option.value === settings.timezone,
                          ) ? (
                            <SelectItem value={settings.timezone}>
                              {settings.timezone}
                            </SelectItem>
                          ) : null}
                        </SelectContent>
                      </Select>
                      <p className="text-muted-foreground text-xs">
                        Used for timestamps and schedules shown to you.
                      </p>
                    </div>

                    <Button type="submit">Update profile</Button>
                  </form>
                }
                account={
                  <div className="space-y-8">
                    <form className="space-y-6" onSubmit={onSaveAccount}>
                      <div className="space-y-1">
                        <p className="text-muted-foreground text-sm">
                          Sign-in identity, security, devices, and access.
                        </p>
                      </div>

                      <div className="grid max-w-xl gap-2">
                        <Label htmlFor="account-email">Login email</Label>
                        <Input
                          id="account-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="demo@starter.local"
                        />
                        <p className="text-muted-foreground text-xs">
                          Used as your session identity in this offline starter
                          kit.
                        </p>
                      </div>

                      <div className="flex max-w-xl items-center justify-between gap-4 rounded-lg border p-3">
                        <div className="space-y-0.5">
                          <Label htmlFor="sync-online">
                            Auto-sync when online
                          </Label>
                          <p className="text-muted-foreground text-xs">
                            Pull Electric document shapes into local SQLite on
                            reconnect.
                          </p>
                        </div>
                        <Switch
                          id="sync-online"
                          checked={settings.syncWhenOnline}
                          onCheckedChange={(checked) =>
                            updateSetting("syncWhenOnline", checked)
                          }
                        />
                      </div>

                      <Button type="submit">Update account</Button>
                    </form>

                    <form className="space-y-6" onSubmit={onChangePassword}>
                      <div className="space-y-1">
                        <h4 className="text-base font-medium">Password</h4>
                        <p className="text-muted-foreground text-sm">
                          Change the password for this login. Demo only — not
                          stored on a backend.
                        </p>
                      </div>
                      <Separator />

                      <div className="grid max-w-xl gap-2">
                        <Label htmlFor="account-current-password">
                          Current password
                        </Label>
                        <PasswordInput
                          id="account-current-password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          autoComplete="current-password"
                        />
                      </div>
                      <div className="grid max-w-xl gap-2">
                        <Label htmlFor="account-new-password">
                          New password
                        </Label>
                        <PasswordInput
                          id="account-new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          autoComplete="new-password"
                        />
                      </div>
                      <div className="grid max-w-xl gap-2">
                        <Label htmlFor="account-confirm-password">
                          Confirm new password
                        </Label>
                        <PasswordInput
                          id="account-confirm-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          autoComplete="new-password"
                        />
                      </div>

                      <Button type="submit" variant="outline">
                        Update password
                      </Button>
                    </form>

                    <div className="space-y-6">
                      <div className="space-y-1">
                        <h4 className="text-base font-medium">Sessions</h4>
                        <p className="text-muted-foreground text-sm">
                          Devices signed in with this account. Revoke ends
                          access on that device (demo).
                        </p>
                      </div>
                      <Separator />
                      <div className="max-w-xl space-y-2">
                        {DEMO_SESSIONS.map((sessionItem) => (
                          <div
                            key={sessionItem.id}
                            className="flex items-center justify-between gap-4 rounded-lg border p-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-medium">
                                  {sessionItem.device}
                                </p>
                                {sessionItem.current ? (
                                  <Badge variant="secondary">Current</Badge>
                                ) : null}
                              </div>
                              <p className="text-muted-foreground text-xs">
                                {sessionItem.location} ·{" "}
                                {sessionItem.lastActive}
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={sessionItem.current}
                              onClick={() =>
                                toast.message(
                                  `Revoked ${sessionItem.device} (demo)`,
                                )
                              }
                            >
                              Revoke
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-6">
                      <div className="space-y-1">
                        <h4 className="text-base font-medium text-destructive">
                          Danger zone
                        </h4>
                        <p className="text-muted-foreground text-sm">
                          Irreversible account actions. Demo only — nothing is
                          deleted permanently.
                        </p>
                      </div>
                      <Separator />
                      <div className="max-w-xl space-y-3 rounded-lg border border-destructive/30 p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="space-y-0.5">
                            <p className="text-sm font-medium">
                              Deactivate account
                            </p>
                            <p className="text-muted-foreground text-xs">
                              Temporarily disable sign-in for this login.
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              toast.message(
                                "Deactivate is not available in demo",
                              )
                            }
                          >
                            Deactivate
                          </Button>
                        </div>
                        <Separator />
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="space-y-0.5">
                            <p className="text-sm font-medium">
                              Delete account
                            </p>
                            <p className="text-muted-foreground text-xs">
                              Permanently remove this account and local session
                              data.
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="destructive"
                            onClick={() =>
                              toast.message(
                                "Delete account is not available in demo",
                              )
                            }
                          >
                            Delete
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                }
              />
            </div>
          ) : null}

          {tab === "billing" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Billing</h3>
                <p className="text-muted-foreground text-sm">
                  View your plan, payment method, and invoice history (demo
                  data).
                </p>
              </div>
              <Separator />

              <div className="grid max-w-3xl gap-6 lg:grid-cols-2">
                <div className="space-y-4 rounded-lg border p-4">
                  <div className="space-y-1">
                    <h4 className="text-sm font-medium">Current plan</h4>
                    <p className="text-muted-foreground text-xs">
                      Workspace subscription for offline-app-starter.
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-2xl font-semibold tracking-tight">
                        Pro
                      </p>
                      <p className="text-muted-foreground text-sm">
                        $29 / month · renews Oct 1, 2026
                      </p>
                    </div>
                    <Badge>Active</Badge>
                  </div>
                  <ul className="text-muted-foreground list-inside list-disc space-y-1 text-sm">
                    <li>Unlimited outlets and registers</li>
                    <li>Offline sync and desktop builds</li>
                    <li>Priority support</li>
                  </ul>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      onClick={() =>
                        toast.message("Upgrade is not available in demo")
                      }
                    >
                      Upgrade plan
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        toast.message("Manage plan is not available in demo")
                      }
                    >
                      Manage
                    </Button>
                  </div>
                </div>

                <div className="space-y-4 rounded-lg border p-4">
                  <div className="space-y-1">
                    <h4 className="text-sm font-medium">Payment method</h4>
                    <p className="text-muted-foreground text-xs">
                      Placeholder card on file for this demo workspace.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 rounded-lg border p-3">
                    <div className="bg-muted flex size-10 items-center justify-center rounded-md">
                      <CreditCardIcon className="text-muted-foreground size-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        Visa ending in 4242
                      </p>
                      <p className="text-muted-foreground text-sm">
                        Expires 12/28
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      toast.message("Payment method updates are demo-only")
                    }
                  >
                    Update payment method
                  </Button>
                </div>
              </div>

              <div className="max-w-3xl space-y-3">
                <div className="space-y-1">
                  <h4 className="text-sm font-medium">Invoices</h4>
                  <p className="text-muted-foreground text-xs">
                    Recent invoices for this workspace. Download is demo-only.
                  </p>
                </div>
                <div className="rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Invoice</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Amount</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {DEMO_INVOICES.map((invoice) => (
                        <TableRow key={invoice.id}>
                          <TableCell className="font-medium">
                            {invoice.id}
                          </TableCell>
                          <TableCell>{invoice.date}</TableCell>
                          <TableCell>{invoice.amount}</TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                invoice.status === "Paid"
                                  ? "secondary"
                                  : "outline"
                              }
                            >
                              {invoice.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                toast.message(`Download ${invoice.id} (demo)`)
                              }
                            >
                              Download
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </div>
          ) : null}

          {tab === "appearance" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">{t("settings.tab.appearance")}</h3>
                <p className="text-muted-foreground text-sm">
                  {lang === "id"
                    ? "Sesuaikan tampilan dan bahasa agar nyaman dipakai. Perubahan langsung berlaku."
                    : "Adjust the appearance, layout, and language to suit your preferences. Changes apply immediately."}
                </p>
              </div>
              <Separator />

              <div className="flex max-w-xl items-center justify-between gap-4 rounded-lg border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="ui-language">{t("shell.language")}</Label>
                  <p className="text-muted-foreground text-xs">{t("shell.languageHint")}</p>
                </div>
                <Select value={lang} onValueChange={(value) => setLang(value as "id" | "en")}>
                  <SelectTrigger id="ui-language" className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="id">Bahasa Indonesia</SelectItem>
                    <SelectItem value="en">English</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <AppearancePanel
                defaultInnerTab={
                  requestedTab === "display" ? "display" : "theme"
                }
                theme={<ThemeSettingsPanel />}
                display={
                  <div className="space-y-4">
                    <div className="space-y-1">
                      <p className="text-muted-foreground text-sm">
                        Turn items on or off to control what&apos;s displayed in
                        the app.
                      </p>
                    </div>

                    <div className="flex max-w-xl items-center justify-between gap-4 rounded-lg border p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="compact-sidebar">
                          Compact sidebar labels
                        </Label>
                        <p className="text-muted-foreground text-xs">
                          Preference stored locally for future layout options.
                        </p>
                      </div>
                      <Switch
                        id="compact-sidebar"
                        checked={settings.compactSidebar}
                        onCheckedChange={(checked) =>
                          updateSetting("compactSidebar", checked)
                        }
                      />
                    </div>

                    <Button type="button" onClick={persistPreferences}>
                      Update display
                    </Button>
                  </div>
                }
              />
            </div>
          ) : null}

          {tab === "company" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Company Profile</h3>
                <p className="text-muted-foreground text-sm">
                  Legal entity details and brand identity used across invoices,
                  documents, and the app. Stored in this browser only.
                </p>
              </div>
              <Separator />

              <CompanyPanel
                defaultInnerTab="branding"
                branding={
                  <div className="space-y-6">
                    <div className="space-y-1">
                      <p className="text-muted-foreground text-sm">
                        Set the app logo used in the sidebar, login screen, and
                        favicon. Changes are stored locally and can be reset
                        anytime.
                      </p>
                    </div>

                    <div className="flex max-w-xl flex-col gap-4 sm:flex-row sm:items-start">
                      <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-muted">
                        <AppLogo className="size-16" alt="Current app logo" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-3">
                        <div className="space-y-1">
                          <Label htmlFor="branding-logo">App logo</Label>
                          <p className="text-muted-foreground text-xs">
                            PNG, JPG, or WebP up to 2 MB.
                            {brandingSettings.logoDataUrl
                              ? " Using a custom upload."
                              : ` Using default (${DEFAULT_LOGO_SRC}).`}
                          </p>
                        </div>
                        <input
                          ref={logoInputRef}
                          id="branding-logo"
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                          className="sr-only"
                          onChange={(event) =>
                            void onLogoFileChange(event.target.files?.[0])
                          }
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => logoInputRef.current?.click()}
                          >
                            Upload logo
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={!brandingSettings.logoDataUrl}
                            onClick={resetLogoToDefault}
                          >
                            Reset to default
                          </Button>
                        </div>
                        <p className="text-muted-foreground text-xs">
                          Preview src:{" "}
                          <span className="font-mono">
                            {brandingSettings.logoDataUrl
                              ? "custom data URL"
                              : getLogoSrc(brandingSettings)}
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>
                }
                details={
                  <form className="space-y-6" onSubmit={persistCompanyProfile}>
                    <div className="space-y-1">
                      <p className="text-muted-foreground text-sm">
                        Legal entity details used across invoices and purchase
                        documents.
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="company-legal-name">Legal name</Label>
                      <Input
                        id="company-legal-name"
                        value={companyProfile.legalName}
                        onChange={(e) =>
                          updateCompanyField("legalName", e.target.value)
                        }
                        placeholder="Acme Trading PT"
                      />
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="company-trading-name">Trading name</Label>
                      <Input
                        id="company-trading-name"
                        value={companyProfile.tradingName}
                        onChange={(e) =>
                          updateCompanyField("tradingName", e.target.value)
                        }
                        placeholder="Acme"
                      />
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="company-tax-id">Tax ID / NPWP</Label>
                      <Input
                        id="company-tax-id"
                        value={companyProfile.taxId}
                        onChange={(e) =>
                          updateCompanyField("taxId", e.target.value)
                        }
                        placeholder="10.0.0.0-000.000"
                      />
                    </div>

                    <div className="grid max-w-xl gap-2 sm:grid-cols-2 sm:gap-4">
                      <div className="grid gap-2">
                        <Label htmlFor="company-email">Company email</Label>
                        <Input
                          id="company-email"
                          type="email"
                          value={companyProfile.email}
                          onChange={(e) =>
                            updateCompanyField("email", e.target.value)
                          }
                          placeholder="hello@acme.local"
                        />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor="company-phone">Phone</Label>
                        <Input
                          id="company-phone"
                          value={companyProfile.phone}
                          onChange={(e) =>
                            updateCompanyField("phone", e.target.value)
                          }
                          placeholder="+62 21 0000 0000"
                        />
                      </div>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="company-website">Website</Label>
                      <Input
                        id="company-website"
                        value={companyProfile.website}
                        onChange={(e) =>
                          updateCompanyField("website", e.target.value)
                        }
                        placeholder="https://acme.local"
                      />
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="company-address">Address</Label>
                      <Textarea
                        id="company-address"
                        value={companyProfile.address}
                        onChange={(e) =>
                          updateCompanyField("address", e.target.value)
                        }
                        placeholder="Street, city, postal code"
                        rows={3}
                      />
                    </div>

                    <Button type="submit">Save company profile</Button>
                  </form>
                }
              />
            </div>
          ) : null}

          {tab === "modules" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Modules</h3>
                <p className="text-muted-foreground text-sm">
                  Turn ERP modules on or off. The sidebar and smart search only
                  show enabled modules. Preferences are stored in this browser
                  as{" "}
                  <span className="font-mono text-xs">starter.erp.modules</span>
                  .
                </p>
              </div>
              <Separator />

              <div className="grid max-w-xl gap-3">
                {ERP_MODULES.map((mod) => {
                  const checked = erpModules[mod.id] !== false;
                  const itemCount = mod.items.length;
                  const realCount = mod.items.filter(
                    (item) => item.page === "real",
                  ).length;
                  return (
                    <div
                      key={mod.id}
                      className="flex items-start justify-between gap-4 rounded-lg border p-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <Label htmlFor={`erp-mod-${mod.id}`}>{mod.label}</Label>
                        <p className="text-muted-foreground text-xs">
                          {mod.description}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {itemCount} menus · {realCount} live ·{" "}
                          {itemCount - realCount} coming soon
                          {mod.alwaysOn ? " · always on" : null}
                        </p>
                      </div>
                      <Switch
                        id={`erp-mod-${mod.id}`}
                        checked={checked}
                        disabled={mod.alwaysOn}
                        onCheckedChange={(value) =>
                          toggleErpModule(mod.id, value)
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {tab === "users" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Users &amp; Roles</h3>
                <p className="text-muted-foreground text-sm">
                  Login accounts and roles (RBAC). People without system access
                  belong in the{" "}
                  <Link
                    to="/hr/employees"
                    className="text-foreground underline underline-offset-4"
                  >
                    Employee Directory
                  </Link>
                  , not here.
                </p>
              </div>
              <Separator />

              <UserManagementPanel />
            </div>
          ) : null}

          {tab === "approvals" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Approval Workflows</h3>
                <p className="text-muted-foreground text-sm">
                  Configure multi-step approval chains for purchases, expenses,
                  leave, and other documents. Pending requests live in the{" "}
                  <Link
                    to="/approval-inbox"
                    className="text-foreground underline underline-offset-4"
                  >
                    Approval
                  </Link>
                  .
                </p>
              </div>
              <Separator />
              <ApprovalWorkflowsPanel />
            </div>
          ) : null}

          {tab === "audit" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Audit Logs</h3>
                <p className="text-muted-foreground text-sm">
                  Review security events and change history across the workspace.
                </p>
              </div>
              <Separator />
              <AuditLogsPanel />
            </div>
          ) : null}

          {tab === "notifications" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">
                  Notification preferences
                </h3>
                <p className="text-muted-foreground text-sm">
                  Choose how you want to be notified. To read messages, open the
                  Notifications inbox. Preferences are stored in this browser.
                </p>
              </div>
              <Separator />

              <div className="grid max-w-xl gap-6">
                <div className="space-y-3">
                  <h4 className="text-sm font-medium">Email</h4>
                  <NotificationPrefRow
                    id="email-product"
                    label="Product updates"
                    description="New features, tips, and release notes."
                    checked={notificationPrefs.emailProduct}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("emailProduct", checked)
                    }
                  />
                  <NotificationPrefRow
                    id="email-security"
                    label="Security alerts"
                    description="Sign-in activity and password changes."
                    checked={notificationPrefs.emailSecurity}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("emailSecurity", checked)
                    }
                  />
                  <NotificationPrefRow
                    id="email-billing"
                    label="Billing notices"
                    description="Invoices, failed payments, and plan changes."
                    checked={notificationPrefs.emailBilling}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("emailBilling", checked)
                    }
                  />
                </div>

                <div className="space-y-3">
                  <h4 className="text-sm font-medium">Push</h4>
                  <NotificationPrefRow
                    id="push-enabled"
                    label="Push notifications"
                    description="Browser or device push when the app is in the background."
                    checked={notificationPrefs.pushEnabled}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("pushEnabled", checked)
                    }
                  />
                </div>

                <div className="space-y-3">
                  <h4 className="text-sm font-medium">In-app</h4>
                  <NotificationPrefRow
                    id="in-app-mentions"
                    label="Mentions"
                    description="When someone mentions you in tasks or comments."
                    checked={notificationPrefs.inAppMentions}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("inAppMentions", checked)
                    }
                  />
                  <NotificationPrefRow
                    id="in-app-updates"
                    label="Workspace updates"
                    description="Sync status, export ready, and system notices."
                    checked={notificationPrefs.inAppUpdates}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("inAppUpdates", checked)
                    }
                  />
                </div>
              </div>

              <Button type="button" onClick={persistNotificationPrefs}>
                Update preferences
              </Button>
            </div>
          ) : null}

          {tab === "tax-currency" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Tax &amp; Currency</h3>
                <p className="text-muted-foreground text-sm">
                  Sales tax and money formatting for Point of Sale and the rest
                  of the app.
                </p>
              </div>
              <Separator />

              <TaxCurrencyPanel
                defaultInnerTab={
                  requestedTab === "currency" ? "currency" : "tax"
                }
                tax={
                  <div className="space-y-6">
                    <div className="space-y-1">
                      <p className="text-muted-foreground text-sm">
                        Configure sales tax applied in Point of Sale carts and
                        checkout.
                      </p>
                    </div>

                    <div className="flex max-w-xl items-center justify-between gap-4 rounded-lg border p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="tax-enabled">Collect tax</Label>
                        <p className="text-muted-foreground text-xs">
                          When off, POS carts show no tax and totals equal
                          subtotal.
                        </p>
                      </div>
                      <Switch
                        id="tax-enabled"
                        checked={taxSettings.enabled}
                        onCheckedChange={(checked) =>
                          updateTaxSetting("enabled", checked)
                        }
                      />
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="tax-rate">Tax rate (%)</Label>
                      <Input
                        id="tax-rate"
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={100}
                        step={0.01}
                        disabled={!taxSettings.enabled}
                        value={taxSettings.ratePercent}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          updateTaxSetting(
                            "ratePercent",
                            Number.isFinite(next) ? next : 0,
                          );
                        }}
                      />
                      <p className="text-muted-foreground text-xs">
                        Percentage applied to the cart subtotal (0–100).
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="tax-label">Label</Label>
                      <Input
                        id="tax-label"
                        disabled={!taxSettings.enabled}
                        value={taxSettings.label}
                        onChange={(e) =>
                          updateTaxSetting("label", e.target.value)
                        }
                        placeholder="Tax"
                      />
                      <p className="text-muted-foreground text-xs">
                        Shown on the POS cart summary, e.g. Tax, Sales tax, or
                        VAT.
                      </p>
                    </div>

                    <Button type="button" onClick={persistTaxSettings}>
                      Update tax
                    </Button>
                  </div>
                }
                currency={
                  <div className="space-y-6">
                    <div className="space-y-1">
                      <p className="text-muted-foreground text-sm">
                        Choose how money amounts are formatted in Point of Sale
                        and elsewhere in the app.
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="currency-code">Currency</Label>
                      <Select
                        value={currencySettings.code}
                        onValueChange={(value) => {
                          const code = value as CurrencyCode;
                          setCurrencySettings((prev) => ({
                            code,
                            locale:
                              prev.locale === defaultLocaleForCode(prev.code)
                                ? defaultLocaleForCode(code)
                                : prev.locale,
                          }));
                        }}
                      >
                        <SelectTrigger id="currency-code" className="w-full">
                          <SelectValue placeholder="Select currency" />
                        </SelectTrigger>
                        <SelectContent>
                          {CURRENCY_OPTIONS.map((option) => (
                            <SelectItem key={option.code} value={option.code}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-muted-foreground text-xs">
                        ISO currency code used for prices, totals, and change
                        due.
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="currency-locale">Locale</Label>
                      <Select
                        value={currencySettings.locale}
                        onValueChange={(value) =>
                          updateCurrencySetting("locale", value)
                        }
                      >
                        <SelectTrigger id="currency-locale" className="w-full">
                          <SelectValue placeholder="Select locale" />
                        </SelectTrigger>
                        <SelectContent>
                          {CURRENCY_LOCALE_OPTIONS.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                          {!CURRENCY_LOCALE_OPTIONS.some(
                            (option) =>
                              option.value === currencySettings.locale,
                          ) ? (
                            <SelectItem value={currencySettings.locale}>
                              {currencySettings.locale}
                            </SelectItem>
                          ) : null}
                        </SelectContent>
                      </Select>
                      <p className="text-muted-foreground text-xs">
                        Controls number grouping and symbol placement. Defaults
                        follow the selected currency.
                      </p>
                    </div>

                    <div className="max-w-xl rounded-lg border p-3">
                      <p className="text-muted-foreground text-xs">Preview</p>
                      <p className="mt-1 text-lg font-medium tabular-nums">
                        {formatMoney(1234.56, currencySettings)}
                      </p>
                    </div>

                    <Button type="button" onClick={persistCurrencySettings}>
                      Update currency
                    </Button>
                  </div>
                }
              />
            </div>
          ) : null}

          {tab === "units" ? <UnitMasterSettingsPanel /> : null}

          {tab === "attendance-location" && hrEnabled ? (
            <AttendanceGeofenceSettingsPanel />
          ) : null}

          {tab === "license" ? <LicenseSettingsPanel /> : null}

          {tab === "pos-security" ? <PosSecuritySettingsPanel /> : null}

          {tab === "pos-exceptions" ? <PosExceptionsPanel /> : null}

          {tab === "lan" ? <LanRoleSettingsPanel /> : null}

          {tab === "printing" ? <PrintSettingsPanel /> : null}
        </div>
      </div>
    </div>
  );
}

function NotificationPrefRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
      <div className="space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-muted-foreground text-xs">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}
