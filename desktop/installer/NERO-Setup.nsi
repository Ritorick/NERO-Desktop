Unicode true
!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "StrFunc.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"
!ifndef NERO_TEST_ROOT
  ${StrStr}
  ${UnStrStr}
!endif

!ifndef NERO_PAYLOAD
  !error "NERO_PAYLOAD is required"
!endif
!ifndef NERO_SETUP_OUTPUT
  !error "NERO_SETUP_OUTPUT is required"
!endif
!ifndef NERO_SETUP_VERSION
  !error "NERO_SETUP_VERSION is required"
!endif
!ifdef NERO_TEST_ROOT
  !define APP_TITLE "NERO Installer - ISOLATED TEST ONLY"
!else
  !define APP_TITLE "NERO"
!endif
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\NERO.StoreOperations"
!define MARKER "nero-install.ini"
!define MARKER_FORMAT "nero-windows-installer-v1"

Name "${APP_TITLE}"
OutFile "${NERO_SETUP_OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\NERO"
RequestExecutionLevel user
SetCompressor zlib
CRCCheck on
ShowInstDetails nevershow
ShowUninstDetails show
SetOverwrite off
Var RepairMode
Var RepairWork
Var StagePath
Var RepairCommitted
Var PurgeProfile
Var ProfileMode
Var ProfileRoot
Var PurgeCheck
BrandingText "NERO Store Operations"
VIProductVersion "${NERO_SETUP_VERSION}.0"
VIAddVersionKey /LANG=1041 "ProductName" "NERO"
VIAddVersionKey /LANG=1041 "FileDescription" "NERO Windows セットアップ"
VIAddVersionKey /LANG=1041 "FileVersion" "${NERO_SETUP_VERSION}"
VIAddVersionKey /LANG=1041 "ProductVersion" "${NERO_SETUP_VERSION}"
VIAddVersionKey /LANG=1041 "CompanyName" "NERO"
VIAddVersionKey /LANG=1041 "LegalCopyright" "NERO"

!define MUI_ICON "..\icon.ico"
!define MUI_UNICON "..\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "NERO をインストール・更新"
!define MUI_WELCOMEPAGE_TEXT "Windows の現在のユーザーに NERO をインストールします。管理者権限は不要です。$\r$\n$\r$\n既存のインストールを確認できた場合は、設定を保持して更新します。更新前に NERO を終了してください。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!ifndef NERO_TEST_ROOT
  !define MUI_FINISHPAGE_RUN "$INSTDIR\app\NERO.exe"
  !define MUI_FINISHPAGE_RUN_TEXT "NERO を起動する"
!endif
!define MUI_FINISHPAGE_TITLE "インストール完了"
!define MUI_FINISHPAGE_TEXT "スタートメニューから NERO を起動できます。更新はアプリ内から行えます。"
!insertmacro MUI_PAGE_FINISH
UninstPage custom un.ProfilePage un.ProfileLeave
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Japanese"


; Fixed location, no /D override; isolate updater's directory swaps to \app.
Function .onInit
  SetShellVarContext current
  StrCpy $RepairMode "0"
  StrCpy $RepairCommitted "0"
  !ifdef NERO_TEST_ROOT
    StrCpy $INSTDIR "${NERO_TEST_ROOT}"
  !else
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\NERO"
    ${IfNot} ${RunningX64}
      MessageBox MB_ICONSTOP "このインストーラーは64ビット版 Windows 用です。" /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
    ${IfNot} ${AtLeastWin10}
      MessageBox MB_ICONSTOP "Windows 10 または Windows 11 が必要です。" /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  !endif
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i.r0'
  StrCmp $0 -1 fresh
  ; Only a verified installer-owned, older installation is eligible for repair.
  Call VerifyExistingInstall
  Pop $0
  StrCmp $0 1 verified_install_mode
  StrCmp $0 2 verified_install_mode
  Goto existing_invalid
  verified_install_mode:
  StrCpy $RepairMode $0
  Call CheckNoNeroProcess
  Pop $0
  StrCmp $0 1 +2
    Goto app_running
  ; Never interfere with an incomplete in-app updater's workspace.
  ClearErrors
  FindFirst $2 $3 "$INSTDIR\.nero-client-update-*"
  IfErrors existing_ready
  check_work:
    IfFileExists "$INSTDIR\$3\new\*.*" pending_work
    IfFileExists "$INSTDIR\$3\package.zip" pending_work
    ClearErrors
    FindNext $2 $3
    IfErrors work_done
    Goto check_work
  pending_work:
    FindClose $2
    MessageBox MB_ICONEXCLAMATION "以前の更新作業が完了していないため、既存ファイルを変更しません。管理者に確認してください。" /SD IDOK
    SetErrorLevel 2
    Abort
  work_done:
    FindClose $2
  existing_ready:
  fresh:
    Return
  existing_invalid:
    MessageBox MB_ICONEXCLAMATION "既存のインストール先が見つかりました。現在の版とインストール情報を確認できない場合、または同じ版・より新しい版が入っている場合は、既存ファイルを変更しません。$\r$\n$INSTDIR" /SD IDOK
    SetErrorLevel 2
    Abort
  app_running:
    MessageBox MB_ICONEXCLAMATION "NERO を終了してからセットアップを実行してください。既存ファイルは変更しません。" /SD IDOK
    SetErrorLevel 2
    Abort
