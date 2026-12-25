package project

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

// settingsMu は設定ファイルの「読んで書き戻す」処理が重ならないようにする。
var settingsMu sync.Mutex

func (s *Store) settingsPath() string { return filepath.Join(s.Root, "settings.json") }

// ReadSettings は利用者の設定（テーマ・作成者名・登録色など）を項目ごとに返す。
// ファイルが壊れている場合は settings.json.broken に退避し、空の設定として続ける。
func (s *Store) ReadSettings() (map[string]json.RawMessage, error) {
	settingsMu.Lock()
	defer settingsMu.Unlock()
	return s.readSettings()
}

func (s *Store) readSettings() (map[string]json.RawMessage, error) {
	b, err := os.ReadFile(s.settingsPath())
	if errors.Is(err, os.ErrNotExist) {
		return map[string]json.RawMessage{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("設定を読めません: %w", err)
	}
	var v map[string]json.RawMessage
	if json.Unmarshal(b, &v) != nil || v == nil {
		if err := os.Rename(s.settingsPath(), s.settingsPath()+".broken"); err != nil {
			return nil, fmt.Errorf("壊れた設定ファイルを退避できません: %w", err)
		}
		return map[string]json.RawMessage{}, nil
	}
	return v, nil
}

// WriteSetting は設定を1項目だけ書き換える。ほかの項目と、このバージョンが知らない項目は残す。
func (s *Store) WriteSetting(key string, value json.RawMessage) error {
	if key == "" || !json.Valid(value) {
		return errors.New("設定の内容が不正です")
	}
	settingsMu.Lock()
	defer settingsMu.Unlock()
	v, err := s.readSettings()
	if err != nil {
		return err
	}
	v[key] = value
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.settingsPath() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return fmt.Errorf("設定を保存できません: %w", err)
	}
	if err := os.Rename(tmp, s.settingsPath()); err != nil {
		return fmt.Errorf("設定を保存できません: %w", err)
	}
	return nil
}
