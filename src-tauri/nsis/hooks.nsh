!include LogicLib.nsh
!include nsDialogs.nsh

Var PinCheckbox

!macro NSIS_HOOK_POSTINSTALL
  File "/oname=$PLUGINSDIR\pin.ps1" "${TAURIDIR}\nsis\pin.ps1"
!macroend

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW ShowPinCheckbox
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE PinIfChecked
!macroend

Function ShowPinCheckbox
  StrCpy $1 "Pin to taskbar"
  StrCmp $LANGUAGE "1036" 0 +2
  StrCpy $1 "Épingler à la barre des tâches"
  ${NSD_CreateCheckbox} 120u 130u 195u 14u $1
  Pop $PinCheckbox
  ${NSD_Check} $PinCheckbox
FunctionEnd

Function PinIfChecked
  ${NSD_GetState} $PinCheckbox $0
  ${If} $0 != 1
    Return
  ${EndIf}
  StrCpy $1 "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${If} $AppStartMenuFolder != ""
    StrCpy $1 "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
  ${EndIf}
  IfFileExists "$1" 0 pin_done
  ExecWait '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -File "$PLUGINSDIR\pin.ps1" "$1"'
  pin_done:
FunctionEnd