FunctionEnd

; Verify the fixed root and the actual installed executable version. The
; marker alone is not sufficient; never accept an arbitrary directory or a
; same/newer version, and reject any link/junction anywhere in the app tree.
Function VerifyExistingInstall
  Push $1
  Push $2
  Push $3
  StrCpy $3 0
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i.r1'
  StrCmp $1 -1 verify_existing_done
  IntOp $2 $1 & 0x410
  StrCmp $2 16 +2
    Goto verify_existing_done
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\${MARKER}") i.r1'
  StrCmp $1 -1 verify_existing_done
  IntOp $2 $1 & 0x410
  StrCmp $2 0 +2
    Goto verify_existing_done
  ReadINIStr $1 "$INSTDIR\${MARKER}" "NERO" "format"
  StrCmp $1 "${MARKER_FORMAT}" +2
    Goto verify_existing_done
  ReadINIStr $1 "$INSTDIR\${MARKER}" "NERO" "state"
  StrCmp $1 "ready" +2
    Goto verify_existing_done
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\Uninstall.exe") i.r1'
  StrCmp $1 -1 verify_existing_done
  IntOp $2 $1 & 0x410
  StrCmp $2 0 +2
    Goto verify_existing_done
  Push "$INSTDIR\app"
  Call VerifyTree
  Pop $1
  StrCmp $1 1 +2
    Goto verify_existing_done
  IfFileExists "$INSTDIR\app\NERO.exe" +2
    Goto verify_existing_done
  IfFileExists "$INSTDIR\app\client-manifest.json" +2
    Goto verify_existing_done
  IfFileExists "$INSTDIR\app\resources\app.asar" +2
    Goto verify_existing_done
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\app\desktop-settings.json") i.r1'
  StrCmp $1 -1 verify_existing_done
  IntOp $2 $1 & 0x410
  StrCmp $2 0 +2
    Goto verify_existing_done
  ClearErrors
  ${GetFileVersion} "$INSTDIR\app\NERO.exe" $1
  IfErrors verify_existing_done
  ${VersionCompare} "${NERO_SETUP_VERSION}.0" $1 $2
  StrCmp $2 1 verify_older_app
  StrCmp $2 0 0 verify_existing_done
  ClearErrors
  ${GetFileVersion} "$INSTDIR\Uninstall.exe" $1
  IfErrors verify_existing_done
  ${VersionCompare} "${NERO_SETUP_VERSION}.0" $1 $2
  StrCmp $2 1 0 verify_existing_done
  Call VerifySameVersionManifest
  Pop $1
  StrCmp $1 1 0 verify_existing_done
  StrCpy $3 2
  Goto verify_existing_done
  verify_older_app:
  StrCpy $3 1
  verify_existing_done:
  StrCpy $0 $3
  Pop $3
  Pop $2
  Pop $1
  Push $0
FunctionEnd


; Metadata-only same-version repair compares exact installed release manifest.
Function VerifySameVersionManifest
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  StrCpy $R5 0
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  ClearErrors
  File /oname=expected-client-manifest.json "${NERO_PAYLOAD}\client-manifest.json"
  IfErrors same_manifest_done
  ClearErrors
  FileOpen $R0 "$PLUGINSDIR\expected-client-manifest.json" r
  IfErrors same_manifest_done
  ClearErrors
  FileOpen $R1 "$INSTDIR\app\client-manifest.json" r
  IfErrors same_manifest_close_expected
  ClearErrors
  FileSeek $R0 0 END $R2
  IfErrors same_manifest_close
  FileSeek $R1 0 END $R3
  IfErrors same_manifest_close
  StrCmp $R2 $R3 0 same_manifest_close
  IntCmp $R2 0 same_manifest_close same_manifest_close +1
  IntCmp $R2 4096 +1 +1 same_manifest_close
  FileSeek $R0 0 SET
  FileSeek $R1 0 SET
  same_manifest_loop:
    ClearErrors
    FileReadByte $R0 $R3
    IfErrors same_manifest_close
    FileReadByte $R1 $R4
    IfErrors same_manifest_close
    StrCmp $R3 $R4 0 same_manifest_close
    IntOp $R2 $R2 - 1
    StrCmp $R2 0 same_manifest_good
    Goto same_manifest_loop
  same_manifest_good:
    StrCpy $R5 1
  same_manifest_close:
    FileClose $R1
  same_manifest_close_expected:
    FileClose $R0
  same_manifest_done:
    StrCpy $R0 $R5
    Pop $R5
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Exch $R0
FunctionEnd

