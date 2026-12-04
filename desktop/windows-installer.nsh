!include LogicLib.nsh

!ifndef BUILD_UNINSTALLER
Var hearthTempDrive
Var hearthTempTarget
Var hearthOriginalTemp
Var hearthOriginalTmp

Function HearthCloseUpgradeTemp
  ${If} $hearthTempDrive != ""
    ${If} $hearthOriginalTemp == ""
      System::Call 'kernel32::SetEnvironmentVariableW(w "TEMP", p 0)'
    ${Else}
      System::Call 'kernel32::SetEnvironmentVariableW(w "TEMP", w "$hearthOriginalTemp")'
    ${EndIf}
    ${If} $hearthOriginalTmp == ""
      System::Call 'kernel32::SetEnvironmentVariableW(w "TMP", p 0)'
    ${Else}
      System::Call 'kernel32::SetEnvironmentVariableW(w "TMP", w "$hearthOriginalTmp")'
    ${EndIf}
    ; Remove only our exact DOS-device mapping, without a shell notification.
    System::Call 'kernel32::DefineDosDeviceW(i 15, w "$hearthTempDrive", w "$hearthTempTarget")'
    StrCpy $hearthTempDrive ""
  ${EndIf}
FunctionEnd

Function HearthOpenUpgradeTemp
  ; Keep the installer's own plug-ins on their original path. NSIS owns and
  ; removes this private directory. The child makes its old-install folder
  ; inside it, through a drive root that is three characters for any profile.
  InitPluginsDir
  StrCpy $hearthTempTarget "\??\$PLUGINSDIR"
  ReadEnvStr $hearthOriginalTemp "TEMP"
  ReadEnvStr $hearthOriginalTmp "TMP"
  ClearErrors

  ; Search from Z: down to D:. QueryDosDevice also sees existing aliases and
  ; disconnected drives. DefineDosDevice receives an NT path (RAW_TARGET_PATH)
  ; and leaves Explorer alone (NO_BROADCAST_SYSTEM).
  StrCpy $0 90
  ${While} $0 >= 68
    IntFmt $1 "%c:" $0
    System::Call 'kernel32::QueryDosDeviceW(w r1, w .r2, i ${NSIS_MAX_STRLEN}) i .r3 ?e'
    Pop $4
    ${If} $3 == 0
    ${AndIf} $4 == 2
      System::Call 'kernel32::DefineDosDeviceW(i 9, w r1, w "$hearthTempTarget") i .r3'
      ${If} $3 != 0
        StrCpy $hearthTempDrive $1
        System::Call 'kernel32::SetEnvironmentVariableW(w "TEMP", w "$hearthTempDrive\") i .r2'
        System::Call 'kernel32::SetEnvironmentVariableW(w "TMP", w "$hearthTempDrive\") i .r3'
        ${If} $2 != 0
        ${AndIf} $3 != 0
          Return
        ${EndIf}
        Call HearthCloseUpgradeTemp
        ${Break}
      ${EndIf}
    ${EndIf}
    IntOp $0 $0 - 1
  ${EndWhile}
  MessageBox MB_OK|MB_ICONSTOP "Hearth could not prepare a temporary folder for the upgrade. Free a drive letter, then try again." /SD IDOK
  SetErrorLevel 2
  Quit
FunctionEnd

Function .onGUIEnd
  Call HearthCloseUpgradeTemp
FunctionEnd

Function .onInstFailed
  Call HearthCloseUpgradeTemp
FunctionEnd
!endif

!macro customInit
  ${If} $hasPerUserInstallation == "1"
  ${OrIf} $hasPerMachineInstallation == "1"
    ; The silent per-machine bootstrap hands off to an elevated installer.
    ; Only the process that can run the old uninstaller needs the mapping.
    ${If} ${Silent}
    ${AndIf} $hasPerMachineInstallation == "1"
    ${AndIfNot} ${UAC_IsAdmin}
    ${Else}
      Call HearthOpenUpgradeTemp
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  Call HearthCloseUpgradeTemp
!macroend

; electron-builder calls this after ExecWait. Its failure branch ends with
; Quit, which can bypass NSIS's ordinary failure callback in silent mode.
!macro customUnInstallCheck
  ${IfNot} ${Errors}
  ${AndIf} $R0 != 0
    Call HearthCloseUpgradeTemp
    MessageBox MB_OK|MB_ICONSTOP "Hearth could not remove the previous installation (error $R0). Your houses are still saved. Close Hearth, uninstall it from Windows Settings, and run Setup again." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro customUnInstallCheck
!macroend
