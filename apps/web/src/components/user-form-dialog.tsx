"use client"

import type { FormEvent, ReactNode } from "react"
import * as React from "react"
import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Field, FieldLabel } from "@starter/ui/field"
import { Input } from "@starter/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { PasswordInput } from "@/components/password-input"

export type UserFormRole = {
  label: string
  value: string
}

type UserFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: "create" | "edit"
  roles: UserFormRole[]
  firstName: string
  lastName: string
  username: string
  email: string
  phone: string
  role: string
  password: string
  confirmPassword: string
  onFirstNameChange: (value: string) => void
  onLastNameChange: (value: string) => void
  onUsernameChange: (value: string) => void
  onEmailChange: (value: string) => void
  onPhoneChange: (value: string) => void
  onRoleChange: (value: string) => void
  onPasswordChange: (value: string) => void
  onConfirmPasswordChange: (value: string) => void
  onSubmit: (event: FormEvent) => void
  formId?: string
}

function FormRow({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor?: string
  children: ReactNode
}) {
  return (
    <Field className="grid grid-cols-6 items-center gap-x-4 gap-y-1 space-y-0">
      <FieldLabel htmlFor={htmlFor} className="col-span-2 text-end">
        {label}
      </FieldLabel>
      <div className="col-span-4 min-w-0">{children}</div>
    </Field>
  )
}

export function UserFormDialog({
  open,
  onOpenChange,
  mode,
  roles,
  firstName,
  lastName,
  username,
  email,
  phone,
  role,
  password,
  confirmPassword,
  onFirstNameChange,
  onLastNameChange,
  onUsernameChange,
  onEmailChange,
  onPhoneChange,
  onRoleChange,
  onPasswordChange,
  onConfirmPasswordChange,
  onSubmit,
  formId = "user-form",
}: UserFormDialogProps) {
  const isEdit = mode === "edit"
  const [passwordTouched, setPasswordTouched] = React.useState(false)

  React.useEffect(() => {
    if (!open) {
      setPasswordTouched(false)
    }
  }, [open])

  const handlePasswordChange = (value: string) => {
    if (!passwordTouched) {
      setPasswordTouched(true)
    }
    onPasswordChange(value)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader className="text-start">
          <DialogTitle className="text-lg font-semibold">
            {isEdit ? "Ubah Pengguna" : "Tambah Pengguna Baru"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Perbarui profil atau atur kata sandi baru agar pengguna bisa masuk offline."
              : "Membuat akun login di perangkat ini. Pengguna bisa masuk dengan username atau email dan kata sandi."}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[26.25rem] w-[calc(100%+0.75rem)] overflow-y-auto py-1 pe-3">
          <form
            id={formId}
            className="space-y-4 px-0.5"
            onSubmit={onSubmit}
          >
            <FormRow label="Nama Depan" htmlFor="user-first-name">
              <Input
                id="user-first-name"
                value={firstName}
                onChange={(e) => onFirstNameChange(e.target.value)}
                placeholder="Budi"
                autoComplete="off"
              />
            </FormRow>
            <FormRow label="Nama Belakang" htmlFor="user-last-name">
              <Input
                id="user-last-name"
                value={lastName}
                onChange={(e) => onLastNameChange(e.target.value)}
                placeholder="Santoso"
                autoComplete="off"
              />
            </FormRow>
            <FormRow label="Username" htmlFor="user-username">
              <Input
                id="user-username"
                value={username}
                onChange={(e) => onUsernameChange(e.target.value)}
                placeholder="budi_santoso"
                autoComplete="off"
              />
            </FormRow>
            <FormRow label="Email" htmlFor="user-email">
              <Input
                id="user-email"
                type="email"
                value={email}
                onChange={(e) => onEmailChange(e.target.value)}
                placeholder="john.doe@gmail.com"
                autoComplete="off"
              />
            </FormRow>
            <FormRow label="Nomor Telepon" htmlFor="user-phone">
              <Input
                id="user-phone"
                value={phone}
                onChange={(e) => onPhoneChange(e.target.value)}
                placeholder="+123456789"
                autoComplete="off"
              />
            </FormRow>
            <FormRow label="Peran">
              <Select value={role} onValueChange={onRoleChange}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pilih peran" />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormRow>
            <FormRow label="Kata sandi" htmlFor="user-password">
              <PasswordInput
                id="user-password"
                value={password}
                onChange={(e) => handlePasswordChange(e.target.value)}
                placeholder="e.g., S3cur3P@ssw0rd"
                autoComplete="new-password"
              />
            </FormRow>
            <FormRow label="Konfirmasi Kata Sandi" htmlFor="user-confirm-password">
              <PasswordInput
                id="user-confirm-password"
                value={confirmPassword}
                onChange={(e) => onConfirmPasswordChange(e.target.value)}
                placeholder="e.g., S3cur3P@ssw0rd"
                autoComplete="new-password"
                disabled={isEdit && !passwordTouched}
              />
            </FormRow>
          </form>
        </div>

        <DialogFooter className="-mx-0 -mb-0 border-0 bg-transparent p-0">
          <Button type="submit" form={formId}>
            {isEdit ? "Simpan perubahan" : "Tambah pengguna"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
