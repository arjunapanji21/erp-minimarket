"use client"

import * as React from "react"
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import {
  ChevronRightIcon,
  DownloadIcon,
  FileArchiveIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  Grid2X2Icon,
  LayoutListIcon,
  MoreHorizontalIcon,
  MoveIcon,
  PanelLeftIcon,
  PencilIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@starter/ui/breadcrumb"
import { Button } from "@starter/ui/button"
import { Checkbox } from "@starter/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { ScrollArea } from "@starter/ui/scroll-area"
import { Separator } from "@starter/ui/separator"
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog"
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@starter/ui/toggle-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@starter/ui/tooltip"
import {
  addDemoUpload,
  canMoveTo,
  createFolder,
  deleteNodes,
  FILES_STORAGE_KEY,
  formatBytes,
  formatModified,
  getBreadcrumbTrail,
  getChildren,
  getNodeById,
  kindLabel,
  loadFilesState,
  moveNodes,
  persistFilesState,
  renameNode,
  type FileKind,
  type FileNode,
} from "@/lib/files-store"
import { cn } from "@/lib/utils"

type ViewMode = "grid" | "list"

const ROOT_DROP_ID = "drop:root"

/**
 * Unique droppable ids — tree (desktop/mobile) and grid/list can all target
 * the same folder without colliding.
 */
function dropIdFor(
  folderId: string | null,
  surface: "tree-desktop" | "tree-mobile" | "item" = "item",
) {
  if (folderId === null) return `${surface}:${ROOT_DROP_ID}`
  return `${surface}-drop:${folderId}`
}

function parseDropId(
  id: string | number | null | undefined,
): string | null | undefined {
  if (id == null) return undefined
  const value = String(id)
  if (value.endsWith(`:${ROOT_DROP_ID}`) || value === ROOT_DROP_ID) return null
  const match = value.match(/^(?:tree-desktop|tree-mobile|item)-drop:(.+)$/)
  return match?.[1]
}

function FileTypeIcon({
  kind,
  className,
}: {
  kind: FileKind
  className?: string
}) {
  const props = { className: cn("size-4 shrink-0", className) }
  switch (kind) {
    case "folder":
      return <FolderIcon {...props} />
    case "image":
      return <FileImageIcon {...props} />
    case "pdf":
      return <FileTextIcon {...props} />
    case "spreadsheet":
      return <FileSpreadsheetIcon {...props} />
    case "archive":
      return <FileArchiveIcon {...props} />
    case "document":
      return <FileTextIcon {...props} />
    default:
      return <FileIcon {...props} />
  }
}

function kindAccent(kind: FileKind) {
  switch (kind) {
    case "folder":
      return "bg-primary/15 text-primary"
    case "image":
      return "bg-sky-500/15 text-sky-700 dark:text-sky-300"
    case "pdf":
      return "bg-rose-500/15 text-rose-700 dark:text-rose-300"
    case "spreadsheet":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
    case "archive":
      return "bg-violet-500/15 text-violet-700 dark:text-violet-300"
    default:
      return "bg-muted text-muted-foreground"
  }
}

function FolderTreeItem({
  node,
  nodes,
  currentFolderId,
  depth,
  onNavigate,
  expanded,
  onToggle,
  treeSurface,
}: {
  node: FileNode
  nodes: FileNode[]
  currentFolderId: string | null
  depth: number
  onNavigate: (id: string | null) => void
  expanded: Set<string>
  onToggle: (id: string) => void
  treeSurface: "tree-desktop" | "tree-mobile"
}) {
  const children = getChildren(nodes, node.id).filter((n) => n.kind === "folder")
  const isExpanded = expanded.has(node.id)
  const isActive = currentFolderId === node.id
  const { setNodeRef, isOver } = useDroppable({
    id: dropIdFor(node.id, treeSurface),
    data: { folderId: node.id },
  })

  return (
    <div>
      <div
        ref={setNodeRef}
        className={cn(
          "group flex items-center gap-0.5 rounded-md pr-1 transition-colors",
          isActive && "bg-accent text-accent-foreground",
          isOver && "bg-primary/10 ring-1 ring-primary/30",
        )}
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
      >
        <button
          type="button"
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted",
            children.length === 0 && "invisible",
          )}
          aria-label={isExpanded ? "Collapse" : "Expand"}
          onClick={() => onToggle(node.id)}
        >
          <ChevronRightIcon
            className={cn(
              "size-3.5 transition-transform",
              isExpanded && "rotate-90",
            )}
          />
        </button>
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-sm text-foreground hover:bg-muted"
          onClick={() => onNavigate(node.id)}
        >
          {isActive || isExpanded ? (
            <FolderOpenIcon className="size-4 shrink-0 text-primary" />
          ) : (
            <FolderIcon className="size-4 shrink-0 text-primary/80" />
          )}
          <span className="truncate text-foreground">{node.name}</span>
        </button>
      </div>
      {isExpanded
        ? children.map((child) => (
            <FolderTreeItem
              key={child.id}
              node={child}
              nodes={nodes}
              currentFolderId={currentFolderId}
              depth={depth + 1}
              onNavigate={onNavigate}
              expanded={expanded}
              onToggle={onToggle}
              treeSurface={treeSurface}
            />
          ))
        : null}
    </div>
  )
}

