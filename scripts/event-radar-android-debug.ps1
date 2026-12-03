param([string]$FirebaseProject,[switch]$PackagingOnly,[string]$Sdk=$env:ANDROID_HOME)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $repo
try {
  $env:EVENT_RADAR_DEVICE_BUILD='1'
  if ($PackagingOnly) {
    if (Test-Path 'android/app/google-services.json') {throw 'Use -FirebaseProject to verify the configured project before building.'}
  } else {
    if (!$FirebaseProject) {throw 'Supply the dedicated development Firebase project ID.'}
    $firebase=Get-Content -Encoding UTF8 -Raw -LiteralPath 'android/app/google-services.json' | ConvertFrom-Json
  if ($firebase.project_info.project_id -cne $FirebaseProject -or $firebase.client.client_info.android_client_info.package_name -notcontains 'com.staronlabs.chartradar.eventdev') {throw 'Development Firebase project or package mismatch.'}
  }
  if (-not (Test-Path 'node_modules/@capacitor/android')) {throw 'Install worktree dependencies with npm ci before Android sync.'}
  if (!$Sdk) {$Sdk=Join-Path $env:LOCALAPPDATA 'Android/Sdk'}
  $env:ANDROID_HOME=(Resolve-Path $Sdk).Path
  if (!$env:JAVA_HOME -and (Test-Path 'C:/Program Files/Android/Android Studio/jbr')) {$env:JAVA_HOME='C:/Program Files/Android/Android Studio/jbr'}
  $env:CAPACITOR_SERVER_URL='http://127.0.0.1:56435'
  npm.cmd exec -- cap sync android
  if ($LASTEXITCODE) {throw 'Capacitor sync failed.'}
  $config=Get-Content -Encoding UTF8 -Raw 'android/app/src/main/assets/capacitor.config.json' | ConvertFrom-Json
  if ($config.server.url -cne $env:CAPACITOR_SERVER_URL -or $config.server.cleartext -ne $true) {throw 'Generated development URL mismatch.'}
  Push-Location android
  try {
    .\gradlew.bat assembleDebug
    if ($LASTEXITCODE) {throw 'Debug build failed.'}
  } finally {Pop-Location}
} finally {Pop-Location}
