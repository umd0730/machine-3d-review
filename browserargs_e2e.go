//go:build e2e

package main

import "os"

// browserArgs は、自動テストが WebView2 の画面を操作するための引数を環境変数から受け取る。
// リモートデバッグを許すため、配布するビルドには含めない（browserargs.go を使う）。
func browserArgs() []string {
	port := os.Getenv("MACHINE_REVIEW_E2E_PORT")
	if port == "" {
		return nil
	}
	return []string{
		"--remote-debugging-port=" + port,
		// CI には GPU がないため、ブラウザ版の E2E と同じソフトウェア描画にする
		"--use-angle=swiftshader",
		"--enable-unsafe-swiftshader",
	}
}
