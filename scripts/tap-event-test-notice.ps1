param([Parameter(Mandatory)][Guid]$EventId,[Parameter(Mandatory)][string]$Asset,[Parameter(Mandatory)][ValidateSet('upbit_notices','binance_notices','bithumb_notices')][string]$VenueSource,[switch]$Replay,[string]$OriginalTitle,[string]$ExpectedBody)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
$sdk=if($env:ANDROID_HOME){$env:ANDROID_HOME}else{Join-Path $env:LOCALAPPDATA 'Android/Sdk'}
$adbFile=Join-Path $sdk 'platform-tools/adb.exe'
$devices=@(& $adbFile devices | Where-Object {$_ -match '\sdevice$'})
if($devices.Count -ne 1){return}
$pkg='com.staronlabs.chartradar.eventdev'
$active=& $adbFile shell cmd notification list
$targetKeys=@($active | ForEach-Object {$_.Trim()} | Where-Object {$_ -match ('^\d+\|'+[regex]::Escape($pkg)+'\|0\|'+[regex]::Escape($EventId.ToString())+'\|\d+$')})
if($targetKeys.Count -ne 1){return}
$bodyVerified=$false
if($ExpectedBody){
  $targetNotification=(& $adbFile shell "cmd notification get '$($targetKeys[0])'" | Out-String)
  $bodyVerified=$targetNotification.Contains($ExpectedBody)
}
if (!(& $adbFile shell dumpsys window policy | Select-String '^\s*showing=false\s*$')) { return }
& $adbFile shell input keyevent KEYCODE_WAKEUP | Out-Null
& $adbFile shell cmd statusbar expand-notifications | Out-Null
Start-Sleep -Milliseconds 900
$dumpPath='/data/local/tmp/chartradar-'+[guid]::NewGuid().ToString()+'.xml'
try {
  & $adbFile shell uiautomator dump $dumpPath | Out-Null
  [xml]$screen=(& $adbFile shell cat $dumpPath | Out-String)
  $venue=@{upbit_notices='업비트';binance_notices='바이낸스';bithumb_notices='빗썸'}[$VenueSource]
  $label=if($Replay){'[개발 재생]'}else{'[개발]'}
  $prefix="$label $venue 공식 공지 · $Asset "
  $legacyTitle=if($OriginalTitle -and $OriginalTitle.Contains("($Asset)")){"$label $venue 공식 공지 $OriginalTitle"}else{$null}
  $targets=@($screen.SelectNodes('//node[@text]') | Where-Object {$_.text.StartsWith($prefix,[StringComparison]::Ordinal) -or ($legacyTitle -and $_.text -ceq $legacyTitle)})
  if($targets.Count -ne 1){return}
  if($ExpectedBody -and !$bodyVerified){
    # Require both strings within the same Android notification row.
    $matching=$targets[0].SelectSingleNode('ancestor::node[contains(@resource-id,"expandableNotificationRow") or contains(@resource-id,"expandable_notification_row")][1]')
    if(!$matching){$matching=$targets[0].SelectSingleNode('ancestor::node[.//node[@resource-id="android:id/text"]][1]')}
    if(!$matching -or !($matching.SelectNodes('.//node[@text]') | Where-Object {$_.text -ceq $ExpectedBody})){return}
  }
  $bounds=[regex]::Matches($targets[0].bounds,'\d+')
  if($bounds.Count -ne 4){return}
  & $adbFile shell input tap ([int](([int]$bounds[0].Value+[int]$bounds[2].Value)/2)) ([int](([int]$bounds[1].Value+[int]$bounds[3].Value)/2))
  Start-Sleep -Seconds 2
  $appPid=(& $adbFile shell pidof $pkg | Out-String).Trim()
  if($appPid -match '^\d+$'){& $adbFile forward tcp:56436 "localabstract:webview_devtools_remote_$appPid" | Out-Null}
  Write-Output 'Tapped dedicated notification'
} finally {
  & $adbFile shell rm -f $dumpPath | Out-Null
  & $adbFile shell cmd statusbar collapse | Out-Null
}
