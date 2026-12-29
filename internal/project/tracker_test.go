package project

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func versionJSON(name string) []byte {
	return []byte(`{"format":"machine-review-project","version":2,"name":"` + name + `","assets":[],"nodes":[]}`)
}

func assertContent(t *testing.T, path, want string) {
	t.Helper()
	pj, err := ReadArchive(path, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(pj), `"name":"`+want+`"`) {
		t.Fatalf("%s: want %q, got %s", filepath.Base(path), want, pj)
	}
}

func TestAutoSaveKeepsLastManualVersionInBackup(t *testing.T) {
	dir := t.TempDir()
	out := filepath.Join(dir, "p.m3r")
	if err := WriteArchive(out, versionJSON("opened"), dir); err != nil {
		t.Fatal(err)
	}
	var tr FileTracker
	tr.Opened(MarkFile(out))

	steps := []struct {
		name    string
		auto    bool
		wantBak string
	}{
		{"auto-first", true, "opened"},
		{"auto-second", true, "opened"},
		{"manual-one", false, "opened"},
		{"auto-third!", true, "manual-one"},
		{"auto-fourth!!", true, "manual-one"},
	}
	for _, s := range steps {
		if err := tr.Save(out, versionJSON(s.name), dir, s.auto); err != nil {
			t.Fatalf("%s: %v", s.name, err)
		}
		assertContent(t, out, s.name)
		assertContent(t, out+".bak", s.wantBak)
	}
}

func TestAutoSaveRefusesFileChangedOutside(t *testing.T) {
	dir := t.TempDir()
	out := filepath.Join(dir, "p.m3r")
	var tr FileTracker
	if err := tr.Save(out, versionJSON("mine"), dir, false); err != nil {
		t.Fatal(err)
	}
	if err := WriteArchive(out, versionJSON("someone else"), dir); err != nil {
		t.Fatal(err)
	}
	if err := tr.Save(out, versionJSON("auto"), dir, true); !errors.Is(err, ErrChangedOutside) {
		t.Fatalf("want ErrChangedOutside, got %v", err)
	}
	assertContent(t, out, "someone else")

	// 利用者が自分で保存すれば上書きでき、ほかで変更された内容は .bak に残る
	if err := tr.Save(out, versionJSON("manual"), dir, false); err != nil {
		t.Fatal(err)
	}
	assertContent(t, out, "manual")
	assertContent(t, out+".bak", "someone else")
	if err := tr.Save(out, versionJSON("auto"), dir, true); err != nil {
		t.Fatal(err)
	}
}

func TestAutoSaveRefusesMissingOrUnknownFile(t *testing.T) {
	dir := t.TempDir()
	out := filepath.Join(dir, "p.m3r")
	var tr FileTracker
	if err := tr.Save(out, versionJSON("auto"), dir, true); !errors.Is(err, ErrChangedOutside) {
		t.Fatalf("unknown file: %v", err)
	}
	if err := tr.Save(out, versionJSON("mine"), dir, false); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(out); err != nil {
		t.Fatal(err)
	}
	if err := tr.Save(out, versionJSON("auto"), dir, true); !errors.Is(err, ErrChangedOutside) {
		t.Fatalf("removed file: %v", err)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 0 {
		t.Fatalf("files left behind: %v", entries)
	}
}
