$ErrorActionPreference = 'Stop'
$root = $env:NERO_UPDATE_ROOT
$work = $env:NERO_UPDATE_WORK
$stage = $env:NERO_UPDATE_STAGE
$backup = Join-Path $work 'previous'
$journal = Join-Path $work 'update.log'
$exe = Join-Path $root 'NERO.exe'
$stageExe = Join-Path $stage 'NERO.exe'
$oldMoved = $false
$newMoved = $false
$activeUnconfirmed = $false
$healthProtocol = $env:NERO_UPDATE_HEALTH_PROTOCOL -eq '1'
$healthToken = $env:NERO_UPDATE_HEALTH_TOKEN
$healthVersion = $env:NERO_UPDATE_HEALTH_VERSION
$previousSha = $env:NERO_UPDATE_PREVIOUS_SHA256
function Write-Log([string]$line) {
  [IO.File]::AppendAllText($journal, ([DateTime]::Now.ToString('s') + ' ' + $line + [Environment]::NewLine))
}
function Move-WithRetry([string]$src,[string]$dst) {
  for ($n=0; $n -lt 20; $n++) {
    try { [IO.Directory]::Move($src,$dst); return } catch {
      if ($n -eq 19) { throw }
      Start-Sleep -Milliseconds 500
    }
  }
}
function Start-Nero {
  if ($env:NERO_UPDATE_SERVER_ARG) {
    Start-Process -FilePath $exe -ArgumentList $env:NERO_UPDATE_SERVER_ARG -WorkingDirectory $root -PassThru
  } else {
    Start-Process -FilePath $exe -WorkingDirectory $root -PassThru
  }
}
function Get-Sha256([string]$file){
  $sha=[Security.Cryptography.SHA256]::Create()
  $stream=[IO.File]::OpenRead($file)
  try{([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$sha.Dispose()}
}
function Write-NewJson([string]$file,$value) {
  $utf8=New-Object Text.UTF8Encoding($false)
  $bytes=$utf8.GetBytes(($value | ConvertTo-Json -Compress) + [Environment]::NewLine)
  # Readers must never observe an acknowledged filename while it is locked
  # or partially written by the helper. Same-directory non-overwriting move.
  $temp=$file+'.tmp-'+[Guid]::NewGuid().ToString('N')
  try{
    $stream=[IO.File]::Open($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
    [IO.File]::Move($temp,$file)
  }finally{if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}}
}
function Read-SmallJson([string]$file) {
  $item=Get-Item -LiteralPath $file -ErrorAction Stop
  if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -gt 4096){throw 'Invalid update health metadata'}
  Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
}
function Assert-HealthResponse($response,$process) {
  if($response.format -cne 'nero-update-ready-v1' -or $response.token -cne $healthToken -or $response.version -cne $healthVersion -or [string]$response.pid -cne [string]$process.Id){throw 'Update health response identity mismatch'}
}
function Wait-ForHealth($process) {
  $marker=Join-Path $work 'health-ready.json'
  try{
    $until=[DateTime]::UtcNow.AddSeconds(45)
    while([DateTime]::UtcNow -lt $until){
      if($process.HasExited){throw 'New NERO exited before local startup verification'}
      if(Test-Path -LiteralPath $marker -PathType Leaf){
        try{$response=Read-SmallJson $marker}catch{Start-Sleep -Milliseconds 100;continue}
        Assert-HealthResponse $response $process
        # The new UI is deliberately waiting locally (no network request yet).
        # Catch early crash after the renderer acknowledgement.
        for($i=0;$i -lt 15;$i++){
          if($process.HasExited){throw 'New NERO exited shortly after local readiness'}
          Start-Sleep -Milliseconds 100
        }
        if($process.HasExited){throw 'New NERO exited shortly after local readiness'}
        return
      }
      Start-Sleep -Milliseconds 100
    }
    throw 'New NERO local startup verification timed out'
  }catch{
    # Do not kill any process or move an application still running. A genuine
    # early exit is safe to roll back; unresponsive running app requires recovery.
    if(!$process.HasExited){
      try{[void]$process.CloseMainWindow();[void]$process.WaitForExit(5000)}catch{}
    }
    if(!$process.HasExited){$script:activeUnconfirmed=$true}
    throw
  }
}
function Sync-DisplayVersion {
  # Best effort for an installer-owned per-user standard install only.
  # Never edit uninstallerVersion, other registry entries or portable/Store installs.
  try{
    if(!$env:LOCALAPPDATA -or ![IO.Path]::GetFullPath($root).Equals([IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs\NERO\app')),[StringComparison]::OrdinalIgnoreCase)){return}
    $install=Split-Path -Parent $root
    foreach($p in @($root,$install,(Join-Path $install 'nero-install.ini'),(Join-Path $install 'Uninstall.exe'))){
      $it=Get-Item -LiteralPath $p -ErrorAction Stop;if($it.Attributes -band [IO.FileAttributes]::ReparsePoint){return}
    }
    $ini=Get-Content -LiteralPath (Join-Path $install 'nero-install.ini') -Raw
    if($ini -notmatch '(?m)^format=nero-windows-installer-v1\s*$' -or $ini -notmatch '(?m)^state=ready\s*$'){return}
    $reg='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NERO.StoreOperations'
    $v=Get-ItemProperty -LiteralPath $reg -ErrorAction Stop
    if($v.DisplayName -cne 'NERO' -or ![string]::Equals([string]$v.InstallLocation,$install,[StringComparison]::OrdinalIgnoreCase) -or ![string]::Equals([string]$v.UninstallString,('"'+(Join-Path $install 'Uninstall.exe')+'"'),[StringComparison]::OrdinalIgnoreCase) -or $v.DisplayVersion -notmatch '^\d+\.\d+\.\d+$'){return}
    if($v.DisplayVersion -ne $healthVersion){Set-ItemProperty -LiteralPath $reg -Name DisplayVersion -Value $healthVersion -ErrorAction Stop}
    Write-Log 'Installer display version verified.'
  }catch{try{Write-Log 'Installer display version not changed/verified.'}catch{}}
}
try {
  if ((Split-Path -Parent $root) -ne (Split-Path -Parent $work) -or (Split-Path -Parent $stage) -ne $work -or (Split-Path -Leaf $stage) -ne 'new' -or (Split-Path -Leaf $work) -notlike '.nero-client-update-*') { throw 'Unexpected install paths' }
  if (!(Test-Path -LiteralPath $exe -PathType Leaf) -or !(Test-Path -LiteralPath $stageExe -PathType Leaf) -or (Test-Path -LiteralPath $backup)) { throw 'Missing executable or backup already exists' }
  $parent = Get-Process -Id ([int]$env:NERO_UPDATE_PID) -ErrorAction Stop
  if ($parent.Path -ne $exe) { throw 'Running application mismatch' }
  Write-Log 'Ready; waiting for NERO to exit.'
  [IO.File]::WriteAllText((Join-Path $work 'ready'),'ok')
  # Require affirmative acknowledgement from the main process. A late helper
  # must not update after the GUI reports a failed startup or cancels.
  $commit = Join-Path $work 'commit'
  $cancel = Join-Path $work 'cancel'
  $deadline = [DateTime]::UtcNow.AddSeconds(15)
  while (!(Test-Path -LiteralPath $commit -PathType Leaf)) {
    if ((Test-Path -LiteralPath $cancel) -or $parent.HasExited -or [DateTime]::UtcNow -ge $deadline) {
      try { Write-Log 'Handoff cancelled before commit; no files changed.' } catch {}
      return
    }
    Start-Sleep -Milliseconds 100
  }
  if (Test-Path -LiteralPath $cancel) { return }
  if (!$parent.WaitForExit(45000)) { throw 'NERO did not exit. Update cancelled.' }
  if (!(Test-Path -LiteralPath $commit -PathType Leaf) -or (Test-Path -LiteralPath $cancel)) { return }
  # Rename the complete verified installation; preserve untouched original as a rollback.
  Move-WithRetry $root $backup
  $oldMoved = $true
  Write-Log 'Original preserved.'
  Move-WithRetry $stage $root
  $newMoved = $true
  Write-Log 'New installation placed.'
  if($healthProtocol){
    if($healthToken -cnotmatch '^[a-f0-9]{64}$' -or $healthVersion -cnotmatch '^\d+\.\d+\.\d+$' -or $previousSha -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid update health request'}
    $release=Read-SmallJson (Join-Path $root 'client-manifest.json')
    if($release.version -cne $healthVersion -or $release.updateReadyProtocol -ne 1){throw 'New release does not support startup verification'}
    $prevFile=Join-Path $work 'previous-manifest.json'
    $prevInfo=Get-Item -LiteralPath $prevFile -ErrorAction Stop
    if($prevInfo.PSIsContainer -or ($prevInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $prevInfo.Length -gt 524288 -or (Get-Sha256 $prevFile) -cne $previousSha){throw 'Previous release manifest mismatch'}
    Write-NewJson (Join-Path $work 'health-request.json') @{format='nero-update-ready-v1';token=$healthToken;version=$healthVersion;root=$root}
    $env:NERO_UPDATE_HEALTH_WORK=$work
    $next=Start-Nero
    Remove-Item Env:NERO_UPDATE_HEALTH_WORK -ErrorAction SilentlyContinue
    Remove-Item Env:NERO_UPDATE_HEALTH_TOKEN -ErrorAction SilentlyContinue
    Wait-ForHealth $next
    # Receipt only after local readiness + stabilization; next launcher can verify
    # the exact old-file manifest before considering this generation for cleanup.
    # If metadata cannot be persisted, the running app is not moved underneath.
    try{
      Write-NewJson (Join-Path $work 'healthy.json') @{format='nero-healthy-rollback-v1';root=$root;version=$healthVersion;pid=$next.Id;manifestSha256=$previousSha;completedAt=[DateTime]::UtcNow.ToString('o')}
      Write-NewJson (Join-Path $work 'health-ok.json') @{format='nero-update-ready-v1';token=$healthToken;version=$healthVersion;pid=$next.Id}
    }catch{$activeUnconfirmed=!$next.HasExited;throw}
    Sync-DisplayVersion
    Write-Log 'New application local startup verified. Previous version retained.'
  }else{
    [void](Start-Nero)
    Write-Log 'New application launched. Previous version retained in previous.'
  }
} catch {
  $message = $_.Exception.Message
  try {
    Remove-Item Env:NERO_UPDATE_HEALTH_WORK -ErrorAction SilentlyContinue
    Remove-Item Env:NERO_UPDATE_HEALTH_TOKEN -ErrorAction SilentlyContinue
    if ($activeUnconfirmed) { throw 'New NERO still running; original retained for manual recovery' }
    if ($newMoved) { Move-WithRetry $root $stage }
    if ($oldMoved) { Move-WithRetry $backup $root }
    Write-Log ('Rolled back: ' + $message)
    if ($parent -and $parent.HasExited -and (Test-Path -LiteralPath $exe -PathType Leaf)) { [void](Start-Nero) }
  } catch {
    try { Write-Log ('RECOVERY REQUIRED: ' + $_.Exception.Message) } catch {}
    $message += ' / Recovery required: ' + $work
  }
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show($message + "`r`nLog: " + $journal,'NERO update failed','OK','Error')
  } catch {}
}
