package project

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Store はアプリのローカルデータ（作業フォルダ・復旧データ）の置き場所を管理する。
type Store struct {
	Root string
}

// NewStore は root 配下にフォルダを用意した Store を返す。
func NewStore(root string) (*Store, error) {
	for _, d := range []string{root, filepath.Join(root, "workspaces")} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return nil, fmt.Errorf("作業フォルダを作成できません: %w", err)
		}
	}
	return &Store{Root: root}, nil
}

// Workspace は開いているプロジェクト1件分の取込ファイル置き場。
type Workspace struct {
	ID  string
	Dir string
}

// NewWorkspace は空の作業フォルダを作る。
func (s *Store) NewWorkspace() (*Workspace, error) {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return nil, err
	}
	id := time.Now().Format("20060102-150405") + "-" + hex.EncodeToString(b[:])
	dir := filepath.Join(s.Root, "workspaces", id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("作業フォルダを作成できません: %w", err)
	}
	return &Workspace{ID: id, Dir: dir}, nil
}

// OpenWorkspace は既存の作業フォルダを開く（復旧時に使う）。
func (s *Store) OpenWorkspace(id string) (*Workspace, error) {
	if id == "" || strings.ContainsAny(id, `/\.`) {
		return nil, errors.New("作業フォルダ名が不正です")
	}
	dir := filepath.Join(s.Root, "workspaces", id)
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		return nil, fmt.Errorf("作業フォルダ %s が見つかりません", id)
	}
	return &Workspace{ID: id, Dir: dir}, nil
}

// CleanupWorkspaces は keep 以外で olderThan より古い作業フォルダを削除する。
func (s *Store) CleanupWorkspaces(keep map[string]bool, olderThan time.Duration) {
	entries, err := os.ReadDir(filepath.Join(s.Root, "workspaces"))
	if err != nil {
		return
	}
	for _, e := range entries {
		if !e.IsDir() || keep[e.Name()] {
			continue
		}
		info, err := e.Info()
		if err != nil || time.Since(info.ModTime()) < olderThan {
			continue
		}
		_ = os.RemoveAll(filepath.Join(s.Root, "workspaces", e.Name()))
	}
}

// ImportedAsset は作業フォルダへ取り込んだファイルの情報。
type ImportedAsset struct {
	File     string `json:"file"`     // 作業フォルダ内のファイル名（内容ハッシュ＋拡張子）
	Name     string `json:"name"`     // 元のファイル名
	Format   string `json:"format"`   // step / glb / gltf / stl / obj
	Size     int64  `json:"size"`     // バイト数
	SHA256   string `json:"sha256"`   // 内容ハッシュ（全桁）
	Imported string `json:"imported"` // 取込日時（RFC3339）
}

// FormatFromExt は拡張子から取込形式を判定する。対応外なら空文字を返す。
func FormatFromExt(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".step", ".stp":
		return "step"
	case ".glb":
		return "glb"
	case ".gltf":
		return "gltf"
	case ".stl":
		return "stl"
	case ".obj":
		return "obj"
	}
	return ""
}

// ImportFile は src を作業フォルダへ複製する。同じ内容のファイルは1つにまとめる。
func (w *Workspace) ImportFile(src string) (*ImportedAsset, error) {
	if err := checkImportFormat(src); err != nil {
		return nil, err
	}
	in, err := os.Open(src)
	if err != nil {
		return nil, fmt.Errorf("ファイルを開けません: %w", err)
	}
	defer in.Close()
	st, err := in.Stat()
	if err != nil {
		return nil, err
	}
	if st.Size() > maxAssetSize {
		return nil, fmt.Errorf("ファイルが大きすぎます（上限 2 GiB）")
	}
	return w.ImportReader(src, in)
}

func checkImportFormat(name string) error {
	if FormatFromExt(name) == "" {
		return fmt.Errorf("対応していない形式です（%s）。STEP・GLB・STL・OBJ を選んでください", filepath.Ext(name))
	}
	return nil
}

