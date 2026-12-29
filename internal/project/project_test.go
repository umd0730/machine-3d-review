package project

import (
	"archive/zip"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func sampleJSON(assets ...string) []byte {
	var parts []string
	for _, a := range assets {
		parts = append(parts, `{"file":"`+a+`"}`)
	}
	return []byte(`{"format":"machine-review-project","version":1,"assets":[` + strings.Join(parts, ",") + `],"nodes":[]}`)
}

func TestImportSaveAndReopen(t *testing.T) {
	store, err := NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ws, err := store.NewWorkspace()
	if err != nil {
		t.Fatal(err)
	}
	src := filepath.Join(t.TempDir(), "Part.STP")
	if err := os.WriteFile(src, []byte("ISO-10303-21;"), 0o644); err != nil {
		t.Fatal(err)
	}
	asset, err := ws.ImportFile(src)
	if err != nil {
		t.Fatal(err)
	}
	if asset.Format != "step" || !strings.HasSuffix(asset.File, ".step") || asset.Name != "Part.STP" {
		t.Fatalf("unexpected asset %+v", asset)
	}
	// 同じ内容の再取込は同じファイル名になる
	again, err := ws.ImportFile(src)
	if err != nil || again.File != asset.File {
		t.Fatalf("dedupe failed: %v %+v", err, again)
	}

	out := filepath.Join(t.TempDir(), "p.m3r")
	if err := WriteArchive(out, sampleJSON(asset.File), ws.Dir); err != nil {
		t.Fatal(err)
	}
	// 2回目の保存で .bak が残る
	if err := WriteArchive(out, sampleJSON(asset.File), ws.Dir); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(out + ".bak"); err != nil {
		t.Fatalf("backup missing: %v", err)
	}

	ws2, _ := store.NewWorkspace()
	pj, err := ReadArchive(out, ws2.Dir)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(pj), asset.File) {
		t.Fatalf("project json mismatch: %s", pj)
	}
	b, err := os.ReadFile(filepath.Join(ws2.Dir, asset.File))
	if err != nil || string(b) != "ISO-10303-21;" {
		t.Fatalf("asset not restored: %v %q", err, b)
	}
}

func TestWriteArchiveRejectsMissingAssetAndKeepsOldFile(t *testing.T) {
	dir := t.TempDir()
	out := filepath.Join(dir, "p.m3r")
	if err := os.WriteFile(out, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	err := WriteArchive(out, sampleJSON("0123456789abcdef.glb"), dir)
	if err == nil {
		t.Fatal("expected error for missing asset")
	}
	b, _ := os.ReadFile(out)
	if string(b) != "old" {
		t.Fatal("existing file must stay untouched on failure")
	}
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".tmp") {
			t.Fatalf("temp file left: %s", e.Name())
		}
	}
}

func TestParseHeaderRejectsBadInput(t *testing.T) {
	cases := map[string][]byte{
		"not json":     []byte("{"),
		"wrong format": []byte(`{"format":"x","version":1}`),
		"bad version":  []byte(`{"format":"machine-review-project","version":0}`),
		"traversal":    sampleJSON("../evil.glb"),
	}
	for name, in := range cases {
		if _, _, err := ParseHeader(in); !errors.Is(err, ErrInvalidProject) {
			t.Errorf("%s: expected ErrInvalidProject, got %v", name, err)
		}
	}
}

func TestReadArchiveIgnoresUnsafeEntries(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "evil.m3r")
	f, _ := os.Create(p)
	zw := zip.NewWriter(f)
	w, _ := zw.Create("project.json")
	_, _ = w.Write(sampleJSON())
	w, _ = zw.Create("assets/../../evil.txt")
	_, _ = w.Write([]byte("x"))
	_ = zw.Close()
	_ = f.Close()

	dest := filepath.Join(dir, "ws")
	_ = os.MkdirAll(dest, 0o755)
	if _, err := ReadArchive(p, dest); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "evil.txt")); err == nil {
		t.Fatal("zip slip entry was extracted")
	}
}