Function CheckNoNeroProcess
  !ifdef NERO_TEST_ROOT
    Push 1
  !else
    Push $0
    Push $1
    StrCpy $1 0
    nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq NERO.exe" /FO CSV /NH'
    Pop $0
    Pop $2
    StrCmp $0 0 +2
      Goto check_process_done
    ${StrStr} $0 $2 "NERO.exe"
    StrCmp $0 "" +2
      Goto check_process_done
    StrCpy $1 1
    check_process_done:
    StrCpy $2 $1
    Pop $1
    Pop $0
    Push $2
  !endif
FunctionEnd

Function VerifyTree
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  StrCpy $R4 0
  System::Call 'kernel32::GetFileAttributesW(w r10) i.r11'
  StrCmp $R1 "" ut_done
  StrCmp $R1 -1 ut_done
  IntOp $R3 $R1 & 0x400
  StrCmp $R3 0 +2
  Goto ut_done
  IntOp $R3 $R1 & 0x10
  StrCmp $R3 0 ut_good
  ClearErrors
  FindFirst $R2 $R3 "$R0\*"
  IfErrors ut_done
  ut_loop:
    StrCmp $R3 "." ut_next
    StrCmp $R3 ".." ut_next
    StrCmp $R3 "" ut_close_good
    Push "$R0\$R3"
    Call VerifyTree
    Pop $R1
    StrCmp $R1 1 ut_next
    FindClose $R2
    Goto ut_done
  ut_next:
    ClearErrors
    FindNext $R2 $R3
    IfErrors ut_close_good
    Goto ut_loop
  ut_close_good:
    FindClose $R2
  ut_good:
    StrCpy $R4 1
  ut_done:
    StrCpy $R0 $R4
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Exch $R0
FunctionEnd

