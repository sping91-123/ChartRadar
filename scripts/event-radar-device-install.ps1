param([switch]$PreviewOnly,[string]$FirebaseProject,[string]$Sdk=$env:ANDROID_HOME)
$ErrorActionPreference='Stop'
if (!$Sdk) {$Sdk=Join-Path $env:LOCALAPPDATA 'Android/Sdk'}
$adb=(Resolve-Path (Join-Path $Sdk 'platform-tools/adb.exe')).Path
$available=@(& $adb devices | Where-Object {$_ -match '\sdevice$'})
if ($available.Count -ne 1) {throw 'Exactly one authorized development device is required.'}
$pkg='com.staronlabs.chartradar.eventdev'
if (!$PreviewOnly -and !$FirebaseProject) {throw 'Development Firebase project ID required.'}
Push-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))
try {
  & "$PSScriptRoot/event-radar-android-debug.ps1" -PackagingOnly:$PreviewOnly -FirebaseProject $FirebaseProject -Sdk $Sdk
  if ($LASTEXITCODE) {throw 'Development build failed.'}
  $metadata=Get-Content -Raw 'android/app/build/outputs/apk/debug/output-metadata.json' | ConvertFrom-Json
  if($metadata.applicationId -cne $pkg){throw 'Unexpected debug package.'}
  & $adb install -r 'android/app/build/outputs/apk/debug/app-debug.apk'
  if ($LASTEXITCODE) {throw 'Development APK install failed.'}
  foreach ($port in 56430,56435) {
    & $adb reverse "tcp:$port" "tcp:$port"
    if ($LASTEXITCODE) {throw 'Development loopback forwarding failed.'}
  }
  & $adb shell input keyevent KEYCODE_WAKEUP
  & $adb shell am start -n "$pkg/com.staronlabs.chartradar.MainActivity"
  if ($LASTEXITCODE) {throw 'Application launch failed.'}
  for ($attempt=0;$attempt -lt 20;$attempt++) {
    $appPid=(& $adb shell pidof $pkg | Out-String).Trim()
    if ($appPid -match '^\d+$' -and ((& $adb shell cat /proc/net/unix | Out-String) -match ("@webview_devtools_remote_"+$appPid+'\b'))) {break}
    Start-Sleep -Milliseconds 500
  }
  if ($appPid -notmatch '^\d+$') {throw 'Development WebView is unavailable.'}
  & $adb forward tcp:56436 "localabstract:webview_devtools_remote_$appPid"
  if ($LASTEXITCODE) {throw 'Development WebView debugging is unavailable.'}
  try {
    $mode=if($PreviewOnly){'preview'}else{'enroll'}
    node --env-file=.env.local scripts/event-radar-device.mjs $mode
    if ($LASTEXITCODE) {throw 'Development WebView verification incomplete.'}
  } finally {& $adb forward --remove tcp:56436}
} finally {Pop-Location}
