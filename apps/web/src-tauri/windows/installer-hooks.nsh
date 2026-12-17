; Pembaruan NSIS (updater, mode passive): jangan pernah menghapus data toko.
; Database, backup, pairing, dan preferensi ada di %APPDATA%\LUNAKERAS ERP,
; di luar folder instalasi. Hook ini hanya mengatur firewall — bukan folder itu.
;
; R10: aturan Windows Firewall untuk API LAN (PC master menerima koneksi kasir di TCP 8787).
; Dijalankan installer NSIS Tauri (bundle.windows.nsis.installerHooks).
; - Hanya profil Private/Domain (jaringan toko), tidak pernah Public.
; - Idempoten: aturan yang sudah ada dibiarkan (update tidak meminta UAC lagi); hanya dibuat bila belum ada.
; - Installer per-user tidak punya hak admin → minta izin UAC sekali (dilewati pada mode silent;
;   operator bisa menjalankan perintah manual di docs/runbook-operator.md).
; - Aturan TIDAK dihapus saat uninstall: uninstaller juga dijalankan saat update / pindah folder,
;   dan menghapusnya di sana membuat kasir tidak bisa terhubung ke master (Des 2026). Aturan
;   berbasis port (bukan path program), jadi tetap benar setelah pindah folder.

!define KIT_FW_RULE "LUNAKERAS ERP API (LAN 8787)"

!macro KIT_ADD_FIREWALL_RULE
  ; Sudah ada (instalasi/update sebelumnya) → selesai, jangan hapus & buat ulang.
  nsExec::ExecToLog 'netsh advfirewall firewall show rule name="${KIT_FW_RULE}"'
  Pop $0
  StrCmp $0 "0" kit_fw_done
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${KIT_FW_RULE}" dir=in action=allow protocol=TCP localport=8787 profile=private,domain'
  Pop $0
  ${If} $0 != 0
    IfSilent kit_fw_done
    MessageBox MB_YESNO|MB_ICONQUESTION "Izinkan aturan firewall agar PC kasir bisa terhubung ke PC ini (dibutuhkan bila PC ini dipakai sebagai MASTER)?" IDNO kit_fw_done
    ExecShellWait "runas" "netsh" 'advfirewall firewall add rule name="${KIT_FW_RULE}" dir=in action=allow protocol=TCP localport=8787 profile=private,domain' SW_HIDE
  ${EndIf}
  kit_fw_done:
!macroend

; #75/#82: hentikan frpc.exe (Akses Online) milik instalasi INI sebelum file ditimpa/dihapus,
; supaya update tidak gagal "file in use". Hanya proses dengan path di bawah $INSTDIR
; (frpc lain milik pengguna tidak disentuh). `$$_` = literal `$_` PowerShell.
!macro KIT_STOP_FRPC
  nsExec::ExecToLog `powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter \"Name='frpc.exe'\" | Where-Object { $$_.ExecutablePath -like '$INSTDIR\*' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
  Pop $0
  Sleep 500
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro KIT_STOP_FRPC
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro KIT_ADD_FIREWALL_RULE
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro KIT_STOP_FRPC
!macroend
