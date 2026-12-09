; Migrate only an existing Xike login entry. Never opt new users into startup,
; and do not touch StartupApproved (Task Manager's enabled/disabled choice).
!macro customInstall
  Push $0
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "cn.xike.desktop"
  ${If} $0 != ""
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "cn.xike.desktop" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --background'
  ${EndIf}
  Pop $0
!macroend
