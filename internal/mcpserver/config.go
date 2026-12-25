package mcpserver

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// DefaultPort は待受ポートの既定値。クライアントの設定に書くため、起動ごとに変えない。
const DefaultPort = 47831

// Config はこの PC での接続設定。トークンを含むため、持ち運ぶ settings.json とは別のファイルに置く。
type Config struct {
	Enabled bool   `json:"enabled"`
	Port    int    `json:"port"`
	Token   string `json:"token"`
}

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
	if json.Unmarshal(b, &c) != nil || len(c.Token) < 32 {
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
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return fmt.Errorf("MCP の設定を保存できません: %w", err)
	}
	return nil
}
