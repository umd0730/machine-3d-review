package mcpserver

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const token = "0123456789abcdef0123456789abcdef"

var catalog = Catalog{Version: "1.0.0", Tools: []ToolDefinition{
	{Name: "read", Description: "読む", ReadOnly: true, InputSchema: json.RawMessage(`{"type":"object","properties":{},"additionalProperties":false}`)},
	{Name: "edit", Description: "変える", InputSchema: json.RawMessage(`{"type":"object","properties":{"x":{"type":"number"}},"required":["x"],"additionalProperties":false}`)},
}}

type bearer struct{ token string }

func (b bearer) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+b.token)
	return http.DefaultTransport.RoundTrip(r)
}

// newServer は、handle を画面側の代わりにしたサーバーと、接続済みクライアントを返す。
func newServer(t *testing.T, timeout time.Duration, handle func(Request) *Response) *mcp.ClientSession {
	t.Helper()
	var s *Server
	s = New(Options{Timeout: timeout, Emit: func(r Request) {
		go func() {
			if res := handle(r); res != nil {
				s.Resolve(r.ID, *res)
			}
		}()
	}})
	if err := s.SetCatalog(catalog); err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler(token))
	t.Cleanup(ts.Close)
	client := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	cs, err := client.Connect(context.Background(), &mcp.StreamableClientTransport{
		Endpoint: ts.URL + Path, HTTPClient: &http.Client{Transport: bearer{token}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cs.Close() })
	return cs
}

func text(t *testing.T, r *mcp.CallToolResult) string {
	t.Helper()
	if len(r.Content) == 0 {
		t.Fatal("内容がありません")
	}
	return r.Content[0].(*mcp.TextContent).Text
}

func TestCallRoundTrip(t *testing.T) {
	cs := newServer(t, 0, func(r Request) *Response {
		if r.Tool == "read" {
			return &Response{Data: json.RawMessage(`{"ok":true}`), Image: &Image{Data: "aGk=", MIMEType: "image/png"}}
		}
		return &Response{Error: "部品がありません：" + string(r.Arguments)}
	})
	ctx := context.Background()
	list, err := cs.ListTools(ctx, nil)
	if err != nil || len(list.Tools) != 2 || !list.Tools[0].Annotations.ReadOnlyHint && !list.Tools[1].Annotations.ReadOnlyHint {
		t.Fatalf("一覧が違います: %v %v", list, err)
	}
	res, err := cs.CallTool(ctx, &mcp.CallToolParams{Name: "read"})
	if err != nil || res.IsError || text(t, res) != `{"ok":true}` {
		t.Fatalf("結果が違います: %+v %v", res, err)
	}
	if img, ok := res.Content[1].(*mcp.ImageContent); !ok || string(img.Data) != "hi" || img.MIMEType != "image/png" {
		t.Fatalf("画像が違います: %+v", res.Content[1])
	}
	res, err = cs.CallTool(ctx, &mcp.CallToolParams{Name: "edit", Arguments: map[string]any{"x": 1}})
	if err != nil || !res.IsError || !strings.Contains(text(t, res), `{"x":1}`) {
		t.Fatalf("失敗が伝わりません: %+v %v", res, err)
	}
}

func TestInvalidArgumentsDoNotReachApp(t *testing.T) {
	var called atomic.Int32
	cs := newServer(t, 0, func(Request) *Response { called.Add(1); return &Response{} })
	for _, args := range []map[string]any{{}, {"x": "1"}, {"x": 1, "y": 2}} {
		res, err := cs.CallTool(context.Background(), &mcp.CallToolParams{Name: "edit", Arguments: args})
		if err != nil || !res.IsError {
			t.Fatalf("%v を受け付けました: %+v %v", args, res, err)
		}
	}
	if called.Load() != 0 {
		t.Fatal("不正な引数が画面側へ届きました")
	}
}

func TestTimeoutReportsUnknownResult(t *testing.T) {
	cs := newServer(t, 50*time.Millisecond, func(Request) *Response { return nil })
	res, err := cs.CallTool(context.Background(), &mcp.CallToolParams{Name: "edit", Arguments: map[string]any{"x": 1}})
	if err != nil || !res.IsError || !strings.Contains(text(t, res), "分かりません") {
		t.Fatalf("結果不明と伝えていません: %+v %v", res, err)
	}
}

func TestCallsRunOneAtATime(t *testing.T) {
	var running, peak atomic.Int32
	cs := newServer(t, 0, func(Request) *Response {
		if n := running.Add(1); n > peak.Load() {
			peak.Store(n)
		}
		time.Sleep(10 * time.Millisecond)
		running.Add(-1)
		return &Response{Data: json.RawMessage(`1`)}
	})
	done := make(chan error, 5)
	for range 5 {
		go func() {
			_, err := cs.CallTool(context.Background(), &mcp.CallToolParams{Name: "read"})
			done <- err
		}()
	}
	for range 5 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if peak.Load() != 1 {
		t.Fatalf("同時に %d 件実行しました", peak.Load())
	}
}

