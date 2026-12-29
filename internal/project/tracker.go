package project

import (
	"errors"
	"os"
	"sync"
	"time"
)

// ErrChangedOutside は、開いた・保存した後にファイルがほかで変更・移動されたため、自動保存を中止したことを表す。
var ErrChangedOutside = errors.New("開いた後に、ファイルがほかで変更されたか、移動・削除されています")

// FileMark は、ある時点のファイルを見分ける印。更新日時と大きさが変われば、別の内容とみなす。
type FileMark struct {
	path    string
	modTime time.Time
	size    int64
	exists  bool
	// 自動保存で書いたファイルか
	auto bool
}

// MarkFile は path の今の状態を返す。
func MarkFile(path string) FileMark {
	m := FileMark{path: path}
	if info, err := os.Stat(path); err == nil {
		m.modTime, m.size, m.exists = info.ModTime(), info.Size(), true
	}
	return m
}

func (m FileMark) sameAs(o FileMark) bool {
	return m.exists && o.exists && m.path == o.path && m.size == o.size && m.modTime.Equal(o.modTime)
}

// FileTracker は、アプリが最後に開いた・保存したファイルの状態を覚え、自動保存で失われる内容がないようにする。
type FileTracker struct {
	mu   sync.Mutex
	last FileMark
}

// Opened は、開いたファイルを覚える。
func (t *FileTracker) Opened(m FileMark) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.last = m
}

// Last は、最後に開いた・保存したファイルの状態を返す。
func (t *FileTracker) Last() FileMark {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.last
}

// Save は path に保存する。auto は、利用者の操作によらない自動保存かどうか。
//
//   - 自動保存は、最後に開いた・保存したときのままのファイルだけを上書きする。
//   - 「<path>.bak」には、利用者が自分で保存した（または開いた）ときの内容を残す。
//     自動保存のたびに置き換えると、少し前の自動保存しか残らず、戻したい内容が失われるため。
func (t *FileTracker) Save(path string, projectJSON []byte, assetsDir string, auto bool) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	check := func() (backup bool, err error) {
		known := t.last.sameAs(MarkFile(path))
		if auto && !known {
			return false, ErrChangedOutside
		}
		return !known || !t.last.auto, nil
	}
	// 大きなファイルを書き終えてから中止しないよう、書く前にも確かめる
	if _, err := check(); err != nil {
		return err
	}
	if err := writeArchive(path, projectJSON, assetsDir, check); err != nil {
		return err
	}
	t.last = MarkFile(path)
	t.last.auto = auto
	return nil
}
