// Package project はプロジェクトファイル（.m3r）の保存・読込と、
// 取り込みモデルを置く作業フォルダを扱う。
//
// .m3r は zip で、次の構成を持つ。
//
//	project.json        モデル・動作・レビュー・案などの文書（フロントエンドのスキーマ）
//	assets/<assetFile>  取り込んだ CAD ファイル（元データのまま）
//
// 取り込み元ファイルをそのまま同梱するため、別の PC でも同じ形状を再現できる。
package project

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const (
	// FormatID は project.json の format フィールドの値。
	FormatID = "machine-review-project"
	// FileExt はプロジェクトファイルの拡張子。
	FileExt = ".m3r"

	projectEntry = "project.json"
	assetsPrefix = "assets/"

	// 読込時の上限。壊れたファイルや意図しない巨大ファイルでメモリを使い切らないようにする。
	maxProjectJSON = 64 << 20 // 64 MiB
	maxAssetSize   = 2 << 30  // 2 GiB / ファイル
	maxTotalSize   = 8 << 30  // 8 GiB / プロジェクト
	maxEntries     = 10_000
)

// assetFilePattern は作業フォルダ内のファイル名として許す形式（内容ハッシュ＋拡張子）。
// パス区切りや「..」を含む名前を拒否し、zip slip を防ぐ。
var assetFilePattern = regexp.MustCompile(`^[a-f0-9]{16}\.(step|stp|glb|gltf|stl|obj)$`)

// ValidAssetFile は assetFile が作業フォルダ内のファイル名として妥当かを返す。
func ValidAssetFile(name string) bool {
	return assetFilePattern.MatchString(name)
}

// ErrInvalidProject は project.json が本アプリの形式でない場合に返す。
var ErrInvalidProject = errors.New("プロジェクトファイルの形式が正しくありません")

type projectHeader struct {
	Format  string `json:"format"`
	Version int    `json:"version"`
	Assets  []struct {
		File string `json:"file"`
	} `json:"assets"`
}

// ParseHeader は project.json の先頭情報と、参照している取込ファイル名を取り出す。
func ParseHeader(projectJSON []byte) (version int, assetFiles []string, err error) {
	var h projectHeader
	if err := json.Unmarshal(projectJSON, &h); err != nil {
		return 0, nil, fmt.Errorf("%w: JSON を解析できません: %v", ErrInvalidProject, err)
	}
	if h.Format != FormatID {
		return 0, nil, fmt.Errorf("%w: format が %q です", ErrInvalidProject, h.Format)
	}
	if h.Version < 1 {
		return 0, nil, fmt.Errorf("%w: version が不正です", ErrInvalidProject)
	}
	for _, a := range h.Assets {
		if !ValidAssetFile(a.File) {
			return 0, nil, fmt.Errorf("%w: 取込ファイル名 %q が不正です", ErrInvalidProject, a.File)
		}
		assetFiles = append(assetFiles, a.File)
	}
	return h.Version, assetFiles, nil
}

// WriteArchive は projectJSON と参照している取込ファイルを path に保存する。
//
// 途中で失敗しても既存ファイルを壊さないよう、同じフォルダの一時ファイルへ書き込み、
// 同期後に置き換える。置き換え前の内容は「<path>.bak」に残す。
func WriteArchive(path string, projectJSON []byte, assetsDir string) error {
	return writeArchive(path, projectJSON, assetsDir, func() (bool, error) { return true, nil })
}

// writeArchive は WriteArchive の本体。beforeReplace は既存ファイルを置き換える直前に呼び、
// 「<path>.bak」を今のファイルで更新するかを返す。エラーなら何も置き換えずに中止する。
func writeArchive(path string, projectJSON []byte, assetsDir string, beforeReplace func() (backup bool, err error)) error {
	_, assetFiles, err := ParseHeader(projectJSON)
	if err != nil {
		return err
	}
	// 読込時の上限を超えると、保存できても開けないファイルになる。案が増えて達する場合がある。
	if len(projectJSON) > maxProjectJSON {
		return errors.New("プロジェクトの内容が大きすぎるため保存できません（上限 64 MiB）。使わない案や部品を減らしてください")
	}
	// 先に全ての取込ファイルの存在を確かめ、欠けたまま保存しない。
	for _, f := range assetFiles {
		if _, err := os.Stat(filepath.Join(assetsDir, f)); err != nil {
			return fmt.Errorf("取込ファイル %s が作業フォルダに見つかりません: %w", f, err)
		}
	}

	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".m3r-save-*.tmp")
	if err != nil {
		return fmt.Errorf("保存先フォルダに書き込めません: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := func() { _ = tmp.Close(); _ = os.Remove(tmpName) }

	zw := zip.NewWriter(tmp)
	if err := writeEntry(zw, projectEntry, func(w io.Writer) error {
		_, err := w.Write(projectJSON)
		return err
	}); err != nil {
		cleanup()
		return err
	}
	seen := map[string]bool{}
	for _, f := range assetFiles {
		if seen[f] {
			continue
		}
		seen[f] = true
		if err := writeEntry(zw, assetsPrefix+f, func(w io.Writer) error {
			src, err := os.Open(filepath.Join(assetsDir, f))
			if err != nil {
				return err
			}
			defer src.Close()
			_, err = io.Copy(w, src)
			return err
		}); err != nil {
			cleanup()
			return err
		}
	}
	if err := zw.Close(); err != nil {
		cleanup()
		return fmt.Errorf("zip の書き込みに失敗しました: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return fmt.Errorf("ディスクへの書き込みに失敗しました: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}

	backup, err := beforeReplace()
	if err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	// 既存ファイルはバックアップとして残す（直前1世代）。
	if _, err := os.Stat(path); err == nil && backup {
		bak := path + ".bak"
		_ = os.Remove(bak)
		if err := copyFile(path, bak); err != nil {
			_ = os.Remove(tmpName)
			return fmt.Errorf("バックアップを作成できません: %w", err)
		}
	}
	if err := os.Rename(tmpName, path); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("保存ファイルを置き換えられません（他のアプリで開いていないか確認してください）: %w", err)
	}
	return nil
}

func writeEntry(zw *zip.Writer, name string, fn func(io.Writer) error) error {
	w, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate})
	if err != nil {
		return fmt.Errorf("%s を書き込めません: %w", name, err)
	}
	if err := fn(w); err != nil {
		return fmt.Errorf("%s を書き込めません: %w", name, err)
	}
	return nil
}