Section "NERO"
  SetShellVarContext current
  ; Create only the known, non-reparse parent and a new root. No admin rights.
  !ifndef NERO_TEST_ROOT
    CreateDirectory "$LOCALAPPDATA\Programs"
    System::Call 'kernel32::GetFileAttributesW(w "$LOCALAPPDATA\Programs") i.r0'
    StrCmp $0 -1 install_error
    IntOp $1 $0 & 0x400
    StrCmp $1 0 +2
    Goto install_error
  !endif
  StrCmp $RepairMode 2 metadata_only
  StrCmp $RepairMode 1 prepare_repair
  System::Call 'kernel32::CreateDirectoryW(w "$INSTDIR", p 0) i.r0'
  StrCmp $0 1 +2
  Goto install_error
  ClearErrors
  WriteINIStr "$INSTDIR\${MARKER}" "NERO" "format" "${MARKER_FORMAT}"
  IfErrors install_error
  WriteINIStr "$INSTDIR\${MARKER}" "NERO" "state" "installing"
  WriteINIStr "$INSTDIR\${MARKER}" "NERO" "profile" "managed-v1"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors install_error
  StrCpy $StagePath "$INSTDIR\app.installing"
  Goto extract_payload
  metadata_only:
  Call CheckNoNeroProcess
  Pop $0
  StrCmp $0 1 0 install_error
  Call VerifyExistingInstall
  Pop $0
  StrCmp $0 2 0 install_error
  ClearErrors
  GetTempFileName $1 "$INSTDIR"
  IfErrors install_error
  ${GetFileName} $1 $2
  Delete "$1"
  StrCpy $RepairWork "$INSTDIR\.nero-client-update-setup-$2"
  System::Call 'kernel32::CreateDirectoryW(w "$RepairWork", p 0) i.r0'
  StrCmp $0 1 0 install_error
  SetOutPath "$INSTDIR"
  StrCpy $RepairCommitted 1
  Goto replace_uninstaller
  prepare_repair:
  ; Revalidate the existing path immediately before preparing the isolated stage.
  Call VerifyExistingInstall
  Pop $0
  StrCmp $0 1 +2
    Goto install_error
  ClearErrors
  GetTempFileName $1 "$INSTDIR"
  IfErrors install_error
  ${GetFileName} $1 $2
  Delete "$1"
  StrCpy $RepairWork "$INSTDIR\.nero-client-update-setup-$2"
  System::Call 'kernel32::CreateDirectoryW(w "$RepairWork", p 0) i.r0'
  StrCmp $0 1 +2
    Goto install_error
  StrCpy $StagePath "$RepairWork\new"
  extract_payload:
  SetOutPath "$StagePath"
  ClearErrors
  File /r "${NERO_PAYLOAD}\*.*"
  IfErrors install_error
  IfFileExists "$StagePath\NERO.exe" +2
  Goto install_error
  IfFileExists "$StagePath\client-manifest.json" +2
  Goto install_error
  IfFileExists "$StagePath\resources\app.asar" +2
  Goto install_error
  IfFileExists "$StagePath\desktop-settings.json" +2
  Goto install_error
  ; Release app directory atomically; it contains only release files.
  SetOutPath "$INSTDIR"
  StrCmp $RepairMode 1 commit_repair
  ClearErrors
  Rename "$StagePath" "$INSTDIR\app"
  IfErrors install_error
  Goto write_metadata
  commit_repair:
  Call CheckNoNeroProcess
  Pop $0
  StrCmp $0 1 +2
    Goto install_error
  Call VerifyExistingInstall
  Pop $0
  StrCmp $0 1 +2
    Goto install_error
  ; Copy only the existing settings from the verified app. Delete only the
  ; release default in the installer-owned stage, not from the existing app.
  ClearErrors
  Delete "$StagePath\desktop-settings.json"
  IfErrors install_error
  CopyFiles /SILENT "$INSTDIR\app\desktop-settings.json" "$StagePath"
  IfErrors install_error
  IfFileExists "$StagePath\desktop-settings.json" +2
    Goto install_error
  ; Move the old directory untouched to the rollback location. Existing
  ; uninstall/shortcut/marker remain outside app and stay valid.
  ClearErrors
  Rename "$INSTDIR\app" "$RepairWork\previous"
  IfErrors install_error
  ClearErrors
  Rename "$StagePath" "$INSTDIR\app"
  IfErrors restore_original
  StrCpy $RepairCommitted 1
  replace_uninstaller:
  ClearErrors
  WriteUninstaller "$RepairWork\Uninstall.next.exe"
  IfErrors repair_metadata_error
  ClearErrors
  Rename "$INSTDIR\Uninstall.exe" "$RepairWork\Uninstall.previous.exe"
  IfErrors repair_metadata_error
  ClearErrors
  Rename "$RepairWork\Uninstall.next.exe" "$INSTDIR\Uninstall.exe"
  IfErrors restore_uninstaller
  StrCmp $RepairMode 2 0 write_metadata
  Delete "$RepairWork\Uninstall.previous.exe"
  RMDir "$RepairWork"
  Goto write_metadata
  restore_uninstaller:
  ClearErrors
  Rename "$RepairWork\Uninstall.previous.exe" "$INSTDIR\Uninstall.exe"
  Goto repair_metadata_error
  restore_original:
  ClearErrors
  Rename "$RepairWork\previous" "$INSTDIR\app"
  IfErrors recovery_required
  Goto install_error
  recovery_required:
  MessageBox MB_ICONSTOP "旧版の自動復元ができませんでした。旧版は次のフォルダに保持されています。削除せず管理者に確認してください。$\r$\n$RepairWork\previous" /SD IDOK
  SetErrorLevel 1
  Abort
  write_metadata:
  WriteINIStr "$INSTDIR\${MARKER}" "NERO" "state" "ready"
  WriteINIStr "$INSTDIR\${MARKER}" "NERO" "uninstallerVersion" "${NERO_SETUP_VERSION}"
  IfErrors install_error
  !ifndef NERO_TEST_ROOT
    ; Install ownership metadata/uninstaller stay outside app so in-app updates
    ; never discard shortcuts or uninstall support.
    ClearErrors
    SetOutPath "$INSTDIR\app"
    CreateShortCut "$SMPROGRAMS\NERO.lnk" "$INSTDIR\app\NERO.exe" "" "$INSTDIR\app\NERO.exe" 0
    IfErrors install_error
    WriteRegStr HKCU "${REGKEY}" "DisplayName" "NERO"
    WriteRegStr HKCU "${REGKEY}" "Publisher" "NERO"
    WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${NERO_SETUP_VERSION}"
    WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\app\NERO.exe,0"
    WriteRegStr HKCU "${REGKEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
    WriteRegStr HKCU "${REGKEY}" "QuietUninstallString" '$\"$INSTDIR\Uninstall.exe$\" /S'
    WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
    WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
    IfErrors install_error
  !endif
  SetErrorLevel 0
  Goto install_done
  install_error:
    StrCmp $RepairCommitted 1 repair_metadata_error
    MessageBox MB_ICONSTOP "インストールできませんでした。既存のアプリやデータは上書きしていません。作成済みのファイルがある場合は、インストール先の Uninstall.exe を使用してください。" /SD IDOK
    SetErrorLevel 1
    Abort
  repair_metadata_error:
    MessageBox MB_ICONEXCLAMATION "NERO 本体は更新され、旧版も保持されています。アンインストーラー、ショートカット、または登録情報の更新に失敗しました。管理者に確認してください。" /SD IDOK
    SetErrorLevel 1
    Abort
  install_done:
