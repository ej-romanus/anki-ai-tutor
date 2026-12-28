# Uses the packaged Windows app the way a person does, through UI Automation (the same
# interface Narrator uses): opens Socrates.exe, studies, adds a card, closes the window,
# opens it again and finds the card.
#   powershell -File windows.ps1 <folder with Socrates.exe> <folder for pictures>
param([string]$dir, [string]$out)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
$A = [System.Windows.Automation.AutomationElement]
$All = [System.Windows.Automation.TreeScope]::Descendants
New-Item -ItemType Directory -Force $out | Out-Null
$script:app = $null

function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size)
  $i.Save((Join-Path $out "$name.png"))
}
function Window {
  $script:app.Refresh()
  if ($script:app.HasExited) { throw "The app closed by itself ($($script:app.ExitCode))" }
  if ($script:app.MainWindowHandle -ne 0) { $A::FromHandle($script:app.MainWindowHandle) }
}
# Everything in the window with a name, once.
function Items {
  $w = Window
  if ($w) { $w.FindAll($All, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object {
    try { $c = $_.Current; if ($c.Name) { [pscustomobject]@{ e = $_; type = $c.ControlType.ProgrammaticName -replace "ControlType."; name = $c.Name } } } catch {}
  } }
}
function Fail($why) {
  Shot "failed"
  Write-Output "FAILED: $why"
  Items | Select-Object -First 150 | ForEach-Object { "$($_.type) $($_.name)" }
  $script:app.Kill()
  exit 1
}
function Find($type, [scriptblock]$test, $seconds = 25) {
  $end = (Get-Date).AddSeconds($seconds)
  do {
    foreach ($i in Items) { if ((-not $type -or $i.type -eq $type) -and (& $test $i.name)) { return $i.e } }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $end)
}
function Press($label, [switch]$starts) {
  $e = Find "Button" { param($n) if ($starts) { $n.StartsWith($label) } else { $n -eq $label } }
  if (-not $e) { Fail "no $label button" }
  $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  Start-Sleep -Milliseconds 700
}
function Write-Into($label, $text) {
  $e = Find "Edit" { param($n) $n.StartsWith($label) }
  if (-not $e) { Fail "no $label field" }
  $e.SetFocus(); Start-Sleep -Milliseconds 400
  [System.Windows.Forms.SendKeys]::SendWait($text); Start-Sleep -Milliseconds 400
}
function Open-App {
  $t = Get-Date
  $script:app = Start-Process (Join-Path $dir "Socrates.exe") -PassThru
  $null = $script:app.Handle
  if (-not (Find "Button" { param($n) $n -eq "Browse" -or $n -eq "Skip" } 90)) { Fail "Home never appeared" }
  "opened in {0:N1} s" -f ((Get-Date) - $t).TotalSeconds
}
# What the window's X button does.
function Close-App {
  $null = $script:app.CloseMainWindow()
  if (-not $script:app.WaitForExit(30000)) { Fail "the app didn't close" }
}

try {
  Open-App
  $null = Find "Button" { param($n) $n -eq "Skip" }
  Shot "0-tour"
  Press "Skip"   # the one-minute tour, on the first start only
  Shot "1-home"
  Press "Start 20 min" -starts
  Press "Show answer" -starts
  $room = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $good = (Find "Button" { param($n) $n.StartsWith("Good") }).Current.BoundingRectangle
  if ($good.Bottom -gt $room.Bottom) { Fail "the rating buttons are under the taskbar" }
  Shot "2-answer"
  Press "Good" -starts
  if (-not (Find "Button" { param($n) $n.StartsWith("Show answer") })) { Fail "no next card" }
  Press "Back to decks"
  Press "Add"
  Write-Into "Front" "Windows capital of France"
  Write-Into "Back" "Paris"
  Shot "3-add"
  [System.Windows.Forms.SendKeys]::SendWait("^{ENTER}")
  Start-Sleep -Seconds 3
  Close-App
  Open-App
  Press "Browse"
  if (-not (Find $null { param($n) $n.Contains("Windows capital of France") })) { Fail "the new card is gone after reopening" }
  Shot "4-reopened"
  Close-App
  "ok: opened, studied, added, closed and reopened with everything kept"
} catch { Write-Output $_.ScriptStackTrace; Fail "$_" }
