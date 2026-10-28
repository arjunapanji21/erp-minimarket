"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { hasManagerLanSession } from "@/lib/lan-user-session"
import {
  addStockLocation,
  loadStockLocations,
  STOCK_LOCATIONS_EVENT,
  STOCK_LOCATIONS_STORAGE_KEY,
  type StockLocation,
} from "@/lib/stock-locations"

/** Daftar lokasi yang ikut berubah saat lokasi ditambah / di-hydrate dari master. */
export function useStockLocations(): StockLocation[] {
  const [locations, setLocations] = useState<StockLocation[]>(() => loadStockLocations())
  useEffect(() => {
    const refresh = () => setLocations(loadStockLocations())
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === STOCK_LOCATIONS_STORAGE_KEY) refresh()
    }
    window.addEventListener(STOCK_LOCATIONS_EVENT, refresh)
    window.addEventListener("storage", onStorage)
    window.addEventListener("focus", refresh)
    return () => {
      window.removeEventListener(STOCK_LOCATIONS_EVENT, refresh)
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("focus", refresh)
    }
  }, [])
  return locations
}

/** Slave kasir tanpa sesi manager tidak bisa menambah data induk (E14). */
function canAddLocation(): boolean {
  return !isLanSlaveDevice() || hasManagerLanSession()
}

export function StockLocationSelect(props: {
  id?: string
  value: string
  onChange: (id: string) => void
  placeholder: string
  disabled?: boolean
  testId?: string
}) {
  const locations = useStockLocations()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const allowAdd = canAddLocation()

  function save() {
    const result = addStockLocation({ name, description })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    toast.success(`Lokasi "${result.name}" ditambahkan`)
    props.onChange(result.id)
    setOpen(false)
    setName("")
    setDescription("")
  }

  return (
    <div className="flex items-center gap-2" data-testid={props.testId}>
      <Select value={props.value} onValueChange={props.onChange} disabled={props.disabled}>
        <SelectTrigger id={props.id} className="w-full">
          <SelectValue placeholder={props.placeholder} />
        </SelectTrigger>
        <SelectContent>
          {locations.map((l) => (
            <SelectItem key={l.id} value={l.id}>
              {l.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {allowAdd && !props.disabled ? (
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} title="Tambah lokasi">
          + Lokasi
        </Button>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Tambah lokasi stok</DialogTitle>
            <DialogDescription>Mis. Gudang Belakang, Rak Depan. Lokasi dipakai untuk opname dan transfer.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="new-location-name">Nama lokasi</Label>
              <Input id="new-location-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="new-location-desc">Keterangan (opsional)</Label>
              <Input id="new-location-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Batal
            </Button>
            <Button type="button" onClick={save}>
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
