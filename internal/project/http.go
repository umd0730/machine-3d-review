package project

import (
	"net/http"
	"strings"
)

// AssetRoutePrefix は作業フォルダ内の取込ファイルを配信する URL の接頭辞。
// 形式：/ws/<workspaceId>/<file>
const AssetRoutePrefix = "/ws/"

// ContentSecurityPolicy は本番ビルドの WebView2（メイン画面・マニュアル iframe）に適用する CSP。
// オフライン同梱の画面・WASM（STEP 読込）・Web Worker・マニュアル iframe・GitHub の更新確認だけを許可する。
const ContentSecurityPolicy = "default-src 'self'; " +
	"script-src 'self' 'wasm-unsafe-eval'; " +
	"style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob:; " +
	"font-src 'self' data:; " +
	"connect-src 'self' https://api.github.com data: blob:; " +
	"worker-src 'self' blob:; " +
	"frame-src 'self'; " +
	"frame-ancestors 'self'; " +
	"object-src 'none'; " +
	"base-uri 'self'; " +
	"form-action 'none'"

// WorkerContentSecurityPolicy は DOM・Wails バインディングを持たない Web Worker に適用する CSP。
// 同梱の STEP 読込部品（Emscripten embind）が動的 Function 生成を使うため、Worker に限り 'unsafe-eval' を許可する。
const WorkerContentSecurityPolicy = "default-src 'self'; " +
	"script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'; " +
	"connect-src 'self' data: blob:; " +
	"object-src 'none'"

func isWorkerScriptRequest(r *http.Request) bool {
	if strings.EqualFold(r.Header.Get("Sec-Fetch-Dest"), "worker") {
		return true
	}
	return strings.HasPrefix(r.URL.Path, "/assets/worker-") && strings.HasSuffix(r.URL.Path, ".js")
}

// AssetHandler は全レスポンスへセキュリティヘッダーを付与し、
// /ws/<workspaceId>/<file> には現在開いている作業フォルダの取込ファイルだけを安全なヘッダーで返す。
// enforceCSP が false のときは CSP を付けない（Vite 開発サーバーの HMR 向け）。
func (s *Store) AssetHandler(activeWorkspaceID func() string, enforceCSP bool, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		if enforceCSP {
			if isWorkerScriptRequest(r) {
				w.Header().Set("Content-Security-Policy", WorkerContentSecurityPolicy)
			} else {
				w.Header().Set("Content-Security-Policy", ContentSecurityPolicy)
			}
		}
		if !strings.HasPrefix(r.URL.Path, AssetRoutePrefix) {
			next.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		rest := strings.TrimPrefix(r.URL.Path, AssetRoutePrefix)
		wsID, file, ok := strings.Cut(rest, "/")
		if !ok || wsID == "" || wsID != activeWorkspaceID() {
			http.NotFound(w, r)
			return
		}
		ws, err := s.OpenWorkspace(wsID)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		p, err := ws.AssetPath(file)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		// 取り込んだ CAD ファイルの中身を HTML 等として解釈させない（MIME スニッフィング防止）。
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", "attachment")
		w.Header().Set("Cache-Control", "no-store")
		http.ServeFile(w, r, p)
	})
}