// ReadArchive は path のプロジェクトを読み、取込ファイルを assetsDir へ展開して project.json を返す。
func ReadArchive(path string, assetsDir string) ([]byte, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return nil, fmt.Errorf("%w: zip として開けません: %v", ErrInvalidProject, err)
	}
	defer zr.Close()
	if len(zr.File) > maxEntries {
		return nil, fmt.Errorf("%w: 含まれるファイルが多すぎます", ErrInvalidProject)
	}

	var projectJSON []byte
	var total uint64
	for _, f := range zr.File {
		if f.UncompressedSize64 > maxAssetSize {
			return nil, fmt.Errorf("%w: %s が大きすぎます", ErrInvalidProject, f.Name)
		}
		total += f.UncompressedSize64
		if total > maxTotalSize {
			return nil, fmt.Errorf("%w: 合計サイズが大きすぎます", ErrInvalidProject)
		}
		switch {
		case f.Name == projectEntry:
			b, err := readLimited(f, maxProjectJSON)
			if err != nil {
				return nil, err
			}
			projectJSON = b
		case strings.HasPrefix(f.Name, assetsPrefix):
			name := strings.TrimPrefix(f.Name, assetsPrefix)
			if !ValidAssetFile(name) {
				// 想定外の名前は展開しない（パストラバーサル対策）。
				continue
			}
			if err := extractTo(f, filepath.Join(assetsDir, name)); err != nil {
				return nil, err
			}
		}
	}
	if projectJSON == nil {
		return nil, fmt.Errorf("%w: project.json がありません", ErrInvalidProject)
	}
	_, assetFiles, err := ParseHeader(projectJSON)
	if err != nil {
		return nil, err
	}
	for _, a := range assetFiles {
		if _, err := os.Stat(filepath.Join(assetsDir, a)); err != nil {
			return nil, fmt.Errorf("%w: 取込ファイル %s が含まれていません", ErrInvalidProject, a)
		}
	}
	return projectJSON, nil
}

// ReadArchiveInto は path のプロジェクトを読み、その取込ファイルを作業中の ws へ加えて project.json を返す。
// 読めないファイルのときは ws を変えない。ws にある同じ名前（＝同じ内容）のファイルは置き換えない。
func (s *Store) ReadArchiveInto(path string, ws *Workspace) ([]byte, error) {
	tmp, err := s.NewWorkspace()
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmp.Dir)
	pj, err := ReadArchive(path, tmp.Dir)
	if err != nil {
		return nil, err
	}
	_, files, err := ParseHeader(pj)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		dst := filepath.Join(ws.Dir, f)
		if _, err := os.Stat(dst); err == nil {
			continue
		}
		src := filepath.Join(tmp.Dir, f)
		if _, err := os.Stat(src); errors.Is(err, os.ErrNotExist) {
			continue // 一覧に同じファイルが2回あり、移し終えている
		}
		if err := os.Rename(src, dst); err != nil {
			return nil, fmt.Errorf("取込ファイル %s を作業フォルダへ移せません: %w", f, err)
		}
	}
	return pj, nil
}

func readLimited(f *zip.File, limit int64) ([]byte, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, fmt.Errorf("%w: %s を読めません: %v", ErrInvalidProject, f.Name, err)
	}
	defer rc.Close()
	b, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err != nil {
		return nil, fmt.Errorf("%w: %s を読めません: %v", ErrInvalidProject, f.Name, err)
	}
	if int64(len(b)) > limit {
		return nil, fmt.Errorf("%w: %s が大きすぎます", ErrInvalidProject, f.Name)
	}
	return b, nil
}

func extractTo(f *zip.File, dst string) error {
	rc, err := f.Open()
	if err != nil {
		return fmt.Errorf("%w: %s を読めません: %v", ErrInvalidProject, f.Name, err)
	}
	defer rc.Close()
	tmp := dst + ".part"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, io.LimitReader(rc, maxAssetSize+1))
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("%w: %s を展開できません: %v", ErrInvalidProject, f.Name, err)
	}
	return os.Rename(tmp, dst)
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}