func TestReadArchiveMissingAsset(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "p.m3r")
	f, _ := os.Create(p)
	zw := zip.NewWriter(f)
	w, _ := zw.Create("project.json")
	_, _ = w.Write(sampleJSON("0123456789abcdef.stl"))
	_ = zw.Close()
	_ = f.Close()
	if _, err := ReadArchive(p, t.TempDir()); !errors.Is(err, ErrInvalidProject) {
		t.Fatalf("expected ErrInvalidProject, got %v", err)
	}
}

func TestRecoveryRoundTrip(t *testing.T) {
	store, _ := NewStore(t.TempDir())
	if r, err := store.ReadRecovery(); r != nil || err != nil {
		t.Fatalf("expected empty recovery: %v %v", r, err)
	}
	if err := store.WriteRecovery(Recovery{WorkspaceID: "w", Project: sampleJSON()}); err != nil {
		t.Fatal(err)
	}
	r, err := store.ReadRecovery()
	if err != nil || r == nil || r.WorkspaceID != "w" {
		t.Fatalf("unexpected: %v %+v", err, r)
	}
	if err := store.ClearRecovery(); err != nil {
		t.Fatal(err)
	}
	if r, _ := store.ReadRecovery(); r != nil {
		t.Fatal("recovery not cleared")
	}
}

func TestOpenWorkspaceRejectsTraversal(t *testing.T) {
	store, _ := NewStore(t.TempDir())
	for _, id := range []string{"", "..", "a/b", `a\b`} {
		if _, err := store.OpenWorkspace(id); err == nil {
			t.Errorf("expected error for %q", id)
		}
	}
}

func TestImportReader(t *testing.T) {
	store, err := NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ws, err := store.NewWorkspace()
	if err != nil {
		t.Fatal(err)
	}
	a, err := ws.ImportReader("ai-shape.obj", strings.NewReader("o part\n"))
	if err != nil {
		t.Fatal(err)
	}
	if a.Format != "obj" || a.Size != 7 || !ValidAssetFile(a.File) {
		t.Fatalf("unexpected asset %+v", a)
	}
	if _, err := os.Stat(filepath.Join(ws.Dir, a.File)); err != nil {
		t.Fatal(err)
	}
	if _, err := ws.ImportReader("result.txt", strings.NewReader("x")); err == nil {
		t.Fatal("対応外の形式を受け付けた")
	}
	// 読み取りに失敗したら一時ファイルを残さない
	if _, err := ws.ImportReader("bad.obj", base64.NewDecoder(base64.StdEncoding, strings.NewReader("@@@@"))); err == nil {
		t.Fatal("壊れた内容を受け付けた")
	}
	entries, _ := os.ReadDir(ws.Dir)
	if len(entries) != 1 {
		t.Fatalf("一時ファイルが残っている: %v", entries)
	}
}

