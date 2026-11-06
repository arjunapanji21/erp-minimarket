export const LEGACY_SOURCES = ["software-minimarket", "ipos5", "lunakeras-pack"] as const;
export type LegacySource = (typeof LEGACY_SOURCES)[number];
export type LegacyImportMode = "skip" | "update";

export type LegacyConversion = {
  unit: string;
  factorToBase: number;
  sellPrice?: number;
  barcode?: string;
};

export type LegacyItem = {
  sku: string;
  name: string;
  category: string;
  brand: string;
  unit: string;
  barcode: string;
  extraBarcodes: string[];
  conversions: LegacyConversion[];
  sellPrice: number;
  /** Tingkat harga selain harga jual dasar. */
  priceLevels: Record<string, number>;
  hpp: number;
  quantity: number;
  lowStock: number;
  archived: boolean;
  description: string;
};

export type LegacyParty = {
  code: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  address: string;
  taxId: string;
  contact: string;
};

export type LegacyMember = {
  code: string;
  name: string;
  phone: string;
  email: string;
  points: number;
};

export type LegacyDoc = {
  docNo: string;
  date: string;
  partyCode: string;
  partyName: string;
  cashierName: string;
  total: number;
  discount: number;
  tax: number;
  paid: number;
};

export type LegacyLine = {
  docNo: string;
  sku: string;
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  lineTotal: number;
  unitCost: number | null;
};

export type KantorOption = {
  code: string;
  name: string;
  stockQty: number;
  skuCount: number;
};

export type LegacyPreview = {
  source: LegacySource;
  fileName: string;
  fileBytes: number;
  items: number;
  vendors: number;
  customers: number;
  members: number;
  hppZero: number;
  emptyBarcode: number;
  sales: { docs: number; from: string | null; to: string | null; total: number };
  purchases: { docs: number; from: string | null; to: string | null; total: number };
  kantor: KantorOption[];
  /** Kosong = semua kantor (atau sumber tanpa cabang). */
  kantorSelection: string[];
  conflicts: { sku: number; barcode: number; samples: { sku: string[]; barcode: string[] } };
  warnings: string[];
  notes: string[];
};

export type LegacyIssue = { scope: string; message: string };

export type LegacyApplyResult = {
  ok: true;
  source: LegacySource;
  backupName: string;
  fileHash: string;
  importedAt: string;
  mode: LegacyImportMode;
  itemsCreated: number;
  itemsUpdated: number;
  itemsSkipped: number;
  vendorsCreated: number;
  vendorsUpdated: number;
  vendorsSkipped: number;
  customersCreated: number;
  customersUpdated: number;
  customersSkipped: number;
  membersCreated: number;
  membersUpdated: number;
  membersSkipped: number;
  hppUpdated: number;
  salesArchived: number;
  salesSkipped: number;
  purchasesArchived: number;
  purchasesSkipped: number;
  errorCount: number;
  errors: LegacyIssue[];
  errorReportPath: string | null;
  ms: number;
};
