import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import {
  BellIcon,
  Building2Icon,
  CircleDollarSignIcon,
  FileTextIcon,
  PaletteIcon,
  UserCogIcon,
  UserIcon,
  WorkflowIcon,
  KeyRoundIcon,
  MapPinnedIcon,
  NetworkIcon,
  PrinterIcon,
  CloudUploadIcon,
  DatabaseBackupIcon,
  DownloadIcon,
  RulerIcon,
  FolderTreeIcon,
  GlobeIcon,
  LayoutGridIcon,
  ShieldCheckIcon,
  ShieldIcon,
  StoreIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { translateKnownLabel, useLanguage } from "@/lib/i18n";
import { canAccessSettingsTab } from "@/lib/access-control";
import { isBillingEnabled } from "@/lib/deployment-mode";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs";
import { Textarea } from "@starter/ui/textarea";
import {
  changeAuthPassword,
  findAuthAccountByEmail,
  updateAuthAccountProfile,
} from "@/lib/auth-accounts";
import { clearSession, getSession, setSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit-store";
import {
  clearBrandingLogo,
  DEFAULT_BRANDING_SETTINGS,
  DEFAULT_LOGO_SRC,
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
  COMPANY_PROFILE_EVENT,
  DEFAULT_COMPANY_PROFILE,
  loadCompanyProfile,
  saveCompanyProfile,
  type CompanyProfile,
} from "@/lib/company-info";
import { normalizeWhatsappNumber } from "@/lib/po-share";
import { isLanSlaveDevice, resolveLanDeviceRole } from "@/lib/lan-role-store";
import { isDesktopRuntime } from "@/lib/save-blob";
import { isTunnelPanelVisible } from "@/lib/tunnel-status";
import { CloudBillingPanel } from "@/components/licensing/cloud-billing-panel";
import { LicenseSettingsPanel } from "@/components/licensing/license-settings-panel";
import { ThemeSettingsPanel } from "@/components/theme-settings-panel";
import { UserManagementPanel } from "@/pages/team-page";
import { ApprovalWorkflowsPanel } from "@/components/approval-workflows-panel";
import { AuditLogsPanel } from "@/components/audit-logs-panel";
import { PrintSettingsPanel } from "@/components/print-settings-panel";
import { PosSecuritySettingsPanel } from "@/components/pos-security-settings-panel";
import { StorePolicySettingsPanel } from "@/components/store-policy-settings-panel";
import { PosExceptionsPanel } from "@/components/pos-exceptions-panel";
import { UnitMasterSettingsPanel } from "@/components/unit-master-settings-panel";
import { CategoryMasterSettingsPanel } from "@/components/category-master-settings-panel";
import { AttendanceGeofenceSettingsPanel } from "@/components/hr/attendance-geofence-settings-panel";
import { LanRoleSettingsPanel } from "@/components/lan-role-settings-panel";
import { OnlineAccessSettingsPanel } from "@/components/online-access-settings-panel";
import { ErpModulesSettingsPanel } from "@/components/erp-modules-settings-panel";
import { CloudPublishSettingsPanel } from "@/components/cloud-publish-settings-panel";
import { DbBackupPanel } from "@/components/db-backup-panel";
import { AppUpdateSettingsPanel } from "@/components/app-update-settings-panel";
import { PosPinSettings } from "@/components/pos-pin-settings";
import { OutletsSettingsPanel } from "@/components/outlets-settings-panel";
import { useIsErpModuleEnabled } from "@/hooks/use-enabled-erp-modules";
import { SearchableSelect } from "@/components/searchable-select"

const SETTINGS_KEY = "starter.app-settings";
const AVATAR_KEY = "starter.account-avatar";
const NOTIFICATIONS_KEY = "starter.notification-prefs";

type SettingsTab =
  | "profile"
  | "appearance"
  | "company"
  | "outlets"
  | "users"
  | "approvals"
  | "audit"
  | "notifications"
  | "tax-currency"
  | "license"
  | "store-policy"
  | "pos-security"
  | "pos-exceptions"
  | "units"
  | "catalog"
  | "modules"
  | "attendance-location"
  | "lan"
  | "online"
  | "cloud"
  | "backup"
  | "printing"
  | "updates";

/** Same order as NAV_GROUPS below (Personal → Company → System → This Device). */
const SETTINGS_TABS: SettingsTab[] = [
  "profile",
  "notifications",
  "appearance",
  "company",
  "outlets",
  "license",
  "tax-currency",
  "units",
  "catalog",
  "modules",
  "attendance-location",
  "users",
  "approvals",
  "audit",
  "store-policy",
  "pos-security",
  "pos-exceptions",
  "lan",
  "online",
  "cloud",
  "backup",
  "printing",
  "updates",
];

/** Retired tab ids from merged tabs — old bookmarks/links keep working. */
const SETTINGS_TAB_ALIASES: Record<string, SettingsTab> = {
  account: "profile",
  display: "appearance",
  branding: "company",
  tax: "tax-currency",
  billing: "license",
  currency: "tax-currency",
  "system-check": "backup",
};

type AppSettings = {
  emailNotifications: boolean;
  pushNotifications: boolean;
  compactSidebar: boolean;
  bio: string;
  urls: string[];
  language: string;
  timezone: string;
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
  compactSidebar: false,
  bio: "",
  urls: [""],
  language: "en",
  timezone: "Asia/Jakarta",
};

const TIMEZONE_OPTIONS = [
  { value: "Asia/Jakarta", label: "Jakarta (WIB)" },
  { value: "Asia/Singapore", label: "Singapore (SGT)" },
  { value: "Asia/Tokyo", label: "Tokyo (JST)" },
  { value: "America/Los_Angeles", label: "Los Angeles (PT)" },
  { value: "America/New_York", label: "New York (ET)" },
  { value: "Europe/London", label: "London (GMT/BST)" },
  { value: "UTC", label: "UTC" },
] as const;

const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  emailProduct: true,
  emailSecurity: true,
  emailBilling: true,
  pushEnabled: false,
  inAppMentions: true,
  inAppUpdates: true,
};

type SettingsNavItem = {
  id: SettingsTab;
  label: string;
  icon: ReactNode;
};

function buildSettingsNavGroups(billingEnabled: boolean): {
  label: string;
  items: SettingsNavItem[];
}[] {
  const licenseLabel = billingEnabled ? "Billing & License" : "License";
  return [
    {
      label: "Pribadi",
      items: [
        { id: "profile", label: "Profil & Akun", icon: <UserIcon /> },
        { id: "notifications", label: "Notifikasi", icon: <BellIcon /> },
        { id: "appearance", label: "Tampilan", icon: <PaletteIcon /> },
      ],
    },
    {
      label: "Perusahaan",
      items: [
        { id: "company", label: "Profil", icon: <Building2Icon /> },
        { id: "outlets", label: "Outlet", icon: <StoreIcon /> },
        { id: "license", label: licenseLabel, icon: <KeyRoundIcon /> },
        {
          id: "tax-currency",
          label: "Pajak & Mata Uang",
          icon: <CircleDollarSignIcon />,
        },
        { id: "units", label: "Satuan", icon: <RulerIcon /> },
        { id: "catalog", label: "Grup & Kategori", icon: <FolderTreeIcon /> },
        { id: "modules", label: "Modul", icon: <LayoutGridIcon /> },
        {
          id: "attendance-location",
          label: "Lokasi Absensi",
          icon: <MapPinnedIcon />,
        },
      ],
    },
    {
      label: "Sistem & Akses",
      items: [
        { id: "users", label: "Pengguna & Peran", icon: <UserCogIcon /> },
        { id: "approvals", label: "Alur Persetujuan", icon: <WorkflowIcon /> },
        { id: "audit", label: "Log Audit", icon: <FileTextIcon /> },
        { id: "store-policy", label: "Kebijakan & Keamanan Toko", icon: <ShieldIcon /> },
        { id: "pos-security", label: "Keamanan POS", icon: <ShieldCheckIcon /> },
        {
          id: "pos-exceptions",
          label: "Pengecualian POS",
          icon: <TriangleAlertIcon />,
        },
      ],
    },
    {
      label: "Perangkat Ini",
      items: [
        { id: "lan", label: "Peran LAN", icon: <NetworkIcon /> },
        { id: "online", label: "Akses Online", icon: <GlobeIcon /> },
        { id: "cloud", label: "Publikasi Cloud", icon: <CloudUploadIcon /> },
        { id: "backup", label: "Backup & Pemulihan", icon: <DatabaseBackupIcon /> },
        { id: "printing", label: "Pencetakan", icon: <PrinterIcon /> },
        { id: "updates", label: "Pembaruan aplikasi", icon: <DownloadIcon /> },
      ],
    },
  ];
}

function parseSettingsTab(value: string | null): SettingsTab | null {
  if (!value) return null;
  if (SETTINGS_TABS.includes(value as SettingsTab)) {
    return value as SettingsTab;
  }
  return SETTINGS_TAB_ALIASES[value] ?? null;
}

type ProfileInnerTab = "profile" | "account";
type AppearanceInnerTab = "theme" | "display";
type TaxCurrencyInnerTab = "tax" | "currency";

/**
 * Inner-tabs shell mirroring Users & Roles (team-page.tsx): a `line`
 * TabsList in a flex row, no count badges — these are form sections,
 * not row lists, so there is no meaningful count to show.
 */
/** Label sub-tab pengaturan dalam Bahasa Indonesia (UI default id). */
const INNER_TAB_LABELS_ID: Record<string, string> = {
  Profile: "Profil",
  Account: "Akun",
  Theme: "Tema",
  Display: "Tampilan",
  Tax: "Pajak",
  Currency: "Mata uang",
};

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
  const { lang } = useLanguage();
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
              {lang === "id" ? (INNER_TAB_LABELS_ID[trigger.label] ?? trigger.label) : trigger.label}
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
        { value: "profile", label: "Profil" },
        { value: "account", label: "Akun" },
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
        { value: "theme", label: "Tema" },
        { value: "display", label: "Tampilan" },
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
        { value: "tax", label: "Pajak" },
        { value: "currency", label: "Mata uang" },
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
  const navigate = useNavigate();
  const session = getSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const hrEnabled = useIsErpModuleEnabled("hr");
  // #84: Akses Online hanya di desktop PC master (disembunyikan di slave/browser).
  const onlineAccessVisible = isTunnelPanelVisible({
    desktop: isDesktopRuntime(),
    role: resolveLanDeviceRole(),
  });
  const billingEnabled = isBillingEnabled();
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
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile>(
    DEFAULT_COMPANY_PROFILE,
  );
  const logoInputRef = useRef<HTMLInputElement>(null);
  const storeConfigReadOnly = isLanSlaveDevice();

  useEffect(() => {
    setSettings(loadSettings());
    setNotificationPrefs(loadNotificationPrefs());
    setAvatarUrl(loadAvatarUrl());
    setTaxSettings(loadTaxSettings());
    setCurrencySettings(loadCurrencySettings());
    setBrandingSettings(loadBrandingSettings());
    setCompanyProfile(loadCompanyProfile());
    const current = getSession();
    if (current) {
      setName(current.name);
      setEmail(current.email);
    }
  }, []);

  // Slave: ikuti hydrate master untuk pajak / mata uang / profil (#58).
  useEffect(() => {
    const refreshTax = () => setTaxSettings(loadTaxSettings());
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings());
    const refreshCompany = () => setCompanyProfile(loadCompanyProfile());
    window.addEventListener("starter:tax-settings", refreshTax);
    window.addEventListener("starter:currency-settings", refreshCurrency);
    window.addEventListener(COMPANY_PROFILE_EVENT, refreshCompany);
    return () => {
      window.removeEventListener("starter:tax-settings", refreshTax);
      window.removeEventListener("starter:currency-settings", refreshCurrency);
      window.removeEventListener(COMPANY_PROFILE_EVENT, refreshCompany);
    };
  }, []);

  useEffect(() => {
    const next = parseSettingsTab(searchParams.get("tab"));
    if (next) setTab(next);
  }, [searchParams]);

  useEffect(() => {
    if (!onlineAccessVisible && tab === "online") {
      setTab("profile");
      setSearchParams({ tab: "profile" }, { replace: true });
    }
  }, [onlineAccessVisible, tab, setSearchParams]);

  useEffect(() => {
    if (!hrEnabled && tab === "attendance-location") {
      setTab("profile");
      setSearchParams({ tab: "profile" }, { replace: true });
    }
  }, [hrEnabled, tab, setSearchParams]);

  useEffect(() => {
    if (!canAccessSettingsTab(tab)) {
      setTab("profile");
      setSearchParams({ tab: "profile" }, { replace: true });
    }
  }, [tab, setSearchParams]);

  function selectTab(id: SettingsTab) {
    if (!canAccessSettingsTab(id)) return;
    setTab(id);
    setSearchParams({ tab: id }, { replace: true });
  }

  const visibleNavGroups = buildSettingsNavGroups(billingEnabled)
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (item.id === "attendance-location" && !hrEnabled) return false;
        if (item.id === "online" && !onlineAccessVisible) return false;
        return canAccessSettingsTab(item.id);
      }),
    }))
    .filter((group) => group.items.length > 0);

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
    toast.success(lang === "id" ? "Pengaturan disimpan" : "Settings saved");
  }

  function persistTaxSettings() {
    if (storeConfigReadOnly) {
      toast.error(
        lang === "id"
          ? "Pajak hanya bisa diubah dari PC master"
          : "Tax settings can only be changed on the master PC",
      );
      return;
    }
    const saved = saveTaxSettings(taxSettings);
    setTaxSettings(saved);
    toast.success(lang === "id" ? "Pengaturan pajak disimpan" : "Tax settings saved");
  }

  function persistCurrencySettings() {
    if (storeConfigReadOnly) {
      toast.error(
        lang === "id"
          ? "Mata uang hanya bisa diubah dari PC master"
          : "Currency settings can only be changed on the master PC",
      );
      return;
    }
    const saved = saveCurrencySettings(currencySettings);
    setCurrencySettings(saved);
    toast.success(lang === "id" ? "Pengaturan mata uang disimpan" : "Currency settings saved");
  }

  function updateCompanyField<K extends keyof CompanyProfile>(
    key: K,
    value: CompanyProfile[K],
  ) {
    if (storeConfigReadOnly) return;
    setCompanyProfile((prev) => ({ ...prev, [key]: value }));
  }

  function persistCompanyProfile(event: FormEvent) {
    event.preventDefault();
    if (storeConfigReadOnly) {
      toast.error(
        lang === "id"
          ? "Profil perusahaan hanya bisa diubah dari PC master"
          : "Company profile can only be changed on the master PC",
      );
      return;
    }
    if (companyProfile.ownerWhatsapp.trim()) {
      const wa = normalizeWhatsappNumber(companyProfile.ownerWhatsapp);
      if (!wa.ok) {
        toast.error(wa.error);
        return;
      }
    }
    saveCompanyProfile(companyProfile);
    toast.success(lang === "id" ? "Profil perusahaan disimpan" : "Company profile saved");
  }

  async function onLogoFileChange(file: File | undefined) {
    if (!file) return;
    try {
      const logoDataUrl = await readLogoFileAsDataUrl(file);
      const saved = saveBrandingSettings({ logoDataUrl });
      setBrandingSettings(saved);
      toast.success(lang === "id" ? "Logo diperbarui" : "Logo updated");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : lang === "id" ? "Gagal memperbarui logo" : "Could not update logo",
      );
    } finally {
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  }

  function resetLogoToDefault() {
    const saved = clearBrandingLogo();
    setBrandingSettings(saved);
    toast.success(lang === "id" ? "Logo dikembalikan ke bawaan" : "Logo reset to default");
  }

  function onSaveProfile(event: FormEvent) {
    event.preventDefault();
    const current = getSession();
    const previousEmail = (current?.email || email).trim();
    const nextEmail = (email.trim() || previousEmail).trim();
    const nextName = name.trim() || nextEmail.split("@")[0] || "User";
    if (!nextEmail) {
      toast.error(
        lang === "id"
          ? "Masuk lagi untuk memperbarui profil"
          : "Sign in again to update your profile",
      );
      return;
    }
    try {
      if (findAuthAccountByEmail(previousEmail) || findAuthAccountByEmail(nextEmail)) {
        updateAuthAccountProfile({
          email: nextEmail,
          previousEmail,
          name: nextName,
        });
      }
      setSession({
        name: nextName,
        email: nextEmail,
        role: current?.role,
      });
      localStorage.setItem(AVATAR_KEY, avatarUrl.trim());
      const nextSettings = {
        ...settings,
        language: lang === "id" ? "id" : settings.language,
      };
      setSettings(nextSettings);
      saveSettings(nextSettings);
      if (settings.language === "id" || settings.language === "en") {
        setLang(settings.language);
      }
      recordAudit({
        action: "update",
        module: "Settings",
        entity: `Profile ${nextEmail}`,
        details: `Updated profile for ${nextName}.`,
      });
      toast.success(lang === "id" ? "Profil diperbarui" : "Profile updated");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : lang === "id"
            ? "Gagal menyimpan profil"
            : "Could not save profile",
      );
    }
  }

  function onSaveAccount(event: FormEvent) {
    event.preventDefault();
    if (!email.trim()) {
      toast.error(lang === "id" ? "Email wajib diisi" : "Email is required");
      return;
    }
    const current = getSession();
    const previousEmail = (current?.email || "").trim();
    const nextEmail = email.trim();
    const nextName = (
      name.trim() ||
      current?.name ||
      nextEmail.split("@")[0] ||
      "User"
    ).trim();
    try {
      if (previousEmail && (findAuthAccountByEmail(previousEmail) || findAuthAccountByEmail(nextEmail))) {
        updateAuthAccountProfile({
          email: nextEmail,
          previousEmail: previousEmail || nextEmail,
          name: nextName,
        });
      }
      setSession({
        name: nextName,
        email: nextEmail,
        role: current?.role,
      });
      saveSettings(settings);
      recordAudit({
        action: "update",
        module: "Settings",
        entity: `Account ${nextEmail}`,
        details: `Updated account login identity.`,
      });
      toast.success(lang === "id" ? "Akun diperbarui" : "Account updated");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : lang === "id"
            ? "Gagal menyimpan akun"
            : "Could not save account",
      );
    }
  }

  async function onChangePassword(event: FormEvent) {
    event.preventDefault();
    if (!currentPassword || !newPassword) {
      toast.error(
        lang === "id"
          ? "Isi semua kolom kata sandi"
          : "Fill in all password fields",
      );
      return;
    }
    if (newPassword.length < 8) {
      toast.error(
        lang === "id"
          ? "Kata sandi baru minimal 8 karakter"
          : "New password must be at least 8 characters",
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error(
        lang === "id"
          ? "Konfirmasi kata sandi tidak cocok"
          : "New passwords do not match",
      );
      return;
    }
    const loginEmail = (getSession()?.email || email).trim();
    if (!loginEmail) {
      toast.error(
        lang === "id"
          ? "Tidak ada sesi login"
          : "No signed-in account",
      );
      return;
    }
    if (!findAuthAccountByEmail(loginEmail)) {
      toast.error(
        lang === "id"
          ? "Akun login lokal tidak ditemukan — buat ulang dari Pengaturan → Pengguna."
          : "Local login account not found — recreate it under Settings → Users.",
      );
      return;
    }
    try {
      await changeAuthPassword({
        email: loginEmail,
        currentPassword,
        newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      recordAudit({
        action: "update",
        module: "Settings",
        entity: `Account ${loginEmail}`,
        details: "Password changed.",
        metadata: { security: true },
      });
      toast.success(
        lang === "id" ? "Kata sandi diperbarui" : "Password updated",
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : lang === "id"
            ? "Gagal mengubah kata sandi"
            : "Could not change password",
      );
    }
  }

  function onSignOutThisDevice() {
    clearSession();
    recordAudit({
      action: "logout",
      module: "Settings",
      entity: email || "session",
      details: "Signed out from Settings.",
    });
    toast.success(lang === "id" ? "Anda telah keluar" : "Signed out");
    navigate("/login", { replace: true });
  }

  function persistNotificationPrefs() {
    saveNotificationPrefs(notificationPrefs);
    toast.success("Preferensi notifikasi disimpan");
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
            : "Manage account, company, access, and preferences for this device."}
        </p>
      </div>

      <Separator />

      {/* Desktop: tinggi baris = max(tinggi tab, konten) supaya semua tab terlihat
          tanpa scrollbar di kolom nav; sticky tetap menahan tab saat konten panjang. */}
      <div className="flex min-h-0 flex-1 flex-col gap-8 lg:min-h-full lg:flex-row lg:items-start lg:gap-12">
        <aside className="lg:sticky lg:top-4 lg:z-10 lg:w-52 lg:shrink-0 lg:self-start lg:overflow-visible">
          <nav
            aria-label="Pengaturan"
            className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:gap-0 lg:overflow-visible lg:overscroll-none lg:pb-0"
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
                    {item.id === "license"
                      ? billingEnabled
                        ? t("settings.tab.billing")
                        : t("settings.tab.license")
                      : (() => {
                          const key = `settings.tab.${item.id}`
                          const label = t(key)
                          return label === key ? item.label : label
                        })()}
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
                <h3 className="text-lg font-medium">{lang === "id" ? "Profil & Akun" : "Profile & Account"}</h3>
                <p className="text-muted-foreground text-sm">
                  {lang === "id" ? "Identitas, login, dan keamanan Anda — di satu tempat." : "Your identity, sign-in, and security — in one place."}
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
                        <Label htmlFor="profile-avatar">{lang === "id" ? "URL foto profil" : "Avatar URL"}</Label>
                        <Input
                          id="profile-avatar"
                          value={avatarUrl}
                          onChange={(e) => setAvatarUrl(e.target.value)}
                          placeholder="https://example.com/avatar.jpg"
                        />
                        <p className="text-muted-foreground text-xs">
                          {lang === "id" ? "Hanya tersimpan di perangkat ini." : "Stored in this browser only."}
                        </p>
                      </div>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="settings-name">{lang === "id" ? "Nama tampilan" : "Display name"}</Label>
                      <Input
                        id="settings-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={lang === "id" ? "Nama tampilan" : "Display name"}
                      />
                      <p className="text-muted-foreground text-sm">
                        {lang === "id" ? "Tampil di sidebar dan seluruh aplikasi. Boleh nama asli atau panggilan singkat." : "Shown in the sidebar and across the workspace. Can be your real name or a short handle."}
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="settings-bio">Bio</Label>
                      <Textarea
                        id="settings-bio"
                        value={settings.bio}
                        onChange={(e) => updateSetting("bio", e.target.value)}
                        placeholder={
                          lang === "id"
                            ? "Kasir utama · shift pagi"
                            : "Lead cashier · morning shift"
                        }
                        rows={4}
                      />
                      <p className="text-muted-foreground text-sm">
                        {lang === "id"
                          ? "Ringkas peran atau catatan pribadi (opsional)."
                          : "A short note about your role (optional)."}
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-3">
                      <div className="space-y-1">
                        <Label>{lang === "id" ? "Tautan" : "Links"}</Label>
                        <p className="text-muted-foreground text-sm">
                          {lang === "id" ? "Situs web atau media sosial yang bisa dibuka orang lain." : "Website, portfolio, or social profiles others can open."}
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
                        {lang === "id" ? "Tambah tautan" : "Add URL"}
                      </Button>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="profile-timezone">{lang === "id" ? "Zona waktu" : "Timezone"}</Label>
                      <SearchableSelect
                        id="profile-timezone"
                        value={settings.timezone}
                        onValueChange={(value) =>
                          updateSetting("timezone", value)
                        }
                        placeholder={lang === "id" ? "Pilih zona waktu" : "Select timezone"}
                        options={[
                          ...TIMEZONE_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
                          ...(!TIMEZONE_OPTIONS.some((option) => option.value === settings.timezone)
                            ? [{ value: settings.timezone, label: settings.timezone }]
                            : []),
                        ]}
                      />
                      <p className="text-muted-foreground text-xs">
                        {lang === "id" ? "Dipakai untuk waktu dan jadwal yang Anda lihat." : "Used for timestamps and schedules shown to you."}
                      </p>
                    </div>

                    <Button type="submit">{lang === "id" ? "Simpan profil" : "Update profile"}</Button>
                  </form>
                }
                account={
                  <div className="space-y-8">
                    <form className="space-y-6" onSubmit={onSaveAccount}>
                      <div className="space-y-1">
                        <p className="text-muted-foreground text-sm">
                          Identitas masuk, keamanan, perangkat, dan akses.
                        </p>
                      </div>

                      <div className="grid max-w-xl gap-2">
                        <Label htmlFor="account-email">Login email</Label>
                        <Input
                          id="account-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="nama@toko.local"
                        />
                        <p className="text-muted-foreground text-xs">
                          {lang === "id"
                            ? "Email login di perangkat ini (disimpan lokal + sinkron master bila online)."
                            : "Login email on this device (stored locally and synced to the master when online)."}
                        </p>
                      </div>

                      <Button type="submit">Perbarui akun</Button>
                    </form>

                    <form className="space-y-6" onSubmit={onChangePassword}>
                      <div className="space-y-1">
                        <h4 className="text-base font-medium">Kata sandi</h4>
                        <p className="text-muted-foreground text-sm">
                          {lang === "id"
                            ? "Ubah kata sandi akun login lokal (hash PBKDF2 di perangkat ini)."
                            : "Change the local login password (PBKDF2 hash on this device)."}
                        </p>
                      </div>
                      <Separator />

                      <div className="grid max-w-xl gap-2">
                        <Label htmlFor="account-current-password">
                          Kata sandi saat ini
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
                          Kata sandi baru
                        </Label>
                        <PasswordInput
                          id="account-new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          autoComplete="new-password"
                        />
                        <p className="text-muted-foreground text-xs">
                          {lang === "id"
                            ? "Minimal 8 karakter."
                            : "At least 8 characters."}
                        </p>
                      </div>
                      <div className="grid max-w-xl gap-2">
                        <Label htmlFor="account-confirm-password">
                          Konfirmasi kata sandi baru
                        </Label>
                        <PasswordInput
                          id="account-confirm-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          autoComplete="new-password"
                        />
                      </div>

                      <Button type="submit" variant="outline">
                        Perbarui kata sandi
                      </Button>
                    </form>

                    <Separator />
                    <PosPinSettings mode="self" />

                    <div className="space-y-6">
                      <div className="space-y-1">
                        <h4 className="text-base font-medium">
                          {lang === "id" ? "Sesi perangkat" : "Device session"}
                        </h4>
                        <p className="text-muted-foreground text-sm">
                          {lang === "id"
                            ? "Sesi aktif di browser / aplikasi desktop ini."
                            : "Active session on this browser or desktop app."}
                        </p>
                      </div>
                      <Separator />
                      <div className="max-w-xl space-y-2">
                        <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-medium">
                                {lang === "id"
                                  ? "Perangkat ini"
                                  : "This device"}
                              </p>
                              <Badge variant="secondary">
                                {lang === "id" ? "Aktif" : "Current"}
                              </Badge>
                            </div>
                            <p className="text-muted-foreground truncate text-xs">
                              {email || session?.email || "—"}
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={onSignOutThisDevice}
                          >
                            {lang === "id" ? "Keluar" : "Sign out"}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                }
              />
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
                        Aktifkan atau matikan item untuk mengatur apa yang ditampilkan di aplikasi.
                      </p>
                    </div>

                    <div className="flex max-w-xl items-center justify-between gap-4 rounded-lg border p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="compact-sidebar">
                          Compact sidebar labels
                        </Label>
                        <p className="text-muted-foreground text-xs">
                          Preferensi disimpan di perangkat ini.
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
                      Perbarui tampilan
                    </Button>
                  </div>
                }
              />
            </div>
          ) : null}

          {tab === "outlets" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Outlet</h3>
                <p className="text-muted-foreground text-sm">
                  Lokasi toko dan gudang. Dibatasi lisensi (satu outlet pada masa uji coba / paket satu outlet).
                </p>
              </div>
              <Separator />
              <OutletsSettingsPanel />
            </div>
          ) : null}

          {tab === "company" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">
                  {lang === "id" ? "Profil" : "Profile"}
                </h3>
                <p className="text-muted-foreground text-sm">
                  {lang === "id"
                    ? "Logo dan data badan usaha untuk struk, dokumen, dan tampilan aplikasi."
                    : "Logo and legal entity details used on receipts, documents, and the app."}
                </p>
                {storeConfigReadOnly ? (
                  <p className="text-muted-foreground rounded-lg border border-dashed p-3 text-sm">
                    Perangkat ini kasir (slave): nama/alamat toko mengikuti PC master.
                    Logo tetap bisa diatur per PC. Printer juga per perangkat.
                  </p>
                ) : null}
              </div>
              <Separator />

              <form className="space-y-8" onSubmit={persistCompanyProfile}>
                <div className="flex max-w-xl flex-col gap-4 sm:flex-row sm:items-start">
                  <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-muted">
                    <AppLogo className="size-16" alt="Logo aplikasi saat ini" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="space-y-1">
                      <Label htmlFor="branding-logo">
                        {lang === "id" ? "Logo aplikasi" : "App logo"}
                      </Label>
                      <p className="text-muted-foreground text-xs">
                        PNG, JPG, or WebP up to 2 MB.
                        {brandingSettings.logoDataUrl
                          ? lang === "id"
                            ? " Menggunakan unggahan kustom."
                            : " Using a custom upload."
                          : ` ${lang === "id" ? "Default" : "Using default"} (${DEFAULT_LOGO_SRC}).`}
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
                        {lang === "id" ? "Unggah logo" : "Upload logo"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={!brandingSettings.logoDataUrl}
                        onClick={resetLogoToDefault}
                      >
                        {lang === "id" ? "Reset default" : "Reset to default"}
                      </Button>
                    </div>
                  </div>
                </div>

                <Separator className="max-w-xl" />

                <div className="grid max-w-xl gap-2">
                  <Label htmlFor="company-legal-name">Nama resmi</Label>
                  <Input
                    id="company-legal-name"
                    value={companyProfile.legalName}
                    disabled={storeConfigReadOnly}
                    onChange={(e) =>
                      updateCompanyField("legalName", e.target.value)
                    }
                    placeholder="PT Toko Sejahtera"
                  />
                </div>

                <div className="grid max-w-xl gap-2">
                  <Label htmlFor="company-trading-name">Nama dagang</Label>
                  <Input
                    id="company-trading-name"
                    value={companyProfile.tradingName}
                    disabled={storeConfigReadOnly}
                    onChange={(e) =>
                      updateCompanyField("tradingName", e.target.value)
                    }
                    placeholder="Toko Sejahtera"
                  />
                </div>

                <div className="grid max-w-xl gap-2">
                  <Label htmlFor="company-tax-id">NPWP</Label>
                  <Input
                    id="company-tax-id"
                    value={companyProfile.taxId}
                    disabled={storeConfigReadOnly}
                    onChange={(e) =>
                      updateCompanyField("taxId", e.target.value)
                    }
                    placeholder="10.0.0.0-000.000"
                  />
                </div>

                <div className="grid max-w-xl gap-2 sm:grid-cols-2 sm:gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="company-email">Email perusahaan</Label>
                    <Input
                      id="company-email"
                      type="email"
                      value={companyProfile.email}
                      disabled={storeConfigReadOnly}
                      onChange={(e) =>
                        updateCompanyField("email", e.target.value)
                      }
                      placeholder="info@toko.local"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="company-phone">Telepon</Label>
                    <Input
                      id="company-phone"
                      value={companyProfile.phone}
                      disabled={storeConfigReadOnly}
                      onChange={(e) =>
                        updateCompanyField("phone", e.target.value)
                      }
                      placeholder="+62 21 0000 0000"
                    />
                  </div>
                </div>

                <div className="grid max-w-xl gap-2">
                  <Label htmlFor="company-owner-whatsapp">Nomor WhatsApp owner</Label>
                  <Input
                    id="company-owner-whatsapp"
                    inputMode="tel"
                    value={companyProfile.ownerWhatsapp}
                    disabled={storeConfigReadOnly}
                    onChange={(e) =>
                      updateCompanyField("ownerWhatsapp", e.target.value)
                    }
                    placeholder={companyProfile.phone || "0812 3456 7890"}
                  />
                  <p className="text-muted-foreground text-xs">
                    Tujuan pengiriman PO (PDF) dari staf ke owner. Kosong = memakai nomor telepon toko.
                    Format 08xx atau +62 diterima.
                  </p>
                </div>

                <div className="grid max-w-xl gap-2">
                  <Label htmlFor="company-website">Situs web</Label>
                  <Input
                    id="company-website"
                    value={companyProfile.website}
                    disabled={storeConfigReadOnly}
                    onChange={(e) =>
                      updateCompanyField("website", e.target.value)
                    }
                    placeholder="https://toko.example"
                  />
                </div>

                <div className="grid max-w-xl gap-2">
                  <Label htmlFor="company-address">Alamat</Label>
                  <Textarea
                    id="company-address"
                    value={companyProfile.address}
                    disabled={storeConfigReadOnly}
                    onChange={(e) =>
                      updateCompanyField("address", e.target.value)
                    }
                    placeholder="Jl. Contoh No. 1, Kota, 12345"
                    rows={3}
                  />
                </div>

                {!storeConfigReadOnly ? (
                  <Button type="submit">
                    {lang === "id" ? "Simpan profil" : "Save profile"}
                  </Button>
                ) : null}
              </form>
            </div>
          ) : null}

          {tab === "users" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Pengguna &amp; Peran</h3>
                <p className="text-muted-foreground text-sm">
                  Akun login dan peran (RBAC). Pengguna yang ditambahkan bisa langsung masuk dengan email dan kata sandi.
                </p>
              </div>
              <Separator />

              <PosPinSettings mode="admin" />
              <Separator />

              <UserManagementPanel />
            </div>
          ) : null}

          {tab === "approvals" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Alur Persetujuan</h3>
                <p className="text-muted-foreground text-sm">
                  Atur rantai persetujuan bertingkat untuk pembelian, biaya, dan penawaran penjualan. Permintaan yang menunggu ada di{" "}
                  <Link
                    to="/approval-inbox"
                    className="text-foreground underline underline-offset-4"
                  >
                    Approval inbox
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
                <h3 className="text-lg font-medium">{t("settings.tab.audit")}</h3>
                <p className="text-muted-foreground text-sm">
                  {lang === "id" ? "Tinjau kejadian keamanan dan riwayat perubahan di seluruh toko." : "Review security events and change history across the workspace."}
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
                  Preferensi notifikasi
                </h3>
                <p className="text-muted-foreground text-sm">
                  Pilih cara Anda ingin diberi tahu. Untuk membaca pesan, buka kotak masuk Notifikasi. Preferensi disimpan di perangkat ini.
                </p>
              </div>
              <Separator />

              <div className="grid max-w-xl gap-6">
                <div className="space-y-3">
                  <h4 className="text-sm font-medium">Email</h4>
                  <NotificationPrefRow
                    id="email-product"
                    label="Pembaruan produk"
                    description="Fitur baru, tips, dan catatan rilis."
                    checked={notificationPrefs.emailProduct}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("emailProduct", checked)
                    }
                  />
                  <NotificationPrefRow
                    id="email-security"
                    label="Peringatan keamanan"
                    description="Aktivitas masuk dan perubahan kata sandi."
                    checked={notificationPrefs.emailSecurity}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("emailSecurity", checked)
                    }
                  />
                  {billingEnabled ? (
                    <NotificationPrefRow
                      id="email-billing"
                      label="Pemberitahuan tagihan"
                      description="Tagihan, pembayaran gagal, dan perubahan paket."
                      checked={notificationPrefs.emailBilling}
                      onCheckedChange={(checked) =>
                        updateNotificationPref("emailBilling", checked)
                      }
                    />
                  ) : null}
                </div>

                <div className="space-y-3">
                  <h4 className="text-sm font-medium">Push</h4>
                  <NotificationPrefRow
                    id="push-enabled"
                    label="Notifikasi push"
                    description="Notifikasi push browser/perangkat saat aplikasi di latar belakang."
                    checked={notificationPrefs.pushEnabled}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("pushEnabled", checked)
                    }
                  />
                </div>

                <div className="space-y-3">
                  <h4 className="text-sm font-medium">Di aplikasi</h4>
                  <NotificationPrefRow
                    id="in-app-mentions"
                    label="Sebutan"
                    description="Saat seseorang menyebut Anda di tugas atau komentar."
                    checked={notificationPrefs.inAppMentions}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("inAppMentions", checked)
                    }
                  />
                  <NotificationPrefRow
                    id="in-app-updates"
                    label="Workspace updates"
                    description="Status sinkron, ekspor siap, dan pemberitahuan sistem."
                    checked={notificationPrefs.inAppUpdates}
                    onCheckedChange={(checked) =>
                      updateNotificationPref("inAppUpdates", checked)
                    }
                  />
                </div>
              </div>

              <Button type="button" onClick={persistNotificationPrefs}>
                Perbarui preferensi
              </Button>
            </div>
          ) : null}

          {tab === "tax-currency" ? (
            <div className="space-y-6">
              <div className="space-y-1">
                <h3 className="text-lg font-medium">Pajak &amp; Mata Uang</h3>
                <p className="text-muted-foreground text-sm">
                  PPN penjualan (POS) dan format uang. PPN pembelian diatur per dokumen
                  di Penerimaan Barang.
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
                        Atur PPN penjualan untuk keranjang dan pembayaran POS. Jenis
                        include/exclude/none untuk pembelian ada di form Penerimaan
                        Barang.
                      </p>
                      {storeConfigReadOnly ? (
                        <p className="text-muted-foreground rounded-lg border border-dashed p-3 text-sm">
                          Perangkat kasir: pajak mengikuti PC master (tidak bisa diubah di sini).
                        </p>
                      ) : null}
                    </div>

                    <div className="flex max-w-xl items-center justify-between gap-4 rounded-lg border p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="tax-enabled">Pungut pajak</Label>
                        <p className="text-muted-foreground text-xs">
                          Bila mati, keranjang POS tanpa pajak dan total sama dengan subtotal.
                        </p>
                      </div>
                      <Switch
                        id="tax-enabled"
                        checked={taxSettings.enabled}
                        disabled={storeConfigReadOnly}
                        onCheckedChange={(checked) =>
                          updateTaxSetting("enabled", checked)
                        }
                      />
                    </div>

                    <div className="flex max-w-xl items-center justify-between gap-4 rounded-lg border p-3">
                      <div className="space-y-0.5">
                        <Label htmlFor="tax-pkp">Toko berstatus PKP</Label>
                        <p className="text-muted-foreground text-xs">
                          Aktifkan hanya bila toko terdaftar sebagai Pengusaha Kena Pajak. PKP: PPN pembelian dicatat
                          sebagai PPN Masukan dan PPN penjualan sebagai PPN Keluaran. Non-PKP: PPN pembelian masuk ke
                          harga pokok persediaan. Berlaku untuk transaksi berikutnya.
                        </p>
                      </div>
                      <Switch
                        id="tax-pkp"
                        checked={taxSettings.pkp}
                        disabled={storeConfigReadOnly}
                        onCheckedChange={(checked) =>
                          updateTaxSetting("pkp", checked)
                        }
                      />
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="tax-rate">Tarif pajak (%)</Label>
                      <Input
                        id="tax-rate"
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={100}
                        step={0.01}
                        disabled={storeConfigReadOnly || !taxSettings.enabled}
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
                        Persentase dari subtotal keranjang (0–100).
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="tax-label">Label</Label>
                      <Input
                        id="tax-label"
                        disabled={storeConfigReadOnly || !taxSettings.enabled}
                        value={taxSettings.label}
                        onChange={(e) =>
                          updateTaxSetting("label", e.target.value)
                        }
                        placeholder="Pajak"
                      />
                      <p className="text-muted-foreground text-xs">
                        Tampil di ringkasan keranjang POS, mis. PPN atau Pajak.
                      </p>
                    </div>

                    {!storeConfigReadOnly ? (
                      <Button type="button" onClick={persistTaxSettings}>
                        Perbarui pajak
                      </Button>
                    ) : null}
                  </div>
                }
                currency={
                  <div className="space-y-6">
                    <div className="space-y-1">
                      <p className="text-muted-foreground text-sm">
                        Atur format nominal uang di Kasir (POS) dan bagian lain aplikasi.
                      </p>
                      {storeConfigReadOnly ? (
                        <p className="text-muted-foreground rounded-lg border border-dashed p-3 text-sm">
                          Perangkat kasir: mata uang mengikuti PC master (tidak bisa diubah di sini).
                        </p>
                      ) : null}
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="currency-code">Mata uang</Label>
                      <SearchableSelect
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
                        disabled={storeConfigReadOnly}
                        id="currency-code"
                        className="w-full"
                        placeholder="Pilih mata uang"
                        options={CURRENCY_OPTIONS.map((option) => ({ value: option.code, label: option.label }))}
                      />
                      <p className="text-muted-foreground text-xs">
                        Kode mata uang ISO untuk harga, total, dan kembalian.
                      </p>
                    </div>

                    <div className="grid max-w-xl gap-2">
                      <Label htmlFor="currency-locale">Lokal</Label>
                      <SearchableSelect
                        id="currency-locale"
                        value={currencySettings.locale}
                        disabled={storeConfigReadOnly}
                        onValueChange={(value) =>
                          updateCurrencySetting("locale", value)
                        }
                        placeholder="Pilih lokal"
                        options={[
                          ...CURRENCY_LOCALE_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
                          ...(!CURRENCY_LOCALE_OPTIONS.some((option) => option.value === currencySettings.locale)
                            ? [{ value: currencySettings.locale, label: currencySettings.locale }]
                            : []),
                        ]}
                      />
                      <p className="text-muted-foreground text-xs">
                        Mengatur pemisah ribuan dan posisi simbol. Bawaan mengikuti mata uang terpilih.
                      </p>
                    </div>

                    <div className="max-w-xl rounded-lg border p-3">
                      <p className="text-muted-foreground text-xs">Pratinjau</p>
                      <p className="mt-1 text-lg font-medium tabular-nums">
                        {formatMoney(1234.56, currencySettings)}
                      </p>
                    </div>

                    {!storeConfigReadOnly ? (
                      <Button type="button" onClick={persistCurrencySettings}>
                        Perbarui mata uang
                      </Button>
                    ) : null}
                  </div>
                }
              />
            </div>
          ) : null}

          {tab === "units" ? <UnitMasterSettingsPanel /> : null}
          {tab === "catalog" ? <CategoryMasterSettingsPanel /> : null}

          {tab === "modules" ? <ErpModulesSettingsPanel /> : null}

          {tab === "attendance-location" && hrEnabled ? (
            <AttendanceGeofenceSettingsPanel />
          ) : null}

          {tab === "license" ? (
            <div className="space-y-8">
              <LicenseSettingsPanel />
              {billingEnabled ? (
                <>
                  <Separator />
                  <CloudBillingPanel />
                </>
              ) : null}
            </div>
          ) : null}

          {tab === "store-policy" ? <StorePolicySettingsPanel /> : null}

          {tab === "pos-security" ? <PosSecuritySettingsPanel /> : null}

          {tab === "pos-exceptions" ? <PosExceptionsPanel /> : null}

          {tab === "lan" ? <LanRoleSettingsPanel /> : null}

          {tab === "online" ? (
            <OnlineAccessSettingsPanel onOpenLanTab={() => selectTab("lan")} />
          ) : null}

          {tab === "cloud" ? <CloudPublishSettingsPanel /> : null}
          {tab === "backup" ? <DbBackupPanel /> : null}

          {tab === "printing" ? <PrintSettingsPanel /> : null}
          {tab === "updates" ? <AppUpdateSettingsPanel /> : null}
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
