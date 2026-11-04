"use client"

import { useState, type ComponentProps } from "react"
import { EyeIcon, EyeOffIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"

type Props = Omit<ComponentProps<"input">, "type">

/** Sama pola PasswordInput ERP (toggle tampil/sembunyi). */
export function OwnerPasswordInput({ className, disabled, ...props }: Props) {
  const [show, setShow] = useState(false)

  return (
    <div className="relative">
      <Input
        type={show ? "text" : "password"}
        disabled={disabled}
        className={`pe-9 ${className ?? ""}`}
        {...props}
      />
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        disabled={disabled}
        className="absolute end-1 top-1/2 -translate-y-1/2 text-current/70 hover:bg-white/10 hover:text-current"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
      >
        {show ? <EyeIcon /> : <EyeOffIcon />}
      </Button>
    </div>
  )
}
