import {
  BarChart3,
  Bell,
  Boxes,
  ClipboardList,
  Database,
  FileStack,
  FolderKanban,
  Layers,
  MessageSquare,
  Monitor,
  MonitorSmartphone,
  RefreshCw,
  ShoppingCart,
  Smartphone,
  Users,
} from "lucide-react"
import { DASHBOARD_URL } from "@/lib/site"

export { BRAND_NAME, DASHBOARD_LOGIN_URL, DASHBOARD_URL } from "@/lib/site"

export const PRODUCT_TAGLINE =
  "Offline-first starter for web dashboards, Tauri desktop, and Expo mobile."

export const PRODUCT_SUPPORT =
  "One monorepo for a Vite web dashboard, Tauri desktop, and Expo mobile — local SQLite as the source of truth, ElectricSQL when you sync."

export const pillars = [
  {
    icon: MonitorSmartphone,
    title: "Vite web dashboard",
    body: "shadcn UI, local SQLite, ready for Tauri wrap",
  },
  {
    icon: Monitor,
    title: "Tauri desktop",
    body: "Native windows from the same React app",
  },
  {
    icon: Smartphone,
    title: "Expo mobile",
    body: "iOS and Android with offline SQLite",
  },
] as const

export const platforms = [
  {
    eyebrow: "WEB + DESKTOP",
    title: "Dashboard that runs in the browser and as a desktop shell",
    body: "Ship a Vite React dashboard with shared UI, then wrap it in Tauri when you need a native window — one codebase, two surfaces.",
    href: DASHBOARD_URL,
    cta: "Open web app",
    icon: Monitor,
  },
  {
    eyebrow: "MOBILE",
    title: "Expo app with the same offline data model",
    body: "Carry core workflows to iOS and Android with expo-sqlite, aligned to the same schema your desktop and web clients already use.",
    href: "#capabilities",
    cta: "See capabilities",
    icon: Smartphone,
  },
] as const

export const syncBar = {
  icon: RefreshCw,
  title: "ElectricSQL sync",
  body: "Shapes into local SQLite when online; keep working when you are not.",
  href: "#about",
} as const

export type CapabilityCategory = "all" | "workspace" | "operations" | "foundation"

export const capabilities: {
  category: Exclude<CapabilityCategory, "all">
  icon: typeof ShoppingCart
  title: string
  body: string
}[] = [
  {
    category: "operations",
    icon: ShoppingCart,
    title: "Point of Sale",
    body: "Carts, tax, and checkout flows that work offline.",
  },
  {
    category: "workspace",
    icon: ClipboardList,
    title: "Tasks",
    body: "Boards and lists persisted in local SQLite.",
  },
  {
    category: "operations",
    icon: FileStack,
    title: "Files",
    body: "Browse and organize files without a network round-trip.",
  },
  {
    category: "operations",
    icon: MessageSquare,
    title: "Messages",
    body: "Inbox-style messaging for workspace communication.",
  },
  {
    category: "workspace",
    icon: FolderKanban,
    title: "Projects",
    body: "Project detail with tasks nested under each effort.",
  },
  {
    category: "workspace",
    icon: BarChart3,
    title: "Analytics",
    body: "Charts and summaries over local product data.",
  },
  {
    category: "operations",
    icon: Bell,
    title: "Notifications",
    body: "Alerts and reminders that stay on-device until sync.",
  },
  {
    category: "workspace",
    icon: Users,
    title: "Users",
    body: "Team directory and profile surfaces in the kit.",
  },
  {
    category: "foundation",
    icon: Database,
    title: "Local SQLite",
    body: "sql.js in the browser; native SQLite on desktop and mobile.",
  },
  {
    category: "foundation",
    icon: Layers,
    title: "Shared UI kit",
    body: "shadcn primitives shared across marketing and the app.",
  },
  {
    category: "foundation",
    icon: Boxes,
    title: "Monorepo ready",
    body: "pnpm workspaces and packages sized for growth.",
  },
  {
    category: "foundation",
    icon: RefreshCw,
    title: "Sync when ready",
    body: "Postgres + Electric when you need online reconciliation.",
  },
]

