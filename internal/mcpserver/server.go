// Package mcpserver は、外部 AI からの MCP 要求を受け、画面側（フロントエンド）へ中継する。
//
// 編集中の文書と 3D 表示は画面側にあるため、ツールの定義と処理も画面側に置く。
// このパッケージは通信・認証・入力の検査・応答待ちだけを担い、Wails に依存しない。
package mcpserver

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Path は MCP の接続先パス。
const Path = "/mcp"

// ToolDefinition は画面側が登録するツールの定義。
type ToolDefinition struct {
	Name        string          `json:"name"`
	Title       string          `json:"title"`
	Description string          `json:"description"`
	InputSchema json.RawMessage `json:"inputSchema"`
	ReadOnly    bool            `json:"readOnly"`
	Destructive bool            `json:"destructive"`
}

// Catalog は画面側が起動時に登録する内容。
type Catalog struct {
	Version      string           `json:"version"`
	Instructions string           `json:"instructions"`
	Tools        []ToolDefinition `json:"tools"`
}

// Request は画面側へ渡す 1 回のツール呼び出し。
type Request struct {
	ID        string          `json:"id"`
	Tool      string          `json:"tool"`
	Arguments json.RawMessage `json:"arguments"`
	// ExpiresAt を過ぎた要求は、呼び出し元が諦めているため画面側で実行しない（Unix ミリ秒）。
	ExpiresAt int64 `json:"expiresAt"`
}

// Image はツールが返す画像（base64）。
type Image struct {
	Data     string `json:"data"`
	MIMEType string `json:"mimeType"`
}

// Response は画面側からの結果。Error が空でなければ失敗。
type Response struct {
	Data  json.RawMessage `json:"data"`
	Image *Image          `json:"image"`
	Error string          `json:"error"`
}

// Options はサーバーの動作設定。
type Options struct {
	// Emit は要求を画面側へ送る。結果は Resolve で受け取る。
	Emit func(Request)
	// Timeout は画面側の応答を待つ時間。0 なら 60 秒。
	Timeout time.Duration
}

type tool struct {
	def    ToolDefinition
	schema *jsonschema.Resolved
}

// Server は 1 つの待受と、画面側への中継を管理する。
type Server struct {
	opts Options

	// life は待受の開始・停止が重ならないようにする。
	life sync.Mutex
	http *http.Server
	ln   net.Listener

	mu      sync.Mutex
	info    Catalog // Tools は使わない
	tools   []tool
	pending map[string]chan Response
	seq     uint64

	// turn は画面側の処理を 1 件ずつにする（編集の割り込みを防ぐ）。
	turn chan struct{}
}

// New は待受前のサーバーを作る。
func New(opts Options) *Server {
	if opts.Timeout == 0 {
		opts.Timeout = 60 * time.Second
	}
	return &Server{opts: opts, pending: map[string]chan Response{}, turn: make(chan struct{}, 1)}
}

// SetCatalog は公開するツールを置き換える。起動中なら次の要求から反映する。
func (s *Server) SetCatalog(c Catalog) error {
	defs := c.Tools
	if len(defs) == 0 {
		return errors.New("公開するツールがありません")
	}
	tools := make([]tool, 0, len(defs))
	seen := map[string]bool{}
	for _, d := range defs {
		if d.Name == "" || seen[d.Name] {
			return fmt.Errorf("ツール名「%s」が空か重複しています", d.Name)
		}
		seen[d.Name] = true
		var schema jsonschema.Schema
		if err := json.Unmarshal(d.InputSchema, &schema); err != nil {
			return fmt.Errorf("ツール %s の入力スキーマを読めません: %w", d.Name, err)
		}
		if schema.Type != "object" {
			return fmt.Errorf("ツール %s の入力スキーマは object にしてください", d.Name)
		}
		resolved, err := schema.Resolve(nil)
		if err != nil {
			return fmt.Errorf("ツール %s の入力スキーマが不正です: %w", d.Name, err)
		}
		tools = append(tools, tool{def: d, schema: resolved})
	}
	s.mu.Lock()
	s.info = Catalog{Version: c.Version, Instructions: c.Instructions}
	s.tools = tools
	s.mu.Unlock()
	return nil
}

// Running は待受中かを返す。
func (s *Server) Running() bool {
	s.life.Lock()
	defer s.life.Unlock()
	return s.http != nil
}

// Start は 127.0.0.1:port で待ち受ける。すでに待受中なら、止めてから新しい設定で始める。
func (s *Server) Start(port int, token string) error {
	if !ValidToken(token) {
		return errors.New("接続トークンの形式が正しくありません")
	}
	s.life.Lock()
	defer s.life.Unlock()
	s.stopLocked()

	// 外部の PC から届かないよう、ループバックだけで待ち受ける
	ln, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		return fmt.Errorf("ポート %d で待ち受けできません。ほかのアプリが使っている場合は番号を変えてください: %w", port, err)
	}
	srv := &http.Server{
		Handler:           s.Handler(token),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
	s.http, s.ln = srv, ln
	go func() { _ = srv.Serve(ln) }()
	return nil
}

// Stop は待受を止め、処理中の接続も切る。
func (s *Server) Stop() {
	s.life.Lock()
	defer s.life.Unlock()
	s.stopLocked()
}

