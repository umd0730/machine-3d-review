# Windows 版の E2E から使う、WebView2 の外側（ファイル選択画面・ウィンドウ・画面全体）の操作。
param(
  [Parameter(Mandatory)][ValidateSet('dialog', 'close', 'screenshot')][string]$Action,
  [int]$ProcessId,
  [string]$Path,
  [int]$TimeoutSec = 30
)
$ErrorActionPreference = 'Stop'

if ($Action -eq 'screenshot') {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  [System.Drawing.Graphics]::FromImage($image).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
  $image.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  exit 0
}

if ($Action -eq 'close') {
  # 利用者が × ボタンを押したときと同じ WM_CLOSE を送る
  if (-not (Get-Process -Id $ProcessId).CloseMainWindow()) { throw 'ウィンドウを閉じる要求を送れませんでした' }
  exit 0
}

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class DialogFinder {
  delegate bool EnumProc(IntPtr hwnd, IntPtr arg);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr arg);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  // 操作できなかったときの手がかりとして、開いているウィンドウを並べる
  public static string List() {
    var list = new StringBuilder();
    EnumWindows((hwnd, arg) => {
      if (!IsWindowVisible(hwnd)) return true;
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      var name = new StringBuilder(64);
      var title = new StringBuilder(128);
      GetClassName(hwnd, name, name.Capacity);
      GetWindowText(hwnd, title, title.Capacity);
      list.AppendLine(pid + " [" + name + "] " + title);
      return true;
    }, IntPtr.Zero);
    return list.ToString();
  }
  public static IntPtr Find(uint target) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hwnd, arg) => {
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pid != target || !IsWindowVisible(hwnd)) return true;
      var name = new StringBuilder(64);
      GetClassName(hwnd, name, name.Capacity);
      if (name.ToString() != "#32770") return true;
      found = hwnd;
      return false;
    }, IntPtr.Zero);
    return found;
  }
}
'@

$A = [System.Windows.Automation.AutomationElement]
$descendants = [System.Windows.Automation.TreeScope]::Descendants
function Find-Control($root, [string]$id, $type) {
  $byId = New-Object System.Windows.Automation.PropertyCondition $A::AutomationIdProperty, $id
  $byType = New-Object System.Windows.Automation.PropertyCondition $A::ControlTypeProperty, $type
  $root.FindFirst($descendants, (New-Object System.Windows.Automation.AndCondition $byId, $byType))
}

$until = (Get-Date).AddSeconds($TimeoutSec)
$step = 'ファイル選択画面が開くのを待っています'
$submitted = $false
while ((Get-Date) -lt $until) {
  $hwnd = [DialogFinder]::Find($ProcessId)
  if ($hwnd -eq [IntPtr]::Zero) {
    if ($submitted) { exit 0 }
    Start-Sleep -Milliseconds 200
    continue
  }
  try {
    $dialog = $A::FromHandle($hwnd)
    # ファイル名の欄は、保存の画面が 1001、開く画面が 1148
    $edit = Find-Control $dialog '1001' ([System.Windows.Automation.ControlType]::Edit)
    if (-not $edit) { $edit = Find-Control $dialog '1148' ([System.Windows.Automation.ControlType]::Edit) }
    if ($edit) {
      $value = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      if ($value.Current.Value -ne $Path) {
        $step = 'ファイル名を入力しています'
        $value.SetValue($Path)
      }
      else {
        $step = '決定ボタンを押しています'
        $byId = New-Object System.Windows.Automation.PropertyCondition $A::AutomationIdProperty, '1'
        $button = $dialog.FindFirst([System.Windows.Automation.TreeScope]::Children, $byId)
        if ($button) {
          $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
          $submitted = $true
        }
      }
    }
  }
  catch {
    # 画面の開閉の途中では要素が消えることがあるため、制限時間まで試し直す
    $step = "$step（$($_.Exception.Message)）"
  }
  Start-Sleep -Milliseconds 300
}
throw "ファイル選択画面を操作できませんでした：$step`n開いているウィンドウ（プロセス番号 [種類] 題名）：`n$([DialogFinder]::List())"