export const capabilityFilters: { id: CapabilityCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "workspace", label: "Workspace" },
  { id: "operations", label: "Operations" },
  { id: "foundation", label: "Foundation" },
]

export const aboutPoints = [
  {
    icon: Database,
    title: "Offline is the default",
    body: "Core flows read and write local SQLite — no network required to stay productive.",
  },
  {
    icon: MonitorSmartphone,
    title: "One product, three shells",
    body: "Web, Tauri desktop, and Expo mobile share UI patterns and data shape.",
  },
  {
    icon: Layers,
    title: "Shared design system",
    body: "Start from working screens and primitives instead of an empty scaffold.",
  },
  {
    icon: RefreshCw,
    title: "Sync on your terms",
    body: "Bring up ElectricSQL when you need multi-device reconciliation.",
  },
] as const

export const surfaces = [
  {
    title: "Field operations",
    body: "POS and task flows that keep working without signal.",
  },
  {
    title: "Desktop workstations",
    body: "Tauri shells for teams that live in a native window.",
  },
  {
    title: "Mobile crews",
    body: "Expo apps for capture, review, and follow-up on the go.",
  },
  {
    title: "Internal tools",
    body: "Dashboards, files, and messaging for ops teams.",
  },
  {
    title: "Offline retail",
    body: "Checkout and inventory-adjacent flows at the counter.",
  },
  {
    title: "Hybrid teams",
    body: "Same starter whether you ship web-first or native-first.",
  },
] as const

export const stackItems = [
  "Vite",
  "React",
  "Tauri 2",
  "Expo",
  "SQLite",
  "ElectricSQL",
  "shadcn/ui",
  "pnpm",
] as const

/** Studio-style process steps for Template 2 (kit workflow, not agency copy). */
export const workflowSteps = [
  {
    step: "01",
    title: "Clone & run",
    body: "Boot the Vite dashboard with local SQLite and explore working product surfaces immediately.",
  },
  {
    step: "02",
    title: "Wrap for desktop",
    body: "Package the same React app with Tauri when you need a native window and OS integration.",
  },
  {
    step: "03",
    title: "Extend to mobile",
    body: "Carry the data model to Expo — iOS and Android with offline SQLite aligned to the kit.",
  },
  {
    step: "04",
    title: "Sync when ready",
    body: "Add ElectricSQL and Postgres only when multi-device reconciliation becomes necessary.",
  },
] as const

export const studioPrinciples = [
  {
    title: "Build offline-first",
    body: "Ship a usable local product before you invest in connectivity assumptions.",
  },
  {
    title: "Validate on device",
    body: "Exercise the same flows on web, desktop, and mobile with shared data shape.",
  },
  {
    title: "Iterate with sync",
    body: "Layer ElectricSQL when real multi-device feedback demands it — not before.",
  },
] as const

export const kitStats = [
  { value: "3", label: "Client surfaces" },
  { value: "1", label: "Shared data model" },
  { value: "0", label: "Network required to start" },
] as const

export const faqs = [
  {
    question: "What platforms does the kit target?",
    answer:
      "A Vite React web dashboard, a Tauri 2 desktop shell from the same app, and an Expo mobile client with aligned offline SQLite.",
  },
  {
    question: "Do I need a backend to start?",
    answer:
      "No. Core flows run against local SQLite. Postgres and ElectricSQL are optional when you want online reconciliation.",
  },
  {
    question: "How do I open the dashboard?",
    answer:
      "Use the Open dashboard CTA. Point NEXT_PUBLIC_DASHBOARD_URL at your Vite app; login is at /login with any email and password in local demo mode.",
  },
  {
    question: "Is the UI shared across apps?",
    answer:
      "Yes. Marketing and the dashboard share shadcn primitives via the @starter/ui package in the monorepo.",
  },
  {
    question: "Can I use only web or only mobile?",
    answer:
      "Yes. Start with the surface you need; the monorepo is sized so you can grow into the others without a rewrite.",
  },
  {
    question: "What do I need to start?",
    answer:
      "Node, pnpm, and a clone of the monorepo. Run the web dashboard first — desktop and mobile shells plug into the same product surfaces.",
  },
  {
    question: "When should I add sync?",
    answer:
      "When multi-device reconciliation is a real requirement. Stay local until shared state across machines becomes part of the product story.",
  },
] as const