func TestReadArchiveInto(t *testing.T) {
	store, err := NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	const shared, extra = "0123456789abcdef.stl", "fedcba9876543210.glb"
	src, _ := store.NewWorkspace()
	for _, f := range []string{shared, extra} {
		if err := os.WriteFile(filepath.Join(src.Dir, f), []byte("from-file"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	p := filepath.Join(t.TempDir(), "other.m3r")
	// 一覧に同じファイルが重なっていても読める
	if err := WriteArchive(p, sampleJSON(shared, extra, extra), src.Dir); err != nil {
		t.Fatal(err)
	}

	ws, _ := store.NewWorkspace()
	if err := os.WriteFile(filepath.Join(ws.Dir, shared), []byte("current"), 0o644); err != nil {
		t.Fatal(err)
	}
	pj, err := store.ReadArchiveInto(p, ws)
	if err != nil || !strings.Contains(string(pj), extra) {
		t.Fatalf("unexpected: %v %s", err, pj)
	}
	if b, _ := os.ReadFile(filepath.Join(ws.Dir, shared)); string(b) != "current" {
		t.Fatalf("作業中のファイルを置き換えた: %q", b)
	}
	if b, _ := os.ReadFile(filepath.Join(ws.Dir, extra)); string(b) != "from-file" {
		t.Fatalf("取込ファイルが加わっていない: %q", b)
	}

	// 壊れたファイルでは作業フォルダを変えず、一時フォルダも残さない
	bad := filepath.Join(t.TempDir(), "bad.m3r")
	_ = os.WriteFile(bad, []byte("not zip"), 0o644)
	if _, err := store.ReadArchiveInto(bad, ws); !errors.Is(err, ErrInvalidProject) {
		t.Fatalf("expected ErrInvalidProject, got %v", err)
	}
	if entries, _ := os.ReadDir(ws.Dir); len(entries) != 2 {
		t.Fatalf("作業フォルダが変わった: %v", entries)
	}
	if entries, _ := os.ReadDir(filepath.Join(store.Root, "workspaces")); len(entries) != 2 {
		t.Fatalf("一時フォルダが残っている: %v", entries)
	}
}

func TestWriteArchiveRejectsUnreadableSize(t *testing.T) {
	out := filepath.Join(t.TempDir(), "p.m3r")
	if err := os.WriteFile(out, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	big := append(sampleJSON(), []byte(strings.Repeat(" ", maxProjectJSON))...)
	if err := WriteArchive(out, big, t.TempDir()); err == nil {
		t.Fatal("開けない大きさのファイルを保存した")
	}
	if b, _ := os.ReadFile(out); string(b) != "old" {
		t.Fatal("既存のファイルが変わった")
	}
}

func TestReadArchiveEnforcesActualDecompressedLimits(t *testing.T) {
	origAsset, origTotal := maxAssetSize, maxTotalSize
	t.Cleanup(func() { maxAssetSize, maxTotalSize = origAsset, origTotal })

	// 1. 単一ファイルの展開後サイズが上限を超える（ZIP ヘッダーの申告値を小さく偽装しても拒否する）
	t.Run("per-asset limit with forged header", func(t *testing.T) {
		maxAssetSize, maxTotalSize = 64, 1024
		dir := t.TempDir()
		p := filepath.Join(dir, "bomb.m3r")
		const asset = "0123456789abcdef.obj"
		f, _ := os.Create(p)
		zw := zip.NewWriter(f)
		w, _ := zw.Create("project.json")
		_, _ = w.Write(sampleJSON(asset))
		w, _ = zw.Create("assets/" + asset)
		_, _ = w.Write([]byte(strings.Repeat("v 0 0 0\n", 32))) // 256 bytes > 64
		_ = zw.Close()
		_ = f.Close()

		// ZIP のローカル/セントラルヘッダー内の非圧縮サイズ（256 = 0x00000100）を 10 に改ざん
		raw, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		target := []byte{0x00, 0x01, 0x00, 0x00}
		replacement := []byte{0x0a, 0x00, 0x00, 0x00}
		patched := strings.ReplaceAll(string(raw), string(target), string(replacement))
		if err := os.WriteFile(p, []byte(patched), 0o600); err != nil {
			t.Fatal(err)
		}

		dest := filepath.Join(dir, "ws")
		_ = os.MkdirAll(dest, 0o700)
		if _, err := ReadArchive(p, dest); !errors.Is(err, ErrInvalidProject) {
			t.Fatalf("forged zip bomb was accepted: %v", err)
		}
		if entries, _ := os.ReadDir(dest); len(entries) != 0 {
			t.Fatalf("temp/extracted files remained: %v", entries)
		}
	})

	// 2. 複数ファイルの合計展開サイズが maxTotalSize を超える
	t.Run("total limit across entries", func(t *testing.T) {
		maxAssetSize, maxTotalSize = 100, 260
		dir := t.TempDir()
		p := filepath.Join(dir, "total.m3r")
		const a1, a2 = "0123456789abcdef.obj", "fedcba9876543210.obj"
		f, _ := os.Create(p)
		zw := zip.NewWriter(f)
		w, _ := zw.Create("project.json")
		_, _ = w.Write(sampleJSON(a1, a2)) // ~110 bytes
		for _, a := range []string{a1, a2} {
			w, _ = zw.Create("assets/" + a)
			_, _ = w.Write([]byte(strings.Repeat("a", 90))) // 110 + 90 + 90 = 290 > 260
		}
		_ = zw.Close()
		_ = f.Close()

		dest := filepath.Join(dir, "ws")
		_ = os.MkdirAll(dest, 0o700)
		if _, err := ReadArchive(p, dest); !errors.Is(err, ErrInvalidProject) {
			t.Fatalf("oversized total archive was accepted: %v", err)
		}
	})

	// 3. project.json から参照されないファイルは展開しない・重複エントリを拒否する
	t.Run("unreferenced skipped and duplicates rejected", func(t *testing.T) {
		maxAssetSize, maxTotalSize = origAsset, origTotal
		dir := t.TempDir()
		p := filepath.Join(dir, "extra.m3r")
		const unused = "aaaaaaaaaaaaaaaa.obj"
		f, _ := os.Create(p)
		zw := zip.NewWriter(f)
		w, _ := zw.Create("project.json")
		_, _ = w.Write(sampleJSON())
		w, _ = zw.Create("assets/" + unused)
		_, _ = w.Write([]byte("unused"))
		_ = zw.Close()
		_ = f.Close()

		dest := filepath.Join(dir, "ws")
		_ = os.MkdirAll(dest, 0o700)
		if _, err := ReadArchive(p, dest); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(filepath.Join(dest, unused)); !errors.Is(err, os.ErrNotExist) {
			t.Fatal("unreferenced asset was extracted")
		}

		// 重複 project.json は拒否
		dup := filepath.Join(dir, "dup.m3r")
		f, _ = os.Create(dup)
		zw = zip.NewWriter(f)
		for range 2 {
			w, _ = zw.Create("project.json")
			_, _ = w.Write(sampleJSON())
		}
		_ = zw.Close()
		_ = f.Close()
		if _, err := ReadArchive(dup, dest); !errors.Is(err, ErrInvalidProject) {
			t.Fatalf("duplicate project.json was accepted: %v", err)
		}
	})
}

func TestImportReaderEnforcesSizeLimit(t *testing.T) {
	origAsset := maxAssetSize
	maxAssetSize = 16
	t.Cleanup(func() { maxAssetSize = origAsset })

	store, err := NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ws, err := store.NewWorkspace()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ws.ImportReader("big.obj", strings.NewReader(strings.Repeat("x", 32))); err == nil {
		t.Fatal("oversized stream was accepted")
	}
	if entries, _ := os.ReadDir(ws.Dir); len(entries) != 0 {
		t.Fatalf("temp file left behind: %v", entries)
	}
}

func TestWriteArchiveRejectsTotalSizeOverLimit(t *testing.T) {
	origAsset, origTotal := maxAssetSize, maxTotalSize
	maxAssetSize, maxTotalSize = 100, 260
	t.Cleanup(func() { maxAssetSize, maxTotalSize = origAsset, origTotal })

	dir := t.TempDir()
	out := filepath.Join(dir, "p.m3r")
	if err := os.WriteFile(out, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	const a1, a2 = "0123456789abcdef.obj", "fedcba9876543210.obj"
	for _, a := range []string{a1, a2} {
		if err := os.WriteFile(filepath.Join(dir, a), []byte(strings.Repeat("a", 90)), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := WriteArchive(out, sampleJSON(a1, a2), dir); err == nil {
		t.Fatal("合計サイズ上限を超えるファイルを保存した")
	}
	if b, _ := os.ReadFile(out); string(b) != "old" {
		t.Fatal("既存のファイルが変わった")
	}
}