// ImportReader は in の内容を、name の拡張子の形式として作業フォルダへ保存する。
func (w *Workspace) ImportReader(name string, in io.Reader) (*ImportedAsset, error) {
	if err := checkImportFormat(name); err != nil {
		return nil, err
	}
	tmp, err := os.CreateTemp(w.Dir, ".import-*.part")
	if err != nil {
		return nil, err
	}
	h := sha256.New()
	size, err := io.Copy(io.MultiWriter(tmp, h), io.LimitReader(in, maxAssetSize+1))
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(tmp.Name())
		return nil, fmt.Errorf("ファイルを複製できません: %w", err)
	}
	if size > maxAssetSize {
		_ = os.Remove(tmp.Name())
		return nil, errors.New("ファイルが大きすぎます（上限 2 GiB）")
	}
	sum := hex.EncodeToString(h.Sum(nil))
	ext := strings.ToLower(filepath.Ext(name))
	if ext == ".stp" {
		ext = ".step"
	}
	file := sum[:16] + ext
	dst := filepath.Join(w.Dir, file)
	if _, err := os.Stat(dst); err == nil {
		_ = os.Remove(tmp.Name())
	} else if err := os.Rename(tmp.Name(), dst); err != nil {
		_ = os.Remove(tmp.Name())
		return nil, err
	}
	return &ImportedAsset{
		File:     file,
		Name:     filepath.Base(name),
		Format:   FormatFromExt(name),
		Size:     size,
		SHA256:   sum,
		Imported: time.Now().Format(time.RFC3339),
	}, nil
}

// AssetPath は作業フォルダ内のファイルの絶対パスを返す。名前が不正ならエラー。
func (w *Workspace) AssetPath(file string) (string, error) {
	if !ValidAssetFile(file) {
		return "", errors.New("ファイル名が不正です")
	}
	return filepath.Join(w.Dir, file), nil
}

// Recovery は異常終了時の復旧用に定期保存する内容。
type Recovery struct {
	SavedAt     string          `json:"savedAt"`
	FilePath    string          `json:"filePath"` // 元のプロジェクトファイル（未保存なら空）
	WorkspaceID string          `json:"workspaceId"`
	Project     json.RawMessage `json:"project"`
}

func (s *Store) recoveryPath() string { return filepath.Join(s.Root, "recovery.json") }

// WriteRecovery は復旧データを書き込む（一時ファイル経由で置き換え）。
func (s *Store) WriteRecovery(r Recovery) error {
	if _, _, err := ParseHeader(r.Project); err != nil {
		return err
	}
	b, err := json.Marshal(r)
	if err != nil {
		return err
	}
	return writeFileAtomic(s.recoveryPath(), b, 0o600)
}

// ReadRecovery は復旧データを読む。ない場合は nil, nil を返す。
func (s *Store) ReadRecovery() (*Recovery, error) {
	b, err := os.ReadFile(s.recoveryPath())
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var r Recovery
	if err := json.Unmarshal(b, &r); err != nil {
		return nil, fmt.Errorf("復旧データが壊れています: %w", err)
	}
	return &r, nil
}

// ClearRecovery は復旧データを削除する。
func (s *Store) ClearRecovery() error {
	err := os.Remove(s.recoveryPath())
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// RecentFiles は最近使ったファイルの一覧を扱う。
func (s *Store) recentPath() string { return filepath.Join(s.Root, "recent.json") }

// ReadRecent は最近使ったファイル（新しい順）を返す。存在しないファイルは除く。
func (s *Store) ReadRecent() []string {
	b, err := os.ReadFile(s.recentPath())
	if err != nil {
		return []string{}
	}
	var list []string
	if json.Unmarshal(b, &list) != nil {
		return []string{}
	}
	out := []string{}
	for _, p := range list {
		if _, err := os.Stat(p); err == nil {
			out = append(out, p)
		}
	}
	return out
}

// AddRecent は path を最近使ったファイルの先頭に加える（最大10件）。
func (s *Store) AddRecent(path string) {
	list := []string{path}
	for _, p := range s.ReadRecent() {
		if p != path && len(list) < 10 {
			list = append(list, p)
		}
	}
	b, _ := json.Marshal(list)
	_ = writeFileAtomic(s.recentPath(), b, 0o600)
}

func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := func() { _ = tmp.Close(); _ = os.Remove(tmpName) }
	if err := tmp.Chmod(perm); err != nil {
		cleanup()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}
