package services

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"

	"machinereview/internal/mcpserver"
)

// MCPRequestEvent は、外部 AI からの操作を画面側へ渡すイベント名。結果は MCPService.Respond で返る。
const MCPRequestEvent = "mcp:request"

// MCPService は外部 AI（Codex・Claude Code など）との接続を管理する。
type MCPService struct {
	server     *mcpserver.Server
	configPath string

	mu         sync.Mutex
	config     mcpserver.Config
	registered bool   // 画面側がツールを登録したか。登録までは待ち受けない
	problem    string // 待受を始められなかった理由
}

// MCPStatus は設定画面に表示する接続状態。
type MCPStatus struct {
	Enabled bool   `json:"enabled"` // 利用者が有効にしているか
	Running bool   `json:"running"` // 実際に待ち受けているか
	Port    int    `json:"port"`
	URL     string `json:"url"`
	Token   string `json:"token"`
	Error   string `json:"error"`
}

// NewMCPService は dataDir の設定を読み、待受前のサービスを作る。
func NewMCPService(dataDir string) *MCPService {
	s := &MCPService{configPath: filepath.Join(dataDir, "mcp.json")}
	config, err := mcpserver.LoadConfig(s.configPath)
	s.config = config
	if err != nil {
		s.problem = err.Error()
	}
	s.server = mcpserver.New(mcpserver.Options{Emit: func(r mcpserver.Request) {
		application.Get().Event.Emit(MCPRequestEvent, r)
	}})
	return s
}

// ServiceShutdown はアプリの終了時に待受を止める。
func (s *MCPService) ServiceShutdown() error {
	s.server.Stop()
	return nil
}

// Status は現在の接続状態を返す。
func (s *MCPService) Status() MCPStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.status()
}

func (s *MCPService) status() MCPStatus {
	return MCPStatus{
		Enabled: s.config.Enabled,
		Running: s.server.Running(),
		Port:    s.config.Port,
		URL:     fmt.Sprintf("http://127.0.0.1:%d%s", s.config.Port, mcpserver.Path),
		Token:   s.config.Token,
		Error:   s.problem,
	}
}

// Register は画面側のツール一覧を受け取り、有効に設定されていれば待受を始める。
func (s *MCPService) Register(catalogJSON string) (MCPStatus, error) {
	var c mcpserver.Catalog
	if err := json.Unmarshal([]byte(catalogJSON), &c); err != nil {
		return MCPStatus{}, fmt.Errorf("ツール一覧を読めません: %w", err)
	}
	if err := s.server.SetCatalog(c); err != nil {
		return MCPStatus{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.registered = true
	// 画面の再読込では、つながっているクライアントを切らない
	if !s.server.Running() {
		s.restart()
	}
	return s.status(), nil
}

// SetEnabled は接続の受付を切り替え、次の起動でも同じ状態にする。
func (s *MCPService) SetEnabled(enabled bool) (MCPStatus, error) {
	return s.update(func(c *mcpserver.Config) { c.Enabled = enabled })
}

// SetPort は待受ポートを変える。
func (s *MCPService) SetPort(port int) (MCPStatus, error) {
	if !mcpserver.ValidPort(port) {
		return MCPStatus{}, fmt.Errorf("ポート番号は 1024〜65535 で指定してください")
	}
	return s.update(func(c *mcpserver.Config) { c.Port = port })
}

// RegenerateToken は接続トークンを作り直す。以前のトークンは使えなくなる。
func (s *MCPService) RegenerateToken() (MCPStatus, error) {
	return s.update(func(c *mcpserver.Config) { c.Token = mcpserver.NewToken() })
}

// Respond は画面側の処理結果を、待っている AI へ返す。
func (s *MCPService) Respond(id string, responseJSON string) error {
	var r mcpserver.Response
	if err := json.Unmarshal([]byte(responseJSON), &r); err != nil {
		r = mcpserver.Response{Error: "アプリの応答を読めませんでした: " + err.Error()}
	}
	s.server.Resolve(id, r)
	return nil
}

func (s *MCPService) update(change func(*mcpserver.Config)) (MCPStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.config
	change(&next)
	if !next.Enabled {
		// 設定を保存できない場合でも、無効にする操作だけは必ず反映する
		s.server.Stop()
	}
	if err := mcpserver.SaveConfig(s.configPath, next); err != nil {
		return s.status(), err
	}
	s.config = next
	s.restart()
	return s.status(), nil
}

// restart は設定に合わせて待受を始め直す。失敗の理由は状態として画面に出す。
func (s *MCPService) restart() {
	s.problem = ""
	if !s.config.Enabled || !s.registered {
		s.server.Stop()
		return
	}
	if err := s.server.Start(s.config.Port, s.config.Token); err != nil {
		s.problem = err.Error()
	}
}
