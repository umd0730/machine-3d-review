package main

import (
	"embed"
	"log"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"machinereview/internal/windowsize"
	"machinereview/services"
)

// frontend/dist をバイナリに埋め込む（オフラインで動作させるため外部配信は使わない）。
//
//go:embed all:frontend/dist
var assets embed.FS

func resolveDataDir() (string, error) {
	if dir, err := os.UserCacheDir(); err == nil && dir != "" {
		return filepath.Join(dir, "MachineReview"), nil
	}
	if dir, err := os.UserConfigDir(); err == nil && dir != "" {
		return filepath.Join(dir, "MachineReview"), nil
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return filepath.Join(home, ".cache", "MachineReview"), nil
	}
	return "", os.ErrNotExist
}

func main() {
	dataDir, err := resolveDataDir()
	if err != nil {
		log.Fatalf("データ保存先を決められません: %v", err)
	}
	projectService, err := services.NewProjectService(dataDir)
	if err != nil {
		log.Fatal(err)
	}

	app := application.New(application.Options{
		Name:        "Machine Review",
		Description: "設備の構想検討から設計レビューまでを支援する3Dツール",
		Services: []application.Service{
			application.NewService(projectService),
			application.NewService(services.NewMCPService(dataDir)),
		},
		Assets: application.AssetOptions{
			Handler:    application.AssetFileServerFS(assets),
			Middleware: services.AssetMiddleware(projectService),
		},
		// 既定では exe の名前ごとにフォルダが分かれるため、固定する
		Windows: application.WindowsOptions{
			WebviewUserDataPath:   filepath.Join(dataDir, "webview"),
			AdditionalBrowserArgs: browserArgs(),
		},
	})

	// 画面の大きさは起動処理が進むまで取得できないため、起動後にウィンドウを作る。
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		openMainWindow(app, projectService)
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

// openMainWindow は、主画面に収まる大きさでウィンドウを開く。
// 画面より大きいまま中央に置くと、上端のタイトルバーとヘッダーが画面外に出て操作できなくなる。
func openMainWindow(app *application.App, projectService *services.ProjectService) {
	size := windowsize.Size{Width: 1600, Height: 960}
	minSize := windowsize.Size{Width: 1200, Height: 720}

	primary := app.Screen.GetPrimary()
	if primary != nil {
		size = windowsize.Fit(size, workArea(primary))
	}
	// 最小サイズは、別の小さい画面へ移したときにも収まるよう全画面に合わせる
	for _, screen := range app.Screen.GetAll() {
		minSize = windowsize.Fit(minSize, workArea(screen))
	}

	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Machine Review",
		Width:            size.Width,
		Height:           size.Height,
		MinWidth:         minSize.Width,
		MinHeight:        minSize.Height,
		Screen:           primary,
		BackgroundColour: application.NewRGB(244, 244, 246), // 明るい表示の背景（--bg）と同じ色
		URL:              "/",
	})

	// 未保存の変更がある状態で閉じようとしたら止めて、フロントエンドで保存の確認を行う。
	// 確認後は ConfirmClose からもう一度 Close し、そのときは止めない。
	services.SetCloseHandler(projectService, window.Close)
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if services.ShouldBlockClose(projectService) {
			e.Cancel()
			window.EmitEvent(services.CloseRequestedEvent)
		}
	})
}

func workArea(screen *application.Screen) windowsize.Size {
	return windowsize.Size{Width: screen.WorkArea.Width, Height: screen.WorkArea.Height}
}