SectionEnd

Function un.onInit
  SetShellVarContext current
  !ifdef NERO_TEST_ROOT
    StrCmp $INSTDIR "${NERO_TEST_ROOT}" +2
      Goto invalid
  !else
    StrCmp $INSTDIR "$LOCALAPPDATA\Programs\NERO" +2
      Goto invalid
  !endif
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i.r0'
  StrCmp $0 -1 invalid
  IntOp $1 $0 & 0x400
  StrCmp $1 0 +2
  Goto invalid
  ReadINIStr $0 "$INSTDIR\${MARKER}" "NERO" "format"
  StrCmp $0 "${MARKER_FORMAT}" +2
  Goto invalid
  !ifndef NERO_TEST_ROOT
    ; Never force-close NERO. The user can save their work and retry.
    nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq NERO.exe" /FO CSV /NH'
    Pop $0
    Pop $1
    StrCmp $0 "0" +2
    Goto invalid
    ${UnStrStr} $0 $1 "NERO.exe"
    StrCmp $0 "" +4
    MessageBox MB_ICONEXCLAMATION "NERO を閉じてからアンインストールを実行してください。" /SD IDOK
    SetErrorLevel 2
    Abort
  !endif
  StrCpy $PurgeProfile 0
  ReadINIStr $ProfileMode "$INSTDIR\${MARKER}" "NERO" "profile"
  !ifdef NERO_TEST_PROFILE
    StrCpy $ProfileRoot "${NERO_TEST_PROFILE}"
  !else
    StrCpy $ProfileRoot "$APPDATA\NERO.StoreOperations"
  !endif
  !ifdef NERO_TEST_PURGE
    !ifndef NERO_TEST_ROOT
      !error "NERO_TEST_PURGE requires isolated test root"
    !endif
    !ifndef NERO_TEST_PROFILE
      !error "NERO_TEST_PURGE requires isolated test profile"
    !endif
    StrCpy $PurgeProfile 1
  !endif
  Return
  invalid:
  MessageBox MB_ICONSTOP "正しい NERO インストール先を確認できません。ファイルは削除しません。" /SD IDOK
  SetErrorLevel 1
  Abort
FunctionEnd

; Verify every node before deleting an application-owned tree; never follow a
; junction/symlink. The only roots passed here are exact app/install staging
; paths and known NERO updater rollback directories inside the fixed root.
Function un.VerifyTree
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  StrCpy $R4 0
  System::Call 'kernel32::GetFileAttributesW(w r10) i.r11'
  StrCmp $R1 "" ut_done
  StrCmp $R1 -1 ut_done
  IntOp $R3 $R1 & 0x400
  StrCmp $R3 0 +2
  Goto ut_done
  IntOp $R3 $R1 & 0x10
  StrCmp $R3 0 ut_good
  ClearErrors
  FindFirst $R2 $R3 "$R0\*"
  IfErrors ut_done
  ut_loop:
    StrCmp $R3 "." ut_next
    StrCmp $R3 ".." ut_next
    StrCmp $R3 "" ut_close_good
    Push "$R0\$R3"
    Call un.VerifyTree
    Pop $R1
    StrCmp $R1 1 ut_next
    FindClose $R2
    Goto ut_done
  ut_next:
    ClearErrors
    FindNext $R2 $R3
    IfErrors ut_close_good
    Goto ut_loop
  ut_close_good:
    FindClose $R2
  ut_good:
    StrCpy $R4 1
  ut_done:
    StrCpy $R0 $R4
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Exch $R0
FunctionEnd