func TestRejectsUntrustedRequests(t *testing.T) {
	s := New(Options{Emit: func(Request) {}})
	if err := s.SetCatalog(catalog); err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler(token))
	defer ts.Close()
	body := `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`
	for name, c := range map[string]struct {
		auth, origin, host, fetchSite, fetchMode string
		emptyOrigin                              bool
		want                                     int
	}{
		"トークンなし":          {"", "", "", "", "", false, 401},
		"違うトークン":          {"Bearer " + strings.Repeat("x", 32), "", "", "", "", false, 401},
		"方式が違う":           {"Basic " + token, "", "", "", "", false, 401},
		"Webページ":          {"Bearer " + token, "https://evil.example", "", "", "", false, 403},
		"空のOriginヘッダー":    {"Bearer " + token, "", "", "", "", true, 403},
		"Sec-Fetch-Site":  {"Bearer " + token, "", "", "cross-site", "", false, 403},
		"Node fetch互換":    {"Bearer " + token, "", "", "", "cors", false, 200},
		"外部のホスト名":         {"Bearer " + token, "", "evil.example", "", "", false, 403},
		"正しいトークン":         {"Bearer " + token, "", "", "", "", false, 200},
	} {
		req, _ := http.NewRequest("POST", ts.URL+Path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json, text/event-stream")
		if c.auth != "" {
			req.Header.Set("Authorization", c.auth)
		}
		if c.origin != "" {
			req.Header.Set("Origin", c.origin)
		}
		if c.emptyOrigin {
			req.Header["Origin"] = []string{""}
		}
		if c.fetchSite != "" {
			req.Header.Set("Sec-Fetch-Site", c.fetchSite)
		}
		if c.fetchMode != "" {
			req.Header.Set("Sec-Fetch-Mode", c.fetchMode)
		}
		if c.host != "" {
			req.Host = c.host
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		_ = res.Body.Close()
		if res.StatusCode != c.want {
			t.Errorf("%s: %d（期待 %d）", name, res.StatusCode, c.want)
		}
		cc := res.Header.Get("Cache-Control")
		if res.Header.Get("X-Content-Type-Options") != "nosniff" || (!strings.Contains(cc, "no-store") && !strings.Contains(cc, "no-cache")) {
			t.Errorf("%s: セキュリティヘッダー不足: %v", name, res.Header)
		}
	}
}

func TestStartStop(t *testing.T) {
	busy, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := busy.Addr().(*net.TCPAddr).Port
	s := New(Options{Emit: func(Request) {}})
	if err := s.Start(port, token); err == nil || s.Running() {
		t.Fatal("使用中のポートで開始できたことになっています")
	}
	_ = busy.Close()
	if err := s.Start(port, strings.Repeat("a", 32)+`";calc`); err == nil || s.Running() {
		t.Fatal("危険な文字を含むトークンで開始できました")
	}
	for range 2 { // 起動中の再設定でも、同じポートで始められる
		if err := s.Start(port, token); err != nil {
			t.Fatal(err)
		}
	}
	s.Stop()
	if s.Running() {
		t.Fatal("止まっていません")
	}
	if c, err := net.Dial("tcp", busy.Addr().String()); err == nil {
		_ = c.Close()
		t.Fatal("停止後も接続できます")
	}
}

func TestConfig(t *testing.T) {
	p := filepath.Join(t.TempDir(), "sub", "mcp.json")
	c, err := LoadConfig(p)
	if err != nil || c.Enabled || c.Port != DefaultPort || len(c.Token) != 64 {
		t.Fatalf("既定値が違います: %+v %v", c, err)
	}
	c.Enabled, c.Port = true, 50000
	if err := SaveConfig(p, c); err != nil {
		t.Fatal(err)
	}
	if got, err := LoadConfig(p); err != nil || got != c {
		t.Fatalf("保存した内容と違います: %+v %v", got, err)
	}
	// トークンがない、またはヘッダー・シェル・TOML で危険な文字が混ざった設定
	for _, bad := range []string{
		"",
		strings.Repeat("0", 40) + "\\u0001",
		strings.Repeat("あ", 40),
		strings.Repeat("a", 32) + `\" ; calc`,
		strings.Repeat("a", 32) + `$(whoami)`,
		strings.Repeat("a", 32) + "`id`",
	} {
		if err := os.WriteFile(p, []byte(`{"enabled":true,"token":"`+bad+`"}`), 0o600); err != nil {
			t.Fatal(err)
		}
		if got, _ := LoadConfig(p); got.Enabled || len(got.Token) != 64 {
			t.Fatalf("使えないトークン %q の設定を有効として扱いました: %+v", bad, got)
		}
	}
}
