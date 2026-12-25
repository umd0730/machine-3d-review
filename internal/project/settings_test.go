package project

import (
	"encoding/json"
	"os"
	"strconv"
	"sync"
	"testing"
)

func TestSettingsSurviveRestart(t *testing.T) {
	root := t.TempDir()
	s, _ := NewStore(root)
	if v, err := s.ReadSettings(); err != nil || len(v) != 0 {
		t.Fatalf("初回は空の設定になるはず: %v %v", v, err)
	}
	if err := s.WriteSetting("theme", json.RawMessage(`"light"`)); err != nil {
		t.Fatal(err)
	}
	if err := s.WriteSetting("colors", json.RawMessage(`{"saved":["#112233"]}`)); err != nil {
		t.Fatal(err)
	}
	again, _ := NewStore(root)
	v, err := again.ReadSettings()
	if err != nil || string(v["theme"]) != `"light"` || len(v["colors"]) == 0 {
		t.Fatalf("設定が残っていない: %v %v", v, err)
	}
	if err := s.WriteSetting("theme", json.RawMessage(`{`)); err == nil {
		t.Fatal("不正な値は拒否するはず")
	}
}

func TestSettingsBrokenFileIsKeptAside(t *testing.T) {
	s, _ := NewStore(t.TempDir())
	if err := os.WriteFile(s.settingsPath(), []byte(`{"theme":`), 0o644); err != nil {
		t.Fatal(err)
	}
	if v, err := s.ReadSettings(); err != nil || len(v) != 0 {
		t.Fatalf("壊れた設定は空として扱うはず: %v %v", v, err)
	}
	if b, err := os.ReadFile(s.settingsPath() + ".broken"); err != nil || string(b) != `{"theme":` {
		t.Fatalf("元の内容を退避するはず: %q %v", b, err)
	}
}

func TestSettingsConcurrentWritesKeepAllKeys(t *testing.T) {
	s, _ := NewStore(t.TempDir())
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Go(func() {
			if err := s.WriteSetting("k"+strconv.Itoa(i), json.RawMessage("1")); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if v, _ := s.ReadSettings(); len(v) != 20 {
		t.Fatalf("同時に保存した項目が失われた: %d 件", len(v))
	}
}