; Remove files one node at a time, rechecking attributes immediately before
; each operation. No recursive RMDir, wildcard removal, or link traversal.
Function un.RemoveTree
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  StrCpy $R4 0
  System::Call 'kernel32::GetFileAttributesW(w r10) i.r11'
  StrCmp $R1 "" ur_done
  StrCmp $R1 -1 ur_done
  IntOp $R3 $R1 & 0x400
  StrCmp $R3 0 +2
  Goto ur_done
  IntOp $R3 $R1 & 0x10
  StrCmp $R3 0 ur_file
  ClearErrors
  FindFirst $R2 $R3 "$R0\*"
  IfErrors ur_done
  ur_loop:
    StrCmp $R3 "." ur_next
    StrCmp $R3 ".." ur_next
    StrCmp $R3 "" ur_close
    Push "$R0\$R3"
    Call un.RemoveTree
    Pop $R1
    StrCmp $R1 1 ur_next
    FindClose $R2
    Goto ur_done
  ur_next:
    ClearErrors
    FindNext $R2 $R3
    IfErrors ur_close
    Goto ur_loop
  ur_close:
    FindClose $R2
    ; Recheck directory prior to nonrecursive removal.
    System::Call 'kernel32::GetFileAttributesW(w r10) i.r11'
    StrCmp $R1 -1 ur_done
    IntOp $R3 $R1 & 0x400
    StrCmp $R3 0 +2
    Goto ur_done
    ClearErrors
    RMDir "$R0"
    IfErrors ur_done
    Goto ur_good
  ur_file:
    ClearErrors
    Delete "$R0"
    IfErrors ur_done
  ur_good:
    StrCpy $R4 1
  ur_done:
    StrCpy $R0 $R4
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Exch $R0
FunctionEnd


Function un.ProfilePage
  nsDialogs::Create 1018
  Pop $0
  StrCmp $0 error 0 +2
    Abort
  StrCmp $ProfileMode "managed-v1" managed_profile_page
  ${NSD_CreateLabel} 0 0 100% 60u "旧版のログイン情報・設定は保持します。他の同名ソフトや未知データと誤認しないよう、旧版の一般名データフォルダーは自動削除しません。"
  Pop $0
  Goto profile_page_note
  managed_profile_page:
  ${NSD_CreateLabel} 0 0 100% 34u "このPCのNERO専用ログイン情報、設定、キャッシュを削除することもできます（既定は保持）。"
  Pop $0
  ${NSD_CreateCheckbox} 0 39u 100% 20u "このPCのNERO専用データも削除する"
  Pop $PurgeCheck
  ${NSD_SetState} $PurgeCheck $PurgeProfile
  profile_page_note:
  ${NSD_CreateLabel} 0 74u 100% 53u "サーバー上の店舗データ、外部ブラウザーのGoogleログイン、手動保存した帳票・ダウンロード、Windowsの手動設定は削除しません。使用後は先にNEROからログアウトしてください。"
  Pop $0
  nsDialogs::Show
FunctionEnd

Function un.ProfileLeave
  StrCmp $ProfileMode "managed-v1" 0 profile_leave_done
  ${NSD_GetState} $PurgeCheck $PurgeProfile
  profile_leave_done:
FunctionEnd

Function un.VerifyParents
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  StrCpy $R3 0
  parent_loop:
  StrCmp $R0 "" parent_done
  System::Call 'kernel32::GetFileAttributesW(w r10) i.r11'
  StrCmp $R1 -1 parent_done
  IntOp $R2 $R1 & 0x410
  StrCmp $R2 16 0 parent_done
  ${un.GetParent} $R0 $R2
  StrCmp $R2 $R0 parent_good
  StrCmp $R2 "" parent_good
  StrCpy $R0 $R2
  Goto parent_loop
  parent_good:
  StrCpy $R3 1
  parent_done:
  StrCpy $R0 $R3
  Pop $R3
  Pop $R2
  Pop $R1
  Exch $R0
FunctionEnd

Function un.VerifyOwnedProfile
  Push $0
  Push $1
  Push $2
  StrCpy $2 0
  StrCmp $ProfileMode "managed-v1" 0 verify_profile_done
  ${un.GetParent} $ProfileRoot $0
  Push $0
  Call un.VerifyParents
  Pop $0
  StrCmp $0 1 0 verify_profile_done
  System::Call 'kernel32::GetFileAttributesW(w "$ProfileRoot") i.r0 ?e'
  Pop $1
  StrCmp $0 -1 0 profile_exists
  StrCmp $1 2 verify_profile_good
  StrCmp $1 3 verify_profile_good
  Goto verify_profile_done
  profile_exists:
  IntOp $1 $0 & 0x410
  StrCmp $1 16 0 verify_profile_done
  System::Call 'kernel32::GetFileAttributesW(w "$ProfileRoot\nero-profile.ini") i.r0'
  StrCmp $0 -1 verify_profile_done
  IntOp $1 $0 & 0x410
  StrCmp $1 0 0 verify_profile_done
  ReadINIStr $0 "$ProfileRoot\nero-profile.ini" "NERO" "format"
  StrCmp $0 "nero-managed-profile-v1" 0 verify_profile_done
  Push "$ProfileRoot"
  Call un.VerifyTree
  Pop $0
  StrCmp $0 1 0 verify_profile_done
  verify_profile_good:
  StrCpy $2 1
  verify_profile_done:
  StrCpy $0 $2
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