func (s *Server) stopLocked() {
	if s.http != nil {
		_ = s.http.Close()
		// 開始直後は Serve がまだ ln を受け取っておらず、http の Close だけでは閉じないことがある
		_ = s.ln.Close()
		s.http, s.ln = nil, nil
	}
}

// Handler は認証付きの MCP エンドポイントを返す。
func (s *Server) Handler(token string) http.Handler {
	// セッションを持たないため、アプリを再起動してもクライアントは同じ設定で使い続けられる。
	// localhost 以外の Host（DNS リバインディング）は SDK が拒否する。
	inner := mcp.NewStreamableHTTPHandler(
		func(*http.Request) *mcp.Server { return s.build() },
		&mcp.StreamableHTTPOptions{Stateless: true, PropagateRequestCancellation: true},
	)
	want := sha256.Sum256([]byte(token))
	mux := http.NewServeMux()
	mux.HandleFunc(Path, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// MCP クライアントは Origin や Sec-Fetch-Site を付けない。Web ページからの要求は、トークンの有無によらず断る
		// （Node.js の fetch は Sec-Fetch-Mode: cors を既定で付けるため、Sec-Fetch-Mode だけでは拒否しない）
		if len(r.Header.Values("Origin")) > 0 || len(r.Header.Values("Sec-Fetch-Site")) > 0 {
			http.Error(w, "browser requests are not allowed", http.StatusForbidden)
			return
		}
		scheme, got, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		sum := sha256.Sum256([]byte(got))
		if !strings.EqualFold(scheme, "Bearer") || subtle.ConstantTimeCompare(sum[:], want[:]) != 1 {
			w.Header().Set("WWW-Authenticate", "Bearer")
			http.Error(w, "invalid or missing bearer token", http.StatusUnauthorized)
			return
		}
		inner.ServeHTTP(w, r)
	})
	return mux
}

func (s *Server) build() *mcp.Server {
	s.mu.Lock()
	info, tools := s.info, s.tools
	s.mu.Unlock()
	srv := mcp.NewServer(
		&mcp.Implementation{Name: "machine-review", Title: "Machine Review", Version: info.Version},
		&mcp.ServerOptions{Instructions: info.Instructions},
	)
	closed := false
	for _, t := range tools {
		destructive := t.def.Destructive
		srv.AddTool(&mcp.Tool{
			Name:        t.def.Name,
			Title:       t.def.Title,
			Description: t.def.Description,
			InputSchema: t.def.InputSchema,
			Annotations: &mcp.ToolAnnotations{ReadOnlyHint: t.def.ReadOnly, DestructiveHint: &destructive, OpenWorldHint: &closed},
		}, func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			return s.call(ctx, t, req.Params.Arguments), nil
		})
	}
	return srv
}

func failure(format string, args ...any) *mcp.CallToolResult {
	return &mcp.CallToolResult{IsError: true, Content: []mcp.Content{&mcp.TextContent{Text: fmt.Sprintf(format, args...)}}}
}

func (s *Server) call(ctx context.Context, t tool, args json.RawMessage) *mcp.CallToolResult {
	if len(args) == 0 || string(args) == "null" {
		args = json.RawMessage("{}")
	}
	var value any
	if err := json.Unmarshal(args, &value); err != nil {
		return failure("引数を JSON として読めません: %v", err)
	}
	if err := t.schema.Validate(value); err != nil {
		return failure("引数が正しくありません: %v", err)
	}

	ctx, cancel := context.WithTimeout(ctx, s.opts.Timeout)
	defer cancel()
	select {
	case s.turn <- struct{}{}:
		defer func() { <-s.turn }()
	case <-ctx.Done():
		return failure("前の処理が終わらないため実行しませんでした。少し待ってから、もう一度実行してください")
	}

	ch := make(chan Response, 1)
	s.mu.Lock()
	s.seq++
	id := strconv.FormatUint(s.seq, 10)
	s.pending[id] = ch
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.pending, id)
		s.mu.Unlock()
	}()

	deadline, _ := ctx.Deadline()
	s.opts.Emit(Request{ID: id, Tool: t.def.Name, Arguments: args, ExpiresAt: deadline.UnixMilli()})

	select {
	case res := <-ch:
		return toResult(res)
	case <-ctx.Done():
		if t.def.ReadOnly {
			return failure("アプリから応答がありません。画面の状態を確認してから、もう一度実行してください")
		}
		return failure("アプリから応答がなく、変更が反映されたか分かりません。get_project で revision と履歴を確認してから続けてください")
	}
}

func toResult(res Response) *mcp.CallToolResult {
	if res.Error != "" {
		return failure("%s", res.Error)
	}
	out := &mcp.CallToolResult{}
	if len(res.Data) > 0 {
		out.Content = append(out.Content, &mcp.TextContent{Text: string(res.Data)})
	}
	if res.Image != nil {
		b, err := base64.StdEncoding.DecodeString(res.Image.Data)
		if err != nil {
			return failure("画像を読めません: %v", err)
		}
		out.Content = append(out.Content, &mcp.ImageContent{Data: b, MIMEType: res.Image.MIMEType})
	}
	return out
}

// Resolve は画面側の結果を、待っている呼び出しへ渡す。待つ側がいなければ false。
func (s *Server) Resolve(id string, res Response) bool {
	s.mu.Lock()
	ch, ok := s.pending[id]
	delete(s.pending, id)
	s.mu.Unlock()
	if ok {
		ch <- res
	}
	return ok
}
