"use client"

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useLanguage } from "@/lib/i18n"
import { getPageNumbers } from "@/lib/get-page-numbers"
import { Button } from "@starter/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"

/** Minimal table surface used by pagination (TanStack Table v9). */
export type DataTablePaginationTable = {
  state: {
    pagination: {
      pageIndex: number
      pageSize: number
    }
  }
  getPageCount: () => number
  setPageSize: (size: number) => void
  setPageIndex: (index: number) => void
  previousPage: () => void
  nextPage: () => void
  getCanPreviousPage: () => boolean
  getCanNextPage: () => boolean
}

type DataTablePaginationProps = {
  table: DataTablePaginationTable
  className?: string
  pageSizes?: number[]
}

export function DataTablePagination({
  table,
  className,
  pageSizes = [10, 20, 30, 40, 50],
}: DataTablePaginationProps) {
  const { lang } = useLanguage()
  const currentPage = table.state.pagination.pageIndex + 1
  const totalPages = Math.max(table.getPageCount(), 1)
  const pageNumbers = getPageNumbers(currentPage, totalPages)

  return (
    <div
      className={cn(
        "flex flex-col-reverse items-center gap-4 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:items-center",
        className,
      )}
    >
      <div className="flex items-center gap-2 sm:justify-self-start">
        <Select
          value={`${table.state.pagination.pageSize}`}
          onValueChange={(value) => table.setPageSize(Number(value))}
        >
          <SelectTrigger size="sm" className="w-20" id="rows-per-page">
            <SelectValue placeholder={table.state.pagination.pageSize} />
          </SelectTrigger>
          <SelectContent side="top">
            <SelectGroup>
              {pageSizes.map((pageSize) => (
                <SelectItem key={pageSize} value={`${pageSize}`}>
                  {pageSize}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <p className="hidden text-sm font-medium sm:block">{lang === "id" ? "Baris per halaman" : "Rows per page"}</p>
      </div>

      <div className="text-sm font-medium sm:justify-self-center">
        Halaman {currentPage} of {totalPages}
      </div>

      <div className="flex items-center gap-2 sm:justify-self-end">
        <Button
          variant="outline"
          className="hidden size-8 p-0 lg:flex"
          size="icon"
          onClick={() => table.setPageIndex(0)}
          disabled={!table.getCanPreviousPage()}
        >
          <span className="sr-only">Ke halaman pertama</span>
          <ChevronsLeftIcon />
        </Button>
        <Button
          variant="outline"
          className="size-8 p-0"
          size="icon"
          onClick={() => table.previousPage()}
          disabled={!table.getCanPreviousPage()}
        >
          <span className="sr-only">Ke halaman sebelumnya</span>
          <ChevronLeftIcon />
        </Button>

        {pageNumbers.map((pageNumber, index) =>
          pageNumber === "..." ? (
            <span
              key={`ellipsis-${index}`}
              className="px-1 text-sm text-muted-foreground"
            >
              ...
            </span>
          ) : (
            <Button
              key={pageNumber}
              variant={currentPage === pageNumber ? "default" : "outline"}
              className="h-8 min-w-8 px-2"
              onClick={() => table.setPageIndex(pageNumber - 1)}
            >
              <span className="sr-only">Ke halaman {pageNumber}</span>
              {pageNumber}
            </Button>
          ),
        )}

        <Button
          variant="outline"
          className="size-8 p-0"
          size="icon"
          onClick={() => table.nextPage()}
          disabled={!table.getCanNextPage()}
        >
          <span className="sr-only">Ke halaman berikutnya</span>
          <ChevronRightIcon />
        </Button>
        <Button
          variant="outline"
          className="hidden size-8 p-0 lg:flex"
          size="icon"
          onClick={() => table.setPageIndex(table.getPageCount() - 1)}
          disabled={!table.getCanNextPage()}
        >
          <span className="sr-only">Ke halaman terakhir</span>
          <ChevronsRightIcon />
        </Button>
      </div>
    </div>
  )
}