; Preserve marker until other nodes have been deleted so locked-file failures
; can be retried. Unknown siblings outside this marked profile are untouched.
Function un.RemoveOwnedProfile
  Push $0
  Push $1
  Push $2
  Push $3
  StrCpy $3 0
  Call un.VerifyOwnedProfile
  Pop $0
  StrCmp $0 1 0 remove_profile_done
  System::Call 'kernel32::GetFileAttributesW(w "$ProfileRoot") i.r0 ?e'
  Pop $2
  StrCmp $0 -1 0 remove_profile_exists
  StrCmp $2 2 remove_profile_good
  StrCmp $2 3 remove_profile_good
  Goto remove_profile_done
  remove_profile_exists:
  ClearErrors
  FindFirst $1 $2 "$ProfileRoot\*"
  IfErrors remove_profile_done
  profile_remove_loop:
    StrCmp $2 "." profile_remove_next
    StrCmp $2 ".." profile_remove_next
    StrCmp $2 "nero-profile.ini" profile_remove_next
    StrCmp $2 "" profile_remove_close
    Push "$ProfileRoot\$2"
    Call un.RemoveTree
    Pop $0
    StrCmp $0 1 profile_remove_next
    FindClose $1
    Goto remove_profile_done
  profile_remove_next:
    ClearErrors
    FindNext $1 $2
    IfErrors profile_remove_close
    Goto profile_remove_loop
  profile_remove_close:
    FindClose $1
    System::Call 'kernel32::GetFileAttributesW(w "$ProfileRoot") i.r0'
    IntOp $0 $0 & 0x410
    StrCmp $0 16 0 remove_profile_done
    System::Call 'kernel32::GetFileAttributesW(w "$ProfileRoot\nero-profile.ini") i.r0'
    IntOp $0 $0 & 0x410
    StrCmp $0 0 0 remove_profile_done
    ClearErrors
    Delete "$ProfileRoot\nero-profile.ini"
    IfErrors remove_profile_done
    ClearErrors
    RMDir "$ProfileRoot"
    IfErrors remove_profile_done
  remove_profile_good:
    StrCpy $3 1
  remove_profile_done:
    StrCpy $0 $3
    Pop $3
    Pop $2
    Pop $1
    Exch $0
FunctionEnd

Function un.CheckNoNeroProcess
  !ifdef NERO_TEST_ROOT
    Push 1
  !else
    Push $0
    Push $1
    nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq NERO.exe" /FO CSV /NH'
    Pop $0
    Pop $1
    StrCmp $0 "0" 0 no_process_fail
    ${UnStrStr} $0 $1 "NERO.exe"
    StrCmp $0 "" 0 no_process_fail
    StrCpy $0 1
    Goto no_process_done
    no_process_fail:
    StrCpy $0 0
    no_process_done:
    Pop $1
    Exch $0
  !endif
FunctionEnd


; General uninstall reads, but never modifies, protected machine-wide state.
Function un.WiredProfileMayPurge
  Push $0
  Push $1
  Push $2
  StrCpy $2 0
  !ifdef NERO_TEST_ROOT
    !ifdef NERO_TEST_WIRED_ROOT
      StrCpy $1 "${NERO_TEST_WIRED_ROOT}"
    !else
      Goto wired_safe
    !endif
  !else
    System::Call 'advapi32::RegOpenKeyExW(p 0x80000002, w "SOFTWARE\NERO.StoreOperations\WiredGuard", i 0, i 0x20119, *p.r1) i.r0'
    StrCmp $0 2 wired_registry_absent
    StrCmp $0 3 wired_registry_absent
    StrCmp $0 0 0 wired_block
    System::Call 'advapi32::RegCloseKey(p r1) i.r0'
    Goto wired_block
    wired_registry_absent:
    StrCpy $1 "$PROGRAMFILES64\NERO Wired"
  !endif
  Push "$1"
  Call un.WiredPathAbsent
  Pop $0
  StrCmp $0 1 0 wired_block
  Push "$1.stage-v1"
  Call un.WiredPathAbsent
  Pop $0
  StrCmp $0 1 0 wired_block
  Push "$1.previous-v1"
  Call un.WiredPathAbsent
  Pop $0
  StrCmp $0 1 0 wired_block
  Push "$1.failed-v1"
  Call un.WiredPathAbsent
  Pop $0
  StrCmp $0 1 0 wired_block
  wired_safe:
    StrCpy $2 1
  wired_block:
    StrCpy $0 $2
    Pop $2
    Pop $1
    Exch $0
FunctionEnd

Function un.WiredPathAbsent
  Exch $R0
  Push $R1
  Push $R2
  StrCpy $R2 0
  System::Call 'kernel32::GetFileAttributesW(w r10) i.r11 ?e'
  Pop $R0
  StrCmp $R1 -1 0 wired_path_done
  StrCmp $R0 2 wired_path_good
  StrCmp $R0 3 wired_path_good
  Goto wired_path_done
  wired_path_good:
  StrCpy $R2 1
  wired_path_done:
  StrCpy $R0 $R2
  Pop $R2
  Pop $R1
  Exch $R0