function FolderSidebar({
  nodes,
  currentFolderId,
  onNavigate,
  className,
  treeSurface,
}: {
  nodes: FileNode[]
  currentFolderId: string | null
  onNavigate: (id: string | null) => void
  className?: string
  treeSurface: "tree-desktop" | "tree-mobile"
}) {
  const rootFolders = getChildren(nodes, null).filter((n) => n.kind === "folder")
  const [expanded, setExpanded] = React.useState<Set<string>>(() => {
    const initial = new Set<string>()
    rootFolders.forEach((f) => initial.add(f.id))
    return initial
  })

  const { setNodeRef, isOver } = useDroppable({
    id: dropIdFor(null, treeSurface),
    data: { folderId: null },
  })

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  React.useEffect(() => {
    if (!currentFolderId) return
    const trail = getBreadcrumbTrail(nodes, currentFolderId)
    setExpanded((prev) => {
      const next = new Set(prev)
      trail.forEach((n) => next.add(n.id))
      return next
    })
  }, [currentFolderId, nodes])

  return (
    <div className={cn("flex h-full min-h-0 flex-col", className)}>
      <div className="flex items-center justify-between px-3 py-2.5">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Folders
        </p>
      </div>
      <ScrollArea className="min-h-0 flex-1 px-2 pb-3">
        <button
          ref={setNodeRef}
          type="button"
          className={cn(
            "mb-1 flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors",
            currentFolderId === null
              ? "bg-accent text-accent-foreground"
              : "hover:bg-muted",
            isOver && "bg-primary/10 ring-1 ring-primary/30",
          )}
          onClick={() => onNavigate(null)}
        >
          <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="text-foreground">All files</span>
        </button>
        {rootFolders.map((folder) => (
          <FolderTreeItem
            key={folder.id}
            node={folder}
            nodes={nodes}
            currentFolderId={currentFolderId}
            depth={0}
            onNavigate={onNavigate}
            expanded={expanded}
            onToggle={toggle}
            treeSurface={treeSurface}
          />
        ))}
      </ScrollArea>
    </div>
  )
}

