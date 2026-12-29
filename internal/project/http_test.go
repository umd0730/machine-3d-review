package project

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAssetHandlerSecurity(t *testing.T) {
	store, err := NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	active, err := store.NewWorkspace()
	if err != nil {
		t.Fatal(err)
	}
	other, err := store.NewWorkspace()
	if err != nil {
		t.Fatal(err)
	}
	// 先頭が HTML の CAD ファイルを入れ、MIME スニッフィングで text/html として返されないことを確かめる
	htmlPayload := "<!doctype html><html><body><script>alert(1)</script></body></html>"
	a1, err := active.ImportReader("evil.obj", strings.NewReader(htmlPayload))
	if err != nil {
		t.Fatal(err)
	}
	a2, err := other.ImportReader("other.obj", strings.NewReader("v 0 0 0\n"))
	if err != nil {
		t.Fatal(err)
	}

	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<html>ok</html>"))
	})
	handler := store.AssetHandler(func() string { return active.ID }, true, next)

	// 1. 通常ページにセキュリティヘッダーと CSP が付く
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing nosniff: %v", rec.Header())
	}
	if rec.Header().Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatalf("missing X-Frame-Options: %v", rec.Header())
	}
	if rec.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("missing Referrer-Policy: %v", rec.Header())
	}
	if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'self'") || !strings.Contains(csp, "object-src 'none'") {
		t.Fatalf("unexpected CSP: %q", csp)
	}

	// 2. 現在の作業フォルダのアセットは application/octet-stream + attachment + nosniff + no-store で返る
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, AssetRoutePrefix+active.ID+"/"+a1.File, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for active workspace asset, got %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/octet-stream" {
		t.Fatalf("HTML payload was sniffed or wrong Content-Type: %q", ct)
	}
	if rec.Header().Get("Content-Disposition") != "attachment" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("missing asset protection headers: %v", rec.Header())
	}

	// 3. 別の作業フォルダのアセットは取得できない（404）
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, AssetRoutePrefix+other.ID+"/"+a2.File, nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for inactive workspace, got %d", rec.Code)
	}

	// 4. GET/HEAD 以外のメソッドは拒否する（405）
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, AssetRoutePrefix+active.ID+"/"+a1.File, nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405 for POST, got %d", rec.Code)
	}

	// 5. 不正なファイル名・パストラバーサルは 404
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, AssetRoutePrefix+active.ID+"/../evil.obj", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for traversal, got %d", rec.Code)
	}

	// 6. Web Worker 向けスクリプトは Emscripten embind 用の Worker CSP が付く（メイン画面には 'unsafe-eval' を付けない）
	if strings.Contains(ContentSecurityPolicy, "'unsafe-eval'") {
		t.Fatalf("main document CSP must not contain unsafe-eval: %q", ContentSecurityPolicy)
	}
	for _, req := range []*http.Request{
		func() *http.Request {
			r := httptest.NewRequest(http.MethodGet, "/assets/step.js", nil)
			r.Header.Set("Sec-Fetch-Dest", "worker")
			return r
		}(),
		httptest.NewRequest(http.MethodGet, "/assets/worker-abc123.js", nil),
	} {
		rec = httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if got := rec.Header().Get("Content-Security-Policy"); got != WorkerContentSecurityPolicy {
			t.Fatalf("expected WorkerContentSecurityPolicy for %s, got %q", req.URL.Path, got)
		}
	}

	// 7. 開発モード（enforceCSP=false）では CSP を付けず、その他のヘッダーは維持する
	devHandler := store.AssetHandler(func() string { return active.ID }, false, next)
	rec = httptest.NewRecorder()
	devHandler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Header().Get("Content-Security-Policy") != "" || rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unexpected dev headers: %v", rec.Header())
	}
}