/** Template 2 pricing-style kit paths (not agency packages). */
export const kitPaths = [
  {
    name: "Local-first",
    description:
      "Ideal when you want a polished offline dashboard today — SQLite in the browser, shadcn UI, and room to wrap in Tauri later.",
    features: [
      "Vite + React dashboard",
      "Local SQLite (sql.js)",
      "Shared @starter/ui kit",
      "Demo auth that works offline",
    ],
    cta: "Open dashboard",
    featured: false,
  },
  {
    name: "Multi-surface",
    description:
      "Full-kit path across web, Tauri desktop, and Expo mobile with one data shape — sync only when you need it.",
    features: [
      "Web + Tauri + Expo shells",
      "Aligned offline schemas",
      "Working product modules",
      "ElectricSQL-ready path",
      "Monorepo workspace layout",
    ],
    cta: "Explore the kit",
    featured: true,
  },
] as const

/** Template 2 social proof — original kit-focused notes (not Studioix copy). */
export const builderNotes = [
  {
    name: "Maya R.",
    role: "Founder · field ops",
    quote:
      "We shipped a usable offline dashboard in days, then wrapped the same React UI in Tauri without a rewrite. Sync stayed optional until crews needed it.",
    initials: "MR",
    tone: "indigo" as const,
  },
  {
    name: "Jonah K.",
    role: "Indie hacker",
    quote:
      "The monorepo already had POS, tasks, and projects on local SQLite. I could validate flows on device instead of debating architecture slides.",
    initials: "JK",
    tone: "slate" as const,
  },
  {
    name: "Samira T.",
    role: "Product lead · retail",
    quote:
      "Expo and the web dashboard shared the same domain models. We demoed checkout offline on a tablet, then turned sync on when stores asked for it.",
    initials: "ST",
    tone: "teal" as const,
  },
  {
    name: "Leo V.",
    role: "Solo founder",
    quote:
      "I stopped waiting on API stubs. Local SQLite let me prove the workflow, and ElectricSQL stayed a later milestone instead of a blocker.",
    initials: "LV",
    tone: "amber" as const,
  },
] as const

export type FeaturedSurfaceTone =
  | "pos"
  | "tasks"
  | "projects"
  | "analytics"
  | "messages"
  | "sqlite"

export const featuredSurfaces: {
  title: string
  body: string
  tags: string[]
  year: string
  tone: FeaturedSurfaceTone
}[] = [
  {
    title: "Point of Sale",
    body: "Carts, tax, and checkout that keep working without a network round-trip.",
    tags: ["Operations", "Offline", "Web"],
    year: "Kit",
    tone: "pos",
  },
  {
    title: "Tasks",
    body: "Boards and lists persisted in local SQLite — ready for desktop wrap.",
    tags: ["Workspace", "SQLite", "Tauri"],
    year: "Kit",
    tone: "tasks",
  },
  {
    title: "Projects",
    body: "Project detail with nested tasks — same schema on Expo mobile.",
    tags: ["Workspace", "Expo", "Shared"],
    year: "Kit",
    tone: "projects",
  },
  {
    title: "Analytics",
    body: "Charts and summaries over local product data before you sync.",
    tags: ["Insights", "Local", "Web"],
    year: "Kit",
    tone: "analytics",
  },
  {
    title: "Messages",
    body: "Inbox-style messaging for workspace communication on-device.",
    tags: ["Operations", "Offline", "UI"],
    year: "Kit",
    tone: "messages",
  },
  {
    title: "Local SQLite",
    body: "sql.js in the browser; native SQLite on desktop and mobile shells.",
    tags: ["Foundation", "Data", "Sync-ready"],
    year: "Core",
    tone: "sqlite",
  },
]