function DraggableFileItem({
  node,
  selected,
  view,
  onToggleSelect,
  onOpen,
  onPreview,
  onRename,
  onDelete,
  dragDisabled,
}: {
  node: FileNode
  selected: boolean
  view: ViewMode
  onToggleSelect: (id: string, checked: boolean) => void
  onOpen: (node: FileNode) => void
  onPreview: (node: FileNode) => void
  onRename: (node: FileNode) => void
  onDelete: (node: FileNode) => void
  dragDisabled?: boolean
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: node.id,
    data: { node },
    disabled: dragDisabled,
  })

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: node.kind === "folder" ? dropIdFor(node.id, "item") : `item:${node.id}`,
    data: node.kind === "folder" ? { folderId: node.id } : undefined,
    disabled: node.kind !== "folder",
  })

  function mergeRefs(el: HTMLElement | null) {
    setNodeRef(el)
    if (node.kind === "folder") setDropRef(el)
  }

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-8 shrink-0 opacity-100 sm:opacity-0 sm:group-hover/item:opacity-100 sm:group-focus-within/item:opacity-100"
          aria-label={`Actions for ${node.name}`}
          onClick={(e) => e.stopPropagation()}
        >
          <MoreHorizontalIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {node.kind === "folder" ? (
          <DropdownMenuItem onClick={() => onOpen(node)}>Open</DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => onPreview(node)}>
            Preview
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => onRename(node)}>
          <PencilIcon className="size-4" />
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() =>
            toast.message(`Download started for “${node.name}” (demo)`)
          }
        >
          <DownloadIcon className="size-4" />
          Download
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => onDelete(node)}>
          <Trash2Icon className="size-4" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  function handleActivate() {
    if (node.kind === "folder") onOpen(node)
    else onPreview(node)
  }

  if (view === "grid") {
    return (
      <div
        ref={mergeRefs}
        {...listeners}
        {...attributes}
        role="button"
        tabIndex={0}
        aria-label={`${node.name}${node.kind === "folder" ? " folder" : ""}`}
        className={cn(
          "group/item relative flex cursor-grab flex-col rounded-xl border bg-card/40 p-3 transition-colors touch-manipulation active:cursor-grabbing",
          "hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          selected && "border-primary/40 bg-primary/5",
          isDragging && "opacity-40",
          isOver && node.kind === "folder" && "border-primary bg-primary/10",
        )}
        onClick={handleActivate}
        onDoubleClick={() => onOpen(node)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            handleActivate()
          }
        }}
      >
        <div className="mb-2 flex items-start justify-between gap-2">
          <Checkbox
            checked={selected}
            onCheckedChange={(v) => onToggleSelect(node.id, v === true)}
            aria-label={`Select ${node.name}`}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {menu}
          </div>
        </div>
        <div className="flex flex-1 flex-col items-start gap-3 text-left">
          <div
            className={cn(
              "flex size-12 items-center justify-center rounded-xl",
              kindAccent(node.kind),
            )}
          >
            <FileTypeIcon kind={node.kind} className="size-6" />
          </div>
          <div className="min-w-0 w-full space-y-0.5">
            <p className="truncate text-sm font-medium">{node.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {node.kind === "folder"
                ? "Folder"
                : `${kindLabel(node.kind)} · ${formatBytes(node.size)}`}
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={mergeRefs}
      {...listeners}
      {...attributes}
      role="button"
      tabIndex={0}
      aria-label={`${node.name}${node.kind === "folder" ? " folder" : ""}`}
      className={cn(
        "group/item grid cursor-grab grid-cols-[auto_1fr_auto] items-center gap-3 rounded-lg border border-transparent px-2 py-2 transition-colors touch-manipulation active:cursor-grabbing sm:grid-cols-[auto_minmax(0,1fr)_100px_140px_auto]",
        "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected && "bg-primary/5",
        isDragging && "opacity-40",
        isOver && node.kind === "folder" && "bg-primary/10 ring-1 ring-primary/30",
      )}
      onClick={handleActivate}
      onDoubleClick={() => onOpen(node)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          handleActivate()
        }
      }}
    >
      <Checkbox
        checked={selected}
        onCheckedChange={(v) => onToggleSelect(node.id, v === true)}
        aria-label={`Select ${node.name}`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <div className="flex min-w-0 items-center gap-3 text-left">
        <div
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-lg",
            kindAccent(node.kind),
          )}
        >
          <FileTypeIcon kind={node.kind} className="size-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{node.name}</p>
          <p className="truncate text-xs text-muted-foreground sm:hidden">
            {node.kind === "folder"
              ? "Folder"
              : `${formatBytes(node.size)} · ${formatModified(node.modifiedAt)}`}
          </p>
        </div>
      </div>
      <p className="hidden truncate text-xs text-muted-foreground sm:block">
        {node.kind === "folder" ? "—" : formatBytes(node.size)}
      </p>
      <p className="hidden truncate text-xs text-muted-foreground sm:block">
        {formatModified(node.modifiedAt)}
      </p>
      <div
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {menu}
      </div>
    </div>
  )
}

