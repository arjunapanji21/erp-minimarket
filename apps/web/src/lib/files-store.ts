import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
export const FILES_STORAGE_KEY = "starter.files"

export type FileKind =
  | "folder"
  | "document"
  | "image"
  | "pdf"
  | "spreadsheet"
  | "archive"
  | "other"

export type FileNode = {
  id: string
  name: string
  kind: FileKind
  parentId: string | null
  size: number
  modifiedAt: string
  mimeType?: string
}

export type FilesState = {
  nodes: FileNode[]
}

const ROOT_ID = null

export function createId(prefix = "f"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function daysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return d.toISOString()
}

export function createSeedNodes(): FileNode[]  {
  if (isSeedBlank()) return []
  const documentsId = "folder_documents"
  const imagesId = "folder_images"
  const projectsId = "folder_projects"
  const archiveId = "folder_archive"
  const briefingsId = "folder_briefings"

  return [
    {
      id: documentsId,
      name: "Documents",
      kind: "folder",
      parentId: ROOT_ID,
      size: 0,
      modifiedAt: daysAgo(1),
    },
    {
      id: imagesId,
      name: "Images",
      kind: "folder",
      parentId: ROOT_ID,
      size: 0,
      modifiedAt: daysAgo(2),
    },
    {
      id: projectsId,
      name: "Projects",
      kind: "folder",
      parentId: ROOT_ID,
      size: 0,
      modifiedAt: daysAgo(3),
    },
    {
      id: archiveId,
      name: "Archive",
      kind: "folder",
      parentId: ROOT_ID,
      size: 0,
      modifiedAt: daysAgo(14),
    },
    {
      id: briefingsId,
      name: "Briefings",
      kind: "folder",
      parentId: documentsId,
      size: 0,
      modifiedAt: daysAgo(4),
    },
    {
      id: "file_q3_notes",
      name: "Q3 Planning Notes.docx",
      kind: "document",
      parentId: documentsId,
      size: 48_120,
      modifiedAt: daysAgo(1),
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    },
    {
      id: "file_team_handbook",
      name: "Team Handbook.pdf",
      kind: "pdf",
      parentId: documentsId,
      size: 892_400,
      modifiedAt: daysAgo(5),
      mimeType: "application/pdf",
    },
    {
      id: "file_budget",
      name: "Budget Overview.xlsx",
      kind: "spreadsheet",
      parentId: documentsId,
      size: 126_880,
      modifiedAt: daysAgo(2),
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
    {
      id: "file_kickoff",
      name: "Kickoff Agenda.docx",
      kind: "document",
      parentId: briefingsId,
      size: 22_400,
      modifiedAt: daysAgo(6),
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    },
    {
      id: "file_hero",
      name: "hero-banner.png",
      kind: "image",
      parentId: imagesId,
      size: 1_842_000,
      modifiedAt: daysAgo(3),
      mimeType: "image/png",
    },
    {
      id: "file_product",
      name: "product-shot.jpg",
      kind: "image",
      parentId: imagesId,
      size: 2_104_500,
      modifiedAt: daysAgo(4),
      mimeType: "image/jpeg",
    },
    {
      id: "file_logo",
      name: "logo-mark.svg",
      kind: "image",
      parentId: imagesId,
      size: 8_240,
      modifiedAt: daysAgo(10),
      mimeType: "image/svg+xml",
    },
    {
      id: "file_roadmap",
      name: "Roadmap 2026.pdf",
      kind: "pdf",
      parentId: projectsId,
      size: 540_220,
      modifiedAt: daysAgo(7),
      mimeType: "application/pdf",
    },
    {
      id: "file_spec",
      name: "API Spec Draft.docx",
      kind: "document",
      parentId: projectsId,
      size: 95_600,
      modifiedAt: daysAgo(2),
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    },
    {
      id: "file_metrics",
      name: "Launch Metrics.xlsx",
      kind: "spreadsheet",
      parentId: projectsId,
      size: 74_300,
      modifiedAt: daysAgo(1),
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
    {
      id: "file_old_deck",
      name: "Legacy Pitch Deck.pdf",
      kind: "pdf",
      parentId: archiveId,
      size: 3_210_000,
      modifiedAt: daysAgo(120),
      mimeType: "application/pdf",
    },
    {
      id: "file_backup",
      name: "exports-2024.zip",
      kind: "archive",
      parentId: archiveId,
      size: 12_450_000,
      modifiedAt: daysAgo(90),
      mimeType: "application/zip",
    },
  ]
}

function isValidNode(value: unknown): value is FileNode {
  if (!value || typeof value !== "object") return false
  const node = value as Record<string, unknown>
  return (
    typeof node.id === "string" &&
    typeof node.name === "string" &&
    typeof node.kind === "string" &&
    (node.parentId === null || typeof node.parentId === "string") &&
    typeof node.size === "number" &&
    typeof node.modifiedAt === "string"
  )
}

export function loadFilesState(): FilesState {
  try {
    const raw = localStorage.getItem(FILES_STORAGE_KEY)
    if (!raw) return { nodes: isSeedBlank() ? [] : createSeedNodes() }
    const parsed = JSON.parse(raw) as { nodes?: unknown }
    if (!parsed || !Array.isArray(parsed.nodes)) {
      return { nodes: isSeedBlank() ? [] : createSeedNodes() }
    }
    const nodes = parsed.nodes.filter(isValidNode)
    if (nodes.length === 0) return { nodes: isSeedBlank() ? [] : createSeedNodes() }
    return { nodes }
  } catch {
    return { nodes: isSeedBlank() ? [] : createSeedNodes() }
  }
}

export function persistFilesState(state: FilesState) {
  localStorage.setItem(FILES_STORAGE_KEY, JSON.stringify(state))
  syncStorageKeyToNest(FILES_STORAGE_KEY, state)
}

export function getChildren(
  nodes: FileNode[],
  parentId: string | null,
): FileNode[] {
  return nodes
    .filter((node) => node.parentId === parentId)
    .sort((a, b) => {
      if (a.kind === "folder" && b.kind !== "folder") return -1
      if (a.kind !== "folder" && b.kind === "folder") return 1
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    })
}

export function getNodeById(
  nodes: FileNode[],
  id: string | null,
): FileNode | undefined {
  if (!id) return undefined
  return nodes.find((node) => node.id === id)
}

export function getBreadcrumbTrail(
  nodes: FileNode[],
  folderId: string | null,
): FileNode[] {
  const trail: FileNode[] = []
  let current = folderId
  while (current) {
    const node = getNodeById(nodes, current)
    if (!node || node.kind !== "folder") break
    trail.unshift(node)
    current = node.parentId
  }
  return trail
}

export function getDescendantIds(
  nodes: FileNode[],
  folderId: string,
): Set<string> {
  const ids = new Set<string>()
  const stack = [folderId]
  while (stack.length > 0) {
    const id = stack.pop()!
    for (const child of nodes) {
      if (child.parentId === id) {
        ids.add(child.id)
        if (child.kind === "folder") stack.push(child.id)
      }
    }
  }
  return ids
}

export function canMoveTo(
  nodes: FileNode[],
  itemIds: string[],
  targetFolderId: string | null,
): boolean {
  const blocked = new Set(itemIds)
  for (const id of itemIds) {
    const node = getNodeById(nodes, id)
    if (!node) return false
    if (node.parentId === targetFolderId) return false
    if (node.kind === "folder") {
      const descendants = getDescendantIds(nodes, id)
      descendants.forEach((d) => blocked.add(d))
    }
  }
  if (targetFolderId && blocked.has(targetFolderId)) return false
  if (targetFolderId) {
    const target = getNodeById(nodes, targetFolderId)
    if (!target || target.kind !== "folder") return false
  }
  return true
}

export function moveNodes(
  nodes: FileNode[],
  itemIds: string[],
  targetFolderId: string | null,
): FileNode[] {
  if (!canMoveTo(nodes, itemIds, targetFolderId)) return nodes
  const idSet = new Set(itemIds)
  const now = new Date().toISOString()
  return nodes.map((node) =>
    idSet.has(node.id)
      ? { ...node, parentId: targetFolderId, modifiedAt: now }
      : node,
  )
}

export function deleteNodes(nodes: FileNode[], itemIds: string[]): FileNode[] {
  const remove = new Set(itemIds)
  for (const id of itemIds) {
    const node = getNodeById(nodes, id)
    if (node?.kind === "folder") {
      getDescendantIds(nodes, id).forEach((d) => remove.add(d))
    }
  }
  return nodes.filter((node) => !remove.has(node.id))
}

export function renameNode(
  nodes: FileNode[],
  id: string,
  name: string,
): FileNode[] {
  const trimmed = name.trim()
  if (!trimmed) return nodes
  const now = new Date().toISOString()
  return nodes.map((node) =>
    node.id === id ? { ...node, name: trimmed, modifiedAt: now } : node,
  )
}

export function createFolder(
  nodes: FileNode[],
  parentId: string | null,
  name: string,
): FileNode[] {
  const trimmed = name.trim() || "Untitled folder"
  return [
    ...nodes,
    {
      id: createId("folder"),
      name: trimmed,
      kind: "folder",
      parentId,
      size: 0,
      modifiedAt: new Date().toISOString(),
    },
  ]
}

export function kindFromMimeAndName(
  mimeType: string,
  name: string,
): FileKind {
  const lower = name.toLowerCase()
  if (mimeType.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(lower))
    return "image"
  if (mimeType === "application/pdf" || lower.endsWith(".pdf")) return "pdf"
  if (
    mimeType.includes("spreadsheet") ||
    mimeType.includes("excel") ||
    /\.(xlsx?|csv)$/i.test(lower)
  )
    return "spreadsheet"
  if (
    mimeType.includes("zip") ||
    mimeType.includes("compressed") ||
    /\.(zip|rar|7z|tar|gz)$/i.test(lower)
  )
    return "archive"
  if (
    mimeType.includes("document") ||
    mimeType.includes("msword") ||
    mimeType.includes("text") ||
    /\.(docx?|txt|md|rtf)$/i.test(lower)
  )
    return "document"
  return "other"
}

export function createFileFromUpload(
  parentId: string | null,
  file: File,
): FileNode {
  return {
    id: createId("file"),
    name: file.name,
    kind: kindFromMimeAndName(file.type, file.name),
    parentId,
    size: file.size,
    modifiedAt: new Date().toISOString(),
    mimeType: file.type || undefined,
  }
}

export function addDemoUpload(
  nodes: FileNode[],
  parentId: string | null,
  files: FileList | File[],
): FileNode[] {
  const list = Array.from(files)
  if (list.length === 0) return nodes
  return [...nodes, ...list.map((file) => createFileFromUpload(parentId, file))]
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "—"
  const units = ["B", "KB", "MB", "GB"]
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

export function formatModified(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

export function kindLabel(kind: FileKind): string {
  switch (kind) {
    case "folder":
      return "Folder"
    case "document":
      return "Document"
    case "image":
      return "Image"
    case "pdf":
      return "PDF"
    case "spreadsheet":
      return "Spreadsheet"
    case "archive":
      return "Archive"
    default:
      return "File"
  }
}