FunctionEnd

Section "Uninstall"
  SetShellVarContext current
  Call un.CheckNoNeroProcess
  Pop $0
  StrCmp $0 1 0 uninstall_error
  Push "$INSTDIR"
  Call un.VerifyParents
  Pop $0
  StrCmp $0 1 0 uninstall_error
  StrCmp $PurgeProfile 1 0 keep_profile_preflight
  Call un.WiredProfileMayPurge
  Pop $0
  StrCmp $0 1 0 wired_profile_error
  Call un.VerifyOwnedProfile
  Pop $0
  StrCmp $0 1 0 profile_error
  keep_profile_preflight:
  ; Verify ownership and path first; do not remove unknown sibling content.
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\app") i.r0'
  StrCmp $0 -1 check_staging
  Push "$INSTDIR\app"
  Call un.VerifyTree
  Pop $0
  StrCmp $0 1 +2
  Goto uninstall_error
  check_staging:
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\app.installing") i.r0'
  StrCmp $0 -1 remove_app
  Push "$INSTDIR\app.installing"
  Call un.VerifyTree
  Pop $0
  StrCmp $0 1 +2
  Goto uninstall_error
  remove_app:
  StrCmp $PurgeProfile 1 0 keep_profile
  Call un.WiredProfileMayPurge
  Pop $0
  StrCmp $0 1 0 wired_profile_error
  Call un.RemoveOwnedProfile
  Pop $0
  StrCmp $0 1 0 profile_error
  keep_profile:
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\app") i.r0'
  StrCmp $0 -1 remove_staging
  Push "$INSTDIR\app"
  Call un.RemoveTree
  Pop $0
  StrCmp $0 1 +2
  Goto uninstall_error
  remove_staging:
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\app.installing") i.r0'
  StrCmp $0 -1 removed_tree
  Push "$INSTDIR\app.installing"
  Call un.RemoveTree
  Pop $0
  StrCmp $0 1 +2
  Goto uninstall_error
  removed_tree:
  ; If deletion failed, keep the uninstaller and metadata for retry.
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\app") i.r0'
  StrCmp $0 -1 +2
  Goto uninstall_error
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\app.installing") i.r0'
  StrCmp $0 -1 +2
  Goto uninstall_error
  ; Remove only completed verified rollback directories; incomplete or unknown
  ; work directories and all profile/user data outside this root are retained.
  ClearErrors
  FindFirst $2 $3 "$INSTDIR\.nero-client-update-*"
  IfErrors finish_uninstall
  rollback_loop:
    IfFileExists "$INSTDIR\$3\previous\NERO.exe" +2
      Goto rollback_next
    IfFileExists "$INSTDIR\$3\previous\client-manifest.json" +2
      Goto rollback_next
    Push "$INSTDIR\$3"
    Call un.VerifyTree
    Pop $0
    StrCmp $0 1 +2
      Goto rollback_next
    Push "$INSTDIR\$3"
    Call un.RemoveTree
    Pop $0
  rollback_next:
    ClearErrors
    FindNext $2 $3
    IfErrors rollback_done
    Goto rollback_loop
  rollback_done:
  FindClose $2
  finish_uninstall:
  !ifndef NERO_TEST_ROOT
    Delete "$SMPROGRAMS\NERO.lnk"
    ReadRegStr $0 HKCU "${REGKEY}" "InstallLocation"
    StrCmp $0 $INSTDIR 0 +2
      DeleteRegKey HKCU "${REGKEY}"
  !endif
  Delete "$INSTDIR\${MARKER}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  SetErrorLevel 0
  Goto uninstall_done
  wired_profile_error:
    MessageBox MB_ICONSTOP "有線LAN検証版が導入済み、または復旧状態を安全に確認できません。共通のNERO専用データを削除しません。先に管理者が検証版の解除・削除を確認してください。通常のアンインストール（データ保持）は可能です。" /SD IDOK
    SetErrorLevel 1
    Abort
  profile_error:
    MessageBox MB_ICONSTOP "NERO専用データの所有・リンク・使用状況を安全に確認できないか削除できなかったため中止しました。未知データは手動で調査してください。アプリ本体の削除はまだ行っていません。" /SD IDOK
    SetErrorLevel 1
    Abort
  uninstall_error:
    MessageBox MB_ICONSTOP "安全に削除できませんでした。NERO を終了して、もう一度お試しください。" /SD IDOK
    SetErrorLevel 1
    Abort
  uninstall_done:
SectionEnd

