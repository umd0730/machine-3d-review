//go:build windows

// winctl は、Windows 版の E2E から、WebView2 の外側（ファイル選択画面とウィンドウ）を操作する。
// PowerShell は CI での初回の起動に 30 秒以上かかるため、ビルド済みの小さなプログラムにしている。
//
//	winctl dialog <プロセス番号> <パス>  開いたファイル選択画面にパスを入力して決定する
//	winctl close <プロセス番号>          × ボタンを押したときと同じ要求を送る
//	winctl warm                          自分でファイル選択画面を一度開いて閉じ、次に開くのを速くする
package main

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"
)

const (
	// CI では、起動した直後の Windows で最初にファイル選択画面を開くと 30 秒を超えることがある
	timeout = 90 * time.Second
	poll    = 50 * time.Millisecond
	// 決定ボタンを押しても閉じないときに押し直すまでの時間
	retry = 2 * time.Second

	dialogClass = "#32770"
	appClass    = "WailsWebviewWindow"

	wmClose   = 0x0010
	wmCommand = 0x0111
	wmSetText = 0x000C
	wmGetText = 0x000D
	emSetSel  = 0x00B1
	bmClick   = 0x00F5
	wmChar    = 0x0102
	idOK      = 1
	idCancel  = 2
	// ファイル名の欄の番号
	saveNameBox = 1001
	openNameBox = 1148
)

var (
	user32           = syscall.NewLazyDLL("user32.dll")
	enumWindows      = user32.NewProc("EnumWindows")
	enumChildWindows = user32.NewProc("EnumChildWindows")
	getProcessID     = user32.NewProc("GetWindowThreadProcessId")
	isWindowVisible  = user32.NewProc("IsWindowVisible")
	getClassName     = user32.NewProc("GetClassNameW")
	getWindowText    = user32.NewProc("GetWindowTextW")
	getDlgCtrlID     = user32.NewProc("GetDlgCtrlID")
	getDlgItem       = user32.NewProc("GetDlgItem")
	sendMessage      = user32.NewProc("SendMessageW")
	postMessage      = user32.NewProc("PostMessageW")
	getOpenFileName  = syscall.NewLazyDLL("comdlg32.dll").NewProc("GetOpenFileNameW")
	coInitializeEx   = syscall.NewLazyDLL("ole32.dll").NewProc("CoInitializeEx")
)

// visit は、列挙中のウィンドウを受け取る。続けるなら true を返す。
var visit func(hwnd uintptr) bool

// syscall.NewCallback で作れる数には限りがあるため、1 つを使い回す。
var callback = syscall.NewCallback(func(hwnd, _ uintptr) uintptr {
	if visit(hwnd) {
		return 1
	}
	return 0
})

func text(proc *syscall.LazyProc, hwnd uintptr) string {
	buf := make([]uint16, 256)
	n, _, _ := proc.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return syscall.UTF16ToString(buf[:n])
}

func visible(hwnd uintptr) bool {
	r, _, _ := isWindowVisible.Call(hwnd)
	return r != 0
}

func processID(hwnd uintptr) uint32 {
	var pid uint32
	getProcessID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	return pid
}

func findWindow(pid uint32, class string) (found uintptr) {
	visit = func(hwnd uintptr) bool {
		if processID(hwnd) == pid && visible(hwnd) && text(getClassName, hwnd) == class {
			found = hwnd
		}
		return found == 0
	}
	enumWindows.Call(callback, 0)
	return found
}

func findNameBox(dialog uintptr) (found uintptr) {
	visit = func(hwnd uintptr) bool {
		id, _, _ := getDlgCtrlID.Call(hwnd)
		if (id == saveNameBox || id == openNameBox) && visible(hwnd) && text(getClassName, hwnd) == "Edit" {
			found = hwnd
		}
		return found == 0
	}
	enumChildWindows.Call(dialog, callback, 0)
	return found
}

func boxText(box uintptr) string {
	buf := make([]uint16, 1024)
	n, _, _ := sendMessage.Call(box, wmGetText, uintptr(len(buf)), uintptr(unsafe.Pointer(&buf[0])))
	return syscall.UTF16ToString(buf[:n])
}

// enterText は、ファイル名の欄を s に置き換える。
// 開く画面は一度に置き換える。1 文字ずつでは入力候補を調べるたびに待たされ、30 秒を超えることがある。
// 保存の画面は 1 文字ずつ打ち込む。一度に置き換えると表示だけが変わり、元の名前のまま既定の場所へ保存する。
func enterText(box uintptr, s string) {
	if id, _, _ := getDlgCtrlID.Call(box); id == openNameBox {
		chars := append(utf16.Encode([]rune(s)), 0)
		sendMessage.Call(box, wmSetText, 0, uintptr(unsafe.Pointer(&chars[0])))
		return
	}
	sendMessage.Call(box, emSetSel, 0, ^uintptr(0)) // 今の名前をすべて選ぶ
	for _, c := range utf16.Encode([]rune(s)) {
		sendMessage.Call(box, wmChar, uintptr(c), 1)
	}
}

