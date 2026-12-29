package mcpserver

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
)

// DefaultPort は待受ポートの既定値。クライアントの設定に書くため、起動ごとに変えない。
const DefaultPort = 47831

// Config はこの PC での接続設定。トークンを含むため、持ち運ぶ settings.json とは別のファイルに置く。
type Config struct {
	Enabled bool   `json:"enabled"`
	Port    int    `json:"port"`
	Token   string `json:"token"`
}

// tokenPattern は、HTTP ヘッダー・シェルコマンド・TOML 設定にそのまま安全に書けるトークン形式。
var tokenPattern = regexp.MustCompile(`^[A-Za-z0-9._~-]{32,256}$`)

// ValidToken は接続トークンとして安全な形式かを返す。
func ValidToken(token string) bool { return tokenPattern.MatchString(token) }

// NewToken は推測できない接続トークンを作る。
func NewToken() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b) // crypto/rand.Read は失敗時に戻らない
	return hex.EncodeToString(b)
}

// ValidPort は待受に使えるポート番号かを返す。
func ValidPort(p int) bool { return p >= 1024 && p <= 65535 }

// LoadConfig は path の設定を読む。無い・壊れている場合は、無効の状態で新しいトークンを作る。
func LoadConfig(path string) (Config, error) {
	def := Config{Port: DefaultPort, Token: NewToken()}
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return def, nil
	}
	if err != nil {
		return def, fmt.Errorf("MCP の設定を読めません: %w", err)
	}
	var c Config
	if json.Unmarshal(b, &c) != nil || !ValidToken(c.Token) {
		return def, nil
	}
	if !ValidPort(c.Port) {
		c.Port = DefaultPort
	}
	return c, nil
}

// SaveConfig は設定を置き換える。トークンを含むため、本人だけが読める権限で書く。
func SaveConfig(path string, c Config) error {
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	tmp, err := os.CreateTemp(dir, ".mcp-*.tmp")
	if err != nil {
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := func() { _ = tmp.Close(); _ = os.Remove(tmpName) }
	if err := tmp.Chmod(0o600); err != nil {
		cleanup()
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	if _, err := tmp.Write(b); err != nil {
		cleanup()
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	if err := os.Rename(tmpName, path); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	return nil
}
