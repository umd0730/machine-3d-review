//go:build !e2e

package main

// browserArgs は WebView2 へ渡す追加の引数。配布するビルドでは何も渡さない。
func browserArgs() []string { return nil }