func chooseFile(pid uint32, path string) error {
	step := "ファイル選択画面が開くのを待っています"
	var pressed time.Time
	start := time.Now()
	// 遅いときにどこで待ったかが分かるよう、段階が変わった時刻をログに出す
	reach := func(next string) {
		if step != next {
			fmt.Printf("%.1f 秒後：%s\n", time.Since(start).Seconds(), next)
			step = next
		}
	}
	for ; time.Since(start) < timeout; time.Sleep(poll) {
		dialog := findWindow(pid, dialogClass)
		if dialog == 0 {
			if !pressed.IsZero() {
				return nil
			}
			continue
		}
		box := findNameBox(dialog)
		switch {
		case box == 0:
			reach("ファイル名の欄を探しています")
		case boxText(box) != path:
			reach(fmt.Sprintf("ファイル名を入力しています（今の欄：%q）", boxText(box)))
			enterText(box, path)
		case time.Since(pressed) > retry:
			reach("決定ボタンを押して、画面が閉じるのを待っています")
			// 画面が閉じるのを待たずに戻るよう、送るだけにする
			if button, _, _ := getDlgItem.Call(dialog, idOK); button != 0 {
				if ok, _, _ := postMessage.Call(button, bmClick, 0, 0); ok != 0 {
					pressed = time.Now()
				}
			}
		}
	}
	return fmt.Errorf("ファイル選択画面を操作できませんでした：%s\n開いているウィンドウ（プロセス番号 [種類] 題名）：\n%s", step, listWindows(pid))
}

// listWindows は、表示中のウィンドウと、pid のプロセスの非表示のウィンドウを返す。
func listWindows(pid uint32) string {
	var b strings.Builder
	visit = func(hwnd uintptr) bool {
		if hidden := !visible(hwnd); !hidden || processID(hwnd) == pid {
			fmt.Fprintf(&b, "%s%d [%s] %s\n", map[bool]string{true: "（非表示）"}[hidden], processID(hwnd), text(getClassName, hwnd), text(getWindowText, hwnd))
		}
		return true
	}
	enumWindows.Call(callback, 0)
	return b.String()
}

// openFileName は、Win32 の OPENFILENAMEW。
type openFileName struct {
	structSize                   uint32
	owner, instance              uintptr
	filter, customFilter         *uint16
	maxCustomFilter, filterIndex uint32
	file                         *uint16
	maxFile                      uint32
	fileTitle                    *uint16
	maxFileTitle                 uint32
	initialDir, title            *uint16
	flags                        uint32
	fileOffset, fileExtension    uint16
	defaultExtension             *uint16
	customData, hook             uintptr
	templateName                 *uint16
	reserved                     uintptr
	reservedValue, flagsEx       uint32
}

// warm は、ファイル選択画面に要る Windows の部品を読み込ませる。アプリの起動と並行して済ませるために使う。
func warm() error {
	start := time.Now()
	go func() {
		for ; ; time.Sleep(poll) {
			if dialog := findWindow(uint32(os.Getpid()), dialogClass); dialog != 0 && findNameBox(dialog) != 0 {
				postMessage.Call(dialog, wmCommand, idCancel, 0)
			}
		}
	}()
	runtime.LockOSThread()
	coInitializeEx.Call(0, 2) // COINIT_APARTMENTTHREADED
	buf := make([]uint16, 1024)
	const explorer = 0x00080000 // OFN_EXPLORER
	args := openFileName{file: &buf[0], maxFile: uint32(len(buf)), flags: explorer}
	args.structSize = uint32(unsafe.Sizeof(args))
	getOpenFileName.Call(uintptr(unsafe.Pointer(&args)))
	fmt.Printf("ファイル選択画面の準備：%.1f 秒\n", time.Since(start).Seconds())
	return nil
}

func closeWindow(pid uint32) error {
	hwnd := findWindow(pid, appClass)
	if hwnd == 0 {
		return fmt.Errorf("アプリのウィンドウが見つかりません。開いているウィンドウ：\n%s", listWindows(pid))
	}
	if ok, _, err := postMessage.Call(hwnd, wmClose, 0, 0); ok == 0 {
		return fmt.Errorf("ウィンドウを閉じる要求を送れません: %w", err)
	}
	return nil
}

func run(args []string) error {
	if len(args) == 1 && args[0] == "warm" {
		return warm()
	}
	if len(args) >= 2 {
		pid, err := strconv.ParseUint(args[1], 10, 32)
		if err != nil {
			return fmt.Errorf("プロセス番号が正しくありません: %w", err)
		}
		switch {
		case args[0] == "dialog" && len(args) == 3:
			return chooseFile(uint32(pid), args[2])
		case args[0] == "close" && len(args) == 2:
			return closeWindow(uint32(pid))
		}
	}
	return errors.New("使い方：winctl dialog <プロセス番号> <パス> | winctl close <プロセス番号> | winctl warm")
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
