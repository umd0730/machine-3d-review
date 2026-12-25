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

Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class FileDialog {
  delegate bool EnumProc(IntPtr hwnd, IntPtr arg);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr arg);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr arg);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr dialog, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr w, StringBuilder text);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);

  // ファイル名の欄。番号は、保存の画面が 1001、開く画面が 1148
  public static IntPtr FileNameBox(IntPtr dialog) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(dialog, (hwnd, arg) => {
      var name = new StringBuilder(64);
      GetClassName(hwnd, name, name.Capacity);
      int id = GetDlgCtrlID(hwnd);
      if (name.ToString() != "Edit" || !IsWindowVisible(hwnd) || (id != 1001 && id != 1148)) return true;
      found = hwnd;
      return false;
    }, IntPtr.Zero);
    return found;
  }
  // 1文字ずつ打ち込む。WM_SETTEXT で置き換えると、保存の画面は表示だけが変わり、元の名前のまま既定の場所へ保存する
  public static void Type(IntPtr box, string text) {
    SendMessage(box, 0x00B1, IntPtr.Zero, (IntPtr)(-1)); // EM_SETSEL：今の名前をすべて選ぶ
    foreach (char c in text) SendMessage(box, 0x0102, (IntPtr)c, (IntPtr)1); // WM_CHAR
  }
  public static string GetText(IntPtr box) {
    var text = new StringBuilder(1024);
    SendMessage(box, 0x000D, (IntPtr)text.Capacity, text); // WM_GETTEXT
    return text.ToString();
  }
  // 画面が閉じるのを待たずに戻るよう、送るだけにする
  public static bool PressOk(IntPtr dialog) {
    IntPtr button = GetDlgItem(dialog, 1); // IDOK
    return button != IntPtr.Zero && PostMessage(button, 0x00F5, IntPtr.Zero, IntPtr.Zero); // BM_CLICK
  }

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

$until = (Get-Date).AddSeconds($TimeoutSec)
$step = 'ファイル選択画面が開くのを待っています'
$submitted = $false
while ((Get-Date) -lt $until) {
  Start-Sleep -Milliseconds 300
  $dialog = [FileDialog]::Find($ProcessId)
  if ($dialog -eq [IntPtr]::Zero) {
    if ($submitted) { exit 0 }
    continue
  }
  $box = [FileDialog]::FileNameBox($dialog)
  if ($box -eq [IntPtr]::Zero) {
    $step = 'ファイル名の欄を探しています'
  }
  elseif ([FileDialog]::GetText($box) -ne $Path) {
    $step = 'ファイル名を入力しています'
    [FileDialog]::Type($box, $Path)
  }
  else {
    $step = '決定ボタンを押して、画面が閉じるのを待っています'
    if ([FileDialog]::PressOk($dialog)) {
      $submitted = $true
      Start-Sleep -Seconds 1
    }
  }
}
throw "ファイル選択画面を操作できませんでした：$step`n開いているウィンドウ（プロセス番号 [種類] 題名）：`n$([FileDialog]::List())"
