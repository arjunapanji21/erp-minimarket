import * as React from "react"
import { EyeIcon, EyeOffIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"

type PasswordInputProps = Omit<React.ComponentProps<"input">, "type">

export function PasswordInput({
  className,
  disabled,
  ...props
}: PasswordInputProps) {
  const [showPassword, setShowPassword] = React.useState(false)

  return (
    <div className="relative">
      <Input
        type={showPassword ? "text" : "password"}
        disabled={disabled}
        className={cn("pe-9", className)}
        {...props}
      />
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        disabled={disabled}
        className="absolute end-1 top-1/2 -translate-y-1/2 text-current/70 hover:bg-white/10 hover:text-current"
        onClick={() => setShowPassword((prev) => !prev)}
        aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
      >
        {showPassword ? <EyeIcon /> : <EyeOffIcon />}
      </Button>
    </div>
  )
}