function NameDialog({
  open,
  onOpenChange,
  title,
  description,
  initialName,
  confirmLabel,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  initialName: string
  confirmLabel: string
  onConfirm: (name: string) => void
}) {
  const [name, setName] = React.useState(initialName)

  React.useEffect(() => {
    if (open) setName(initialName)
  }, [open, initialName])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            onConfirm(name)
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="file-name">Nama</Label>
            <Input
              id="file-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit">{confirmLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function MoveDialog({
  open,
  onOpenChange,
  nodes,
  excludeIds,
  onMove,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  nodes: FileNode[]
  excludeIds: string[]
  onMove: (folderId: string | null) => void
}) {
  const folders = nodes.filter((n) => n.kind === "folder")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to…</DialogTitle>
          <DialogDescription>
            Choose a destination folder for the selected items.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-64 space-y-1 overflow-y-auto">
          <Button
            type="button"
            variant="ghost"
            className="w-full justify-start"
            onClick={() => onMove(null)}
            disabled={!canMoveTo(nodes, excludeIds, null)}
          >
            <FolderIcon className="size-4" />
            All files (root)
          </Button>
          {folders.map((folder) => (
            <Button
              key={folder.id}
              type="button"
              variant="ghost"
              className="w-full justify-start"
              disabled={!canMoveTo(nodes, excludeIds, folder.id)}
              onClick={() => onMove(folder.id)}
            >
              <FolderIcon className="size-4" />
              {folder.name}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function FilesPage() {
  const [nodes, setNodes] = React.useState<FileNode[]>(() => loadFilesState().nodes)
  const [currentFolderId, setCurrentFolderId] = React.useState<string | null>(
    null,
  )
  const [view, setView] = React.useState<ViewMode>("grid")
  const [query, setQuery] = React.useState("")
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [previewId, setPreviewId] = React.useState<string | null>(null)
  const [folderDrawerOpen, setFolderDrawerOpen] = React.useState(false)
  const [createOpen, setCreateOpen] = React.useState(false)
  const [renameTarget, setRenameTarget] = React.useState<FileNode | null>(null)
  const [moveOpen, setMoveOpen] = React.useState(false)
  const [activeDrag, setActiveDrag] = React.useState<FileNode | null>(null)
  const uploadRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    persistFilesState({ nodes })
  }, [nodes])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 180, tolerance: 8 },
    }),
  )

  const trail = React.useMemo(
    () => getBreadcrumbTrail(nodes, currentFolderId),
    [nodes, currentFolderId],
  )

  const items = React.useMemo(() => {
    const children = getChildren(nodes, currentFolderId)
    const q = query.trim().toLowerCase()
    if (!q) return children
    return children.filter((node) => node.name.toLowerCase().includes(q))
  }, [nodes, currentFolderId, query])

  const previewNode = previewId ? getNodeById(nodes, previewId) : undefined
  const selectedIds = React.useMemo(() => [...selected], [selected])

  function navigateTo(id: string | null) {
    setCurrentFolderId(id)
    setSelected(new Set())
    setFolderDrawerOpen(false)
  }

  function updateNodes(updater: (prev: FileNode[]) => FileNode[]) {
    setNodes((prev) => updater(prev))
  }

  function toggleSelect(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function toggleSelectAll(checked: boolean) {
    if (!checked) {
      setSelected(new Set())
      return
    }
    setSelected(new Set(items.map((i) => i.id)))
  }

  function openItem(node: FileNode) {
    if (node.kind === "folder") {
      navigateTo(node.id)
      return
    }
    setPreviewId(node.id)
  }

  function handleDelete(ids: string[]) {
    if (ids.length === 0) return
    updateNodes((prev) => deleteNodes(prev, ids))
    setSelected((prev) => {
      const next = new Set(prev)
      ids.forEach((id) => next.delete(id))
      return next
    })
    if (previewId && ids.includes(previewId)) setPreviewId(null)
    if (currentFolderId && ids.includes(currentFolderId)) {
      setCurrentFolderId(null)
    }
    toast.success(
      ids.length === 1 ? "Item deleted" : `${ids.length} items deleted`,
    )
  }

  function handleMove(
    ids: string[],
    targetFolderId: string | null,
    opts?: { silentInvalid?: boolean },
  ) {
    if (!canMoveTo(nodes, ids, targetFolderId)) {
      if (!opts?.silentInvalid) toast.error("Can't move items there")
      return
    }
    updateNodes((prev) => moveNodes(prev, ids, targetFolderId))
    setSelected(new Set())
    setMoveOpen(false)
    toast.success(
      ids.length === 1 ? "Item moved" : `${ids.length} items moved`,
    )
  }

  function onDragStart(event: DragStartEvent) {
    const node = getNodeById(nodes, String(event.active.id))
    setActiveDrag(node ?? null)
  }

  function onDragEnd(event: DragEndEvent) {
    setActiveDrag(null)
    const overId = parseDropId(event.over?.id)
    if (overId === undefined) return
    const activeId = String(event.active.id)
    const ids =
      selected.has(activeId) && selected.size > 1
        ? [...selected]
        : [activeId]
    handleMove(ids, overId, { silentInvalid: true })
  }

  function onUploadChange(event: React.ChangeEvent<HTMLInputElement>) {
    const files = event.target.files
    if (!files || files.length === 0) return
    updateNodes((prev) => addDemoUpload(prev, currentFolderId, files))
    toast.success(
      files.length === 1
        ? `Added “${files[0].name}”`
        : `Added ${files.length} files`,
    )
    event.target.value = ""
  }

  const allSelected = items.length > 0 && items.every((i) => selected.has(i.id))
  const someSelected = selected.size > 0 && !allSelected

  return (
    <ShellMainContent className="flex flex-1 flex-col gap-0 py-0 md:py-0">
      <DndContext
        sensors={sensors}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveDrag(null)}
      >
        <div className="flex min-h-[calc(100dvh-3.5rem)] flex-1 flex-col md:min-h-0 md:flex-row">
          {/* Desktop folder sidebar */}
          <aside className="hidden w-60 shrink-0 border-r md:flex md:flex-col">
            <FolderSidebar
              nodes={nodes}
              currentFolderId={currentFolderId}
              onNavigate={navigateTo}
              treeSurface="tree-desktop"
            />
          </aside>

          {/* Main pane */}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/80">
              <div className="flex flex-col gap-3 px-4 py-3 lg:px-6">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    className="md:hidden"
                    aria-label="Open folders"
                    onClick={() => setFolderDrawerOpen(true)}
                  >
                    <PanelLeftIcon className="size-4" />
                  </Button>

                  <Breadcrumb className="min-w-0 flex-1">
                    <BreadcrumbList className="flex-nowrap">
                      <BreadcrumbItem>
                        {trail.length === 0 ? (
                          <BreadcrumbPage>Files</BreadcrumbPage>
                        ) : (
                          <BreadcrumbLink asChild>
                            <button
                              type="button"
                              className="cursor-pointer"
                              onClick={() => navigateTo(null)}
                            >
                              Files
                            </button>
                          </BreadcrumbLink>
                        )}
                      </BreadcrumbItem>
                      {trail.map((crumb, index) => (
                        <React.Fragment key={crumb.id}>
                          <BreadcrumbSeparator />
                          <BreadcrumbItem>
                            {index === trail.length - 1 ? (
                              <BreadcrumbPage className="max-w-[10rem] truncate sm:max-w-[16rem]">
                                {crumb.name}
                              </BreadcrumbPage>
                            ) : (
                              <BreadcrumbLink asChild>
                                <button
                                  type="button"
                                  className="max-w-[8rem] cursor-pointer truncate sm:max-w-[12rem]"
                                  onClick={() => navigateTo(crumb.id)}
                                >
                                  {crumb.name}
                                </button>
                              </BreadcrumbLink>
                            )}
                          </BreadcrumbItem>
                        </React.Fragment>
                      ))}
                    </BreadcrumbList>
                  </Breadcrumb>

                  <div className="ml-auto flex items-center gap-1.5">
                    <ToggleGroup
                      type="single"
                      value={view}
                      onValueChange={(v) => {
                        if (v === "grid" || v === "list") setView(v)
                      }}
                      variant="outline"
                      size="sm"
                      spacing={0}
                      className="hidden sm:flex"
                    >
                      <ToggleGroupItem value="grid" aria-label="Tampilan kisi">
                        <Grid2X2Icon className="size-4" />
                      </ToggleGroupItem>
                      <ToggleGroupItem value="list" aria-label="Tampilan daftar">
                        <LayoutListIcon className="size-4" />
                      </ToggleGroupItem>
                    </ToggleGroup>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => setCreateOpen(true)}
                    >
                      <FolderPlusIcon className="size-4" />
                      <span className="hidden sm:inline">Folder baru</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => uploadRef.current?.click()}
                    >
                      <UploadIcon className="size-4" />
                      <span className="hidden sm:inline">Unggah</span>
                    </Button>
                    <input
                      ref={uploadRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={onUploadChange}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-0 flex-1 sm:max-w-xs">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search in this folder…"
                      className="pl-8"
                    />
                  </div>
                  <ToggleGroup
                    type="single"
                    value={view}
                    onValueChange={(v) => {
                      if (v === "grid" || v === "list") setView(v)
                    }}
                    variant="outline"
                    size="sm"
                    spacing={0}
                    className="sm:hidden"
                  >
                    <ToggleGroupItem value="grid" aria-label="Tampilan kisi">
                      <Grid2X2Icon className="size-4" />
                    </ToggleGroupItem>
                    <ToggleGroupItem value="list" aria-label="Tampilan daftar">
                      <LayoutListIcon className="size-4" />
                    </ToggleGroupItem>
                  </ToggleGroup>
                  <p className="text-xs text-muted-foreground">
                    {items.length} item{items.length === 1 ? "" : "s"}
                    <span className="hidden sm:inline">
                      {" "}
                      · stored in {FILES_STORAGE_KEY}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            <div className="flex-1 px-4 py-4 lg:px-6">
              {items.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
                  <div className="flex size-12 items-center justify-center rounded-full bg-muted">
                    <FolderOpenIcon className="size-6 text-muted-foreground" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium">
                      {query.trim() ? "No matches" : "This folder is empty"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {query.trim()
                        ? "Try a different search term."
                        : "Create a folder or upload demo files to get started."}
                    </p>
                  </div>
                  {!query.trim() ? (
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setCreateOpen(true)}
                      >
                        <FolderPlusIcon className="size-4" />
                        New folder
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => uploadRef.current?.click()}
                      >
                        <UploadIcon className="size-4" />
                        Upload
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <>
                  {view === "list" ? (
                    <div className="mb-2 hidden grid-cols-[auto_minmax(0,1fr)_100px_140px_auto] items-center gap-3 px-2 text-xs font-medium text-muted-foreground sm:grid">
                      <Checkbox
                        checked={
                          allSelected
                            ? true
                            : someSelected
                              ? "indeterminate"
                              : false
                        }
                        onCheckedChange={(v) => toggleSelectAll(v === true)}
                        aria-label="Pilih semua"
                      />
                      <span>Nama</span>
                      <span>Size</span>
                      <span>Modified</span>
                      <span className="w-8" />
                    </div>
                  ) : (
                    <div className="mb-3 flex items-center gap-2 sm:hidden">
                      <Checkbox
                        checked={
                          allSelected
                            ? true
                            : someSelected
                              ? "indeterminate"
                              : false
                        }
                        onCheckedChange={(v) => toggleSelectAll(v === true)}
                        aria-label="Pilih semua"
                      />
                      <span className="text-xs text-muted-foreground">
                        Select all
                      </span>
                    </div>
                  )}

                  <div
                    className={cn(
                      view === "grid"
                        ? "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
                        : "flex flex-col gap-0.5",
                    )}
                  >
                    {items.map((node) => (
                      <DraggableFileItem
                        key={node.id}
                        node={node}
                        selected={selected.has(node.id)}
                        view={view}
                        onToggleSelect={toggleSelect}
                        onOpen={openItem}
                        onPreview={(n) => setPreviewId(n.id)}
                        onRename={setRenameTarget}
                        onDelete={(n) => handleDelete([n.id])}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Mobile folders dialog — inside DndContext so tree drop targets work */}
        <ResponsiveDialog open={folderDrawerOpen} onOpenChange={setFolderDrawerOpen}>
          <ResponsiveDialogContent size="sm">
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>Folders</ResponsiveDialogTitle>
              <ResponsiveDialogDescription className="sr-only">
                Browse folders in your file manager
              </ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <ResponsiveDialogBody className="flex p-0 sm:h-[70vh]">
              <FolderSidebar
                nodes={nodes}
                currentFolderId={currentFolderId}
                onNavigate={navigateTo}
                className="h-full min-h-0 w-full"
                treeSurface="tree-mobile"
              />
            </ResponsiveDialogBody>
          </ResponsiveDialogContent>
        </ResponsiveDialog>

        <DragOverlay dropAnimation={null}>
          {activeDrag ? (
            <div className="flex items-center gap-2 rounded-lg border bg-popover px-3 py-2 shadow-lg">
              <div
                className={cn(
                  "flex size-8 items-center justify-center rounded-md",
                  kindAccent(activeDrag.kind),
                )}
              >
                <FileTypeIcon kind={activeDrag.kind} />
              </div>
              <span className="max-w-[12rem] truncate text-sm font-medium">
                {activeDrag.name}
                {selected.has(activeDrag.id) && selected.size > 1
                  ? ` +${selected.size - 1}`
                  : ""}
              </span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* Preview dialog */}
      <ResponsiveDialog
        open={!!previewNode}
        onOpenChange={(open) => {
          if (!open) setPreviewId(null)
        }}
      >
        <ResponsiveDialogContent size="md">
          {previewNode ? (
            <>
              <ResponsiveDialogHeader>
                <ResponsiveDialogTitle className="break-words">{previewNode.name}</ResponsiveDialogTitle>
                <ResponsiveDialogDescription>
                  {kindLabel(previewNode.kind)} details
                </ResponsiveDialogDescription>
              </ResponsiveDialogHeader>
              <ResponsiveDialogBody className="flex flex-col gap-5 pb-6">
                <div
                  className={cn(
                    "flex aspect-[4/3] items-center justify-center rounded-xl border",
                    kindAccent(previewNode.kind),
                  )}
                >
                  {previewNode.kind === "image" ? (
                    <div className="flex flex-col items-center gap-2 p-6 text-center">
                      <FileImageIcon className="size-16 opacity-80" />
                      <p className="text-xs opacity-80">
                        Image preview placeholder
                      </p>
                    </div>
                  ) : (
                    <FileTypeIcon
                      kind={previewNode.kind}
                      className="size-16 opacity-80"
                    />
                  )}
                </div>
                <dl className="grid gap-3 text-sm">
                  <div className="flex justify-between gap-4 border-b pb-2">
                    <dt className="text-muted-foreground">Tipe</dt>
                    <dd>
                      <Badge variant="secondary">
                        {kindLabel(previewNode.kind)}
                      </Badge>
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 border-b pb-2">
                    <dt className="text-muted-foreground">Size</dt>
                    <dd>
                      {previewNode.kind === "folder"
                        ? "—"
                        : formatBytes(previewNode.size)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 border-b pb-2">
                    <dt className="text-muted-foreground">Modified</dt>
                    <dd className="text-right">
                      {formatModified(previewNode.modifiedAt)}
                    </dd>
                  </div>
                  {previewNode.mimeType ? (
                    <div className="flex justify-between gap-4 border-b pb-2">
                      <dt className="text-muted-foreground">MIME</dt>
                      <dd className="max-w-[60%] truncate text-right text-xs">
                        {previewNode.mimeType}
                      </dd>
                    </div>
                  ) : null}
                </dl>
                <div className="mt-auto flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setRenameTarget(previewNode)}
                  >
                    <PencilIcon className="size-4" />
                    Rename
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      toast.message(
                        `Download started for “${previewNode.name}” (demo)`,
                      )
                    }
                  >
                    <DownloadIcon className="size-4" />
                    Download
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => handleDelete([previewNode.id])}
                  >
                    <Trash2Icon className="size-4" />
                    Delete
                  </Button>
                </div>
              </ResponsiveDialogBody>
            </>
          ) : null}
        </ResponsiveDialogContent>
      </ResponsiveDialog>

      {/* Batch action bar */}
      {selected.size > 0 ? (
        <div
          role="toolbar"
          aria-label="Batch file actions"
          className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 sm:bottom-24"
        >
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border bg-background p-1.5 pl-2 shadow-lg animate-in fade-in-0 slide-in-from-bottom-4 duration-200">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-8 shrink-0 rounded-full text-muted-foreground"
              onClick={() => setSelected(new Set())}
              aria-label="Clear selection"
            >
              <XIcon className="size-4" />
            </Button>
            <Badge className="h-7 rounded-full border-transparent bg-foreground px-3 text-xs font-medium text-background hover:bg-foreground/90">
              {selected.size} selected
            </Badge>
            <Separator orientation="vertical" className="mx-1 h-6!" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="size-8 rounded-full"
                  onClick={() => setMoveOpen(true)}
                  aria-label="Move selected"
                >
                  <MoveIcon className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Move</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="size-8 rounded-full"
                  onClick={() =>
                    toast.message(
                      `Download started for ${selected.size} item${selected.size === 1 ? "" : "s"} (demo)`,
                    )
                  }
                  aria-label="Download selected"
                >
                  <DownloadIcon className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Unduh</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  className="size-8 rounded-full bg-destructive text-white hover:bg-destructive/90"
                  onClick={() => handleDelete(selectedIds)}
                  aria-label="Delete selected"
                >
                  <Trash2Icon className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Hapus</TooltipContent>
            </Tooltip>
          </div>
        </div>
      ) : null}

      <NameDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Folder baru"
        description="Create a folder in the current location."
        initialName="Untitled folder"
        confirmLabel="Create"
        onConfirm={(name) => {
          updateNodes((prev) => createFolder(prev, currentFolderId, name))
          setCreateOpen(false)
          toast.success("Folder created")
        }}
      />

      <NameDialog
        open={!!renameTarget}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null)
        }}
        title="Rename"
        description="Choose a new name for this item."
        initialName={renameTarget?.name ?? ""}
        confirmLabel="Save"
        onConfirm={(name) => {
          if (!renameTarget) return
          updateNodes((prev) => renameNode(prev, renameTarget.id, name))
          setRenameTarget(null)
          toast.success("Renamed")
        }}
      />

      <MoveDialog
        open={moveOpen}
        onOpenChange={setMoveOpen}
        nodes={nodes}
        excludeIds={selectedIds}
        onMove={(folderId) => handleMove(selectedIds, folderId)}
      />
    </ShellMainContent>
  )
}
