// Package services はフロントエンドへ公開する Wails サービスを定義する。
package services

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"machinereview/internal/project"
)

// AssetRoutePrefix は作業フォルダ内の取込ファイルを配信する URL の接頭辞。
// 形式：/ws/<workspaceId>/<file>
const AssetRoutePrefix = "/ws/"

// ProjectService はプロジェクトの保存・読込・取込・復旧を担う。
type ProjectService struct {
	store *project.Store

	mu        sync.Mutex
	workspace *project.Workspace
	saving    bool

	// 開いた・保存したファイル。自動保存が、ほかで変更されたファイルを上書きしないために使う。
	file project.FileTracker
	// 開く前の状態。画面で内容を読めなかったときに戻す。
	previous openState

	// 未保存の変更があるか（フロントエンドが通知する）。ウィンドウを閉じる前の確認に使う。
	dirty atomic.Bool
	// 利用者が「保存せずに閉じる」などを選び、閉じてよいと確定したか。
	allowClose atomic.Bool
	// closeWindow はウィンドウを閉じる処理（main で設定する）。
	closeWindow func()
}

// openState は、開いているプロジェクトの作業フォルダと保存先の状態。
type openState struct {
	workspace *project.Workspace
	file      project.FileMark
}

// CloseRequestedEvent は、未保存のままウィンドウを閉じようとしたときにフロントエンドへ送るイベント名。
const CloseRequestedEvent = "app:close-requested"

// SetCloseHandler はウィンドウを閉じる処理を登録する（フロントエンドには公開しない用途）。
func SetCloseHandler(s *ProjectService, fn func()) { s.closeWindow = fn }

// ShouldBlockClose は、確認なしに閉じると編集内容が失われる場合に true を返す。
func ShouldBlockClose(s *ProjectService) bool { return s.dirty.Load() && !s.allowClose.Load() }

// SetDirty は未保存の変更の有無を受け取る。
func (s *ProjectService) SetDirty(dirty bool) { s.dirty.Store(dirty) }

// ConfirmClose は利用者の確認後にウィンドウを閉じる。
func (s *ProjectService) ConfirmClose() {
	s.allowClose.Store(true)
	if s.closeWindow != nil {
		go s.closeWindow()
	}
}

// NewProjectService はローカルデータを root に置くサービスを作る。
func NewProjectService(root string) (*ProjectService, error) {
	store, err := project.NewStore(root)
	if err != nil {
		return nil, err
	}
	ws, err := store.NewWorkspace()
	if err != nil {
		return nil, err
	}
	return &ProjectService{store: store, workspace: ws}, nil
}

// ServiceStartup は古い作業フォルダを片付ける（復旧対象は残す）。
func (s *ProjectService) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	keep := map[string]bool{s.workspace.ID: true}
	if r, _ := s.store.ReadRecovery(); r != nil {
		keep[r.WorkspaceID] = true
	}
	go s.store.CleanupWorkspaces(keep, 7*24*time.Hour)
	return nil
}

// SessionInfo はフロントエンドが取込ファイルの URL を組み立てるための情報。
type SessionInfo struct {
	WorkspaceID string   `json:"workspaceId"`
	DataDir     string   `json:"dataDir"`
	Recent      []string `json:"recent"`
}

// Session は現在の作業フォルダと最近使ったファイルを返す。
func (s *ProjectService) Session() SessionInfo {
	s.mu.Lock()
	defer s.mu.Unlock()
	return SessionInfo{WorkspaceID: s.workspace.ID, DataDir: s.store.Root, Recent: s.store.ReadRecent()}
}

// Settings は利用者の設定を JSON で返す。
func (s *ProjectService) Settings() (string, error) {
	v, err := s.store.ReadSettings()
	if err != nil {
		return "", err
	}
	b, err := json.Marshal(v)
	return string(b), err
}

// SaveSetting は設定を1項目保存する。valueJSON は値を表す JSON。
func (s *ProjectService) SaveSetting(key string, valueJSON string) error {
	return s.store.WriteSetting(key, json.RawMessage(valueJSON))
}

// NewProject は新しい作業フォルダに切り替える。
func (s *ProjectService) NewProject() (SessionInfo, error) {
	ws, err := s.store.NewWorkspace()
	if err != nil {
		return SessionInfo{}, err
	}
	s.mu.Lock()
	s.workspace = ws
	s.mu.Unlock()
	return s.Session(), nil
}

// ImportResult は取込ダイアログの結果。
type ImportResult struct {
	Cancelled   bool                     `json:"cancelled"`
	WorkspaceID string                   `json:"workspaceId"`
	Assets      []*project.ImportedAsset `json:"assets"`
	Failed      []string                 `json:"failed"` // 取り込めなかったファイルと理由
}

// ImportModels はファイル選択ダイアログで CAD ファイルを選び、作業フォルダへ複製する。
// 複数選択時に一部が失敗しても、成功した分は返す（Failed に理由を入れる）。
func (s *ProjectService) ImportModels() (ImportResult, error) {
	paths, err := application.Get().Dialog.OpenFile().
		SetTitle("3Dモデルを取り込む").
		AddFilter("3Dモデル (*.step;*.stp;*.glb;*.gltf;*.stl;*.obj)", "*.step;*.stp;*.glb;*.gltf;*.stl;*.obj").
		AddFilter("すべてのファイル", "*.*").
		PromptForMultipleSelection()
	if err != nil {
		return ImportResult{}, fmt.Errorf("ファイル選択画面を開けません: %w", err)
	}
	return s.ImportPaths(paths)
}

// ImportPaths は指定したファイルを作業フォルダへ複製する（ドラッグ＆ドロップ用）。
func (s *ProjectService) ImportPaths(paths []string) (ImportResult, error) {
	s.mu.Lock()
	ws := s.workspace
	s.mu.Unlock()
	res := ImportResult{WorkspaceID: ws.ID, Assets: []*project.ImportedAsset{}, Failed: []string{}}
	if len(paths) == 0 {
		res.Cancelled = true
		return res, nil
	}
	for _, p := range paths {
		a, err := ws.ImportFile(p)
		if err != nil {
			res.Failed = append(res.Failed, filepath.Base(p)+"："+err.Error())
			continue
		}
		res.Assets = append(res.Assets, a)
	}
	return res, nil
}

// maxContentBase64 は ImportContent が受け付ける base64 文字列の上限（元データで約 96 MiB）。
const maxContentBase64 = 128 << 20

// ImportContent はフロントエンドが持つファイルの内容（base64）を作業フォルダへ保存する。
// AI の結果など、ファイル選択画面を通さない取込に使う。
func (s *ProjectService) ImportContent(name string, dataBase64 string) (ImportResult, error) {
	if len(dataBase64) > maxContentBase64 {
		return ImportResult{}, errors.New("ファイルが大きすぎます（上限 96 MiB）")
	}
	s.mu.Lock()
	ws := s.workspace
	s.mu.Unlock()
	a, err := ws.ImportReader(name, base64.NewDecoder(base64.StdEncoding, strings.NewReader(dataBase64)))
	if err != nil {
		return ImportResult{}, err
	}
	return ImportResult{WorkspaceID: ws.ID, Assets: []*project.ImportedAsset{a}, Failed: []string{}}, nil
}

// SaveText は text を保存先を尋ねて .txt に書き出す（AI へ渡す指示・形状用）。
func (s *ProjectService) SaveText(text string, suggestedName string) (SaveResult, error) {
	p, err := application.Get().Dialog.SaveFile().
		SetFilename(sanitizeFileName(suggestedName)).
		AddFilter("テキスト (*.txt)", "*.txt").
		PromptForSingleSelection()
	if err != nil {
		return SaveResult{}, fmt.Errorf("保存先を選ぶ画面を開けません: %w", err)
	}
	if p == "" {
		return SaveResult{Cancelled: true}, nil
	}
	if !strings.EqualFold(filepath.Ext(p), ".txt") {
		p += ".txt"
	}
	if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
		return SaveResult{}, fmt.Errorf("テキストを保存できません: %w", err)
	}
	return SaveResult{Path: p, SavedAt: time.Now().Format(time.RFC3339)}, nil
}

// SaveResult は保存結果。
type SaveResult struct {
	Cancelled bool   `json:"cancelled"`
	Path      string `json:"path"`
	SavedAt   string `json:"savedAt"`
}

// Save は projectJSON を path に保存する。path が空なら保存先を尋ねる。
// 同時に2回保存しないよう、保存中の呼び出しはエラーにする。
func (s *ProjectService) Save(projectJSON string, path string, suggestedName string) (SaveResult, error) {
	if path == "" {
		if suggestedName == "" {
			suggestedName = "新しいプロジェクト"
		}
		p, err := application.Get().Dialog.SaveFile().
			SetFilename(sanitizeFileName(suggestedName)+project.FileExt).
			AddFilter("Machine Review プロジェクト (*.m3r)", "*.m3r").
			PromptForSingleSelection()
		if err != nil {
			return SaveResult{}, fmt.Errorf("保存先を選ぶ画面を開けません: %w", err)
		}
		if p == "" {
			return SaveResult{Cancelled: true}, nil
		}
		if !strings.EqualFold(filepath.Ext(p), project.FileExt) {
			p += project.FileExt
		}
		path = p
	}
	return s.SaveTo(projectJSON, path)
}

// SaveTo はダイアログを出さずに path へ保存する。
func (s *ProjectService) SaveTo(projectJSON string, path string) (SaveResult, error) {
	return s.saveTo(projectJSON, path, false)
}

// AutoSave は利用者の操作なしに path へ上書き保存する。
// 開いた・保存した後にファイルがほかで変更されていれば、上書きせずにエラーを返す。
func (s *ProjectService) AutoSave(projectJSON string, path string) (SaveResult, error) {
	return s.saveTo(projectJSON, path, true)
}

func (s *ProjectService) saveTo(projectJSON string, path string, auto bool) (SaveResult, error) {
	s.mu.Lock()
	if s.saving {
		s.mu.Unlock()
		return SaveResult{}, errors.New("前回の保存がまだ終わっていません。完了を待ってから保存してください")
	}
	s.saving = true
	ws := s.workspace
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.saving = false
		s.mu.Unlock()
	}()

	if err := s.file.Save(path, []byte(projectJSON), ws.Dir, auto); err != nil {
		return SaveResult{}, err
	}
	s.store.AddRecent(path)
	// 保存できた時点で復旧データは不要になる。
	_ = s.store.ClearRecovery()
	return SaveResult{Path: path, SavedAt: time.Now().Format(time.RFC3339)}, nil
}

// OpenResult はプロジェクト読込の結果。
type OpenResult struct {
	Cancelled   bool   `json:"cancelled"`
	Path        string `json:"path"`
	Project     string `json:"project"`
	WorkspaceID string `json:"workspaceId"`
}

// Open はダイアログでプロジェクトを選んで読み込む。
func (s *ProjectService) Open() (OpenResult, error) {
	p, err := application.Get().Dialog.OpenFile().
		SetTitle("プロジェクトを開く").
		AddFilter("Machine Review プロジェクト (*.m3r)", "*.m3r").
		PromptForSingleSelection()
	if err != nil {
		return OpenResult{}, fmt.Errorf("ファイル選択画面を開けません: %w", err)
	}
	if p == "" {
		return OpenResult{Cancelled: true}, nil
	}
	return s.OpenPath(p)
}

// OpenPath は path のプロジェクトを新しい作業フォルダへ読み込む。
// 失敗した場合は現在の作業フォルダをそのまま使い続ける。
func (s *ProjectService) OpenPath(path string) (OpenResult, error) {
	ws, err := s.store.NewWorkspace()
	if err != nil {
		return OpenResult{}, err
	}
	// 読んでいる間の変更も見つけられるよう、読む前の状態を覚える
	mark := project.MarkFile(path)
	pj, err := project.ReadArchive(path, ws.Dir)
	if err != nil {
		_ = os.RemoveAll(ws.Dir)
		return OpenResult{}, err
	}
	s.switchTo(ws, mark)
	s.store.AddRecent(path)
	return OpenResult{Path: path, Project: string(pj), WorkspaceID: ws.ID}, nil
}

func (s *ProjectService) switchTo(ws *project.Workspace, mark project.FileMark) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.previous = openState{s.workspace, s.file.Last()}
	s.workspace = ws
	s.file.Opened(mark)
}

// CancelOpen は、直前に開いた・復元した内容を画面で読めなかったときに、作業フォルダを開く前に戻す。
// 戻さないと、画面に残っている装置の取込ファイルが見つからず、保存できなくなる。
func (s *ProjectService) CancelOpen() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.previous.workspace == nil {
		return
	}
	s.workspace = s.previous.workspace
	s.file.Opened(s.previous.file)
	s.previous = openState{}
}

// ReadForProposal はダイアログで選んだプロジェクトを、今のプロジェクトの案として加えるために読む。
// 取込ファイルは今の作業フォルダへ加える。今のプロジェクトも、選んだファイルも変えない。
func (s *ProjectService) ReadForProposal() (OpenResult, error) {
	p, err := application.Get().Dialog.OpenFile().
		SetTitle("案として追加するプロジェクトを選ぶ").
		AddFilter("Machine Review プロジェクト (*.m3r)", "*.m3r").
		PromptForSingleSelection()
	if err != nil {
		return OpenResult{}, fmt.Errorf("ファイル選択画面を開けません: %w", err)
	}
	if p == "" {
		return OpenResult{Cancelled: true}, nil
	}
	s.mu.Lock()
	ws := s.workspace
	s.mu.Unlock()
	pj, err := s.store.ReadArchiveInto(p, ws)
	if err != nil {
		return OpenResult{}, err
	}
	return OpenResult{Path: p, Project: string(pj), WorkspaceID: ws.ID}, nil
}

// WriteRecovery は編集中の内容を復旧用に保存する（フロントエンドが定期的に呼ぶ）。
func (s *ProjectService) WriteRecovery(projectJSON string, path string) error {
	s.mu.Lock()
	wsID := s.workspace.ID
	s.mu.Unlock()
	return s.store.WriteRecovery(project.Recovery{
		SavedAt:     time.Now().Format(time.RFC3339),
		FilePath:    path,
		WorkspaceID: wsID,
		Project:     []byte(projectJSON),
	})
}

// RecoveryInfo は起動時に提示する復旧データの概要。
type RecoveryInfo struct {
	Available bool   `json:"available"`
	SavedAt   string `json:"savedAt"`
	FilePath  string `json:"filePath"`
}

// CheckRecovery は前回の異常終了で残った復旧データがあるかを返す。
func (s *ProjectService) CheckRecovery() (RecoveryInfo, error) {
	r, err := s.store.ReadRecovery()
	if err != nil {
		return RecoveryInfo{}, err
	}
	if r == nil {
		return RecoveryInfo{}, nil
	}
	return RecoveryInfo{Available: true, SavedAt: r.SavedAt, FilePath: r.FilePath}, nil
}

// RestoreRecovery は復旧データの作業フォルダへ切り替え、内容を返す。
func (s *ProjectService) RestoreRecovery() (OpenResult, error) {
	r, err := s.store.ReadRecovery()
	if err != nil {
		return OpenResult{}, err
	}
	if r == nil {
		return OpenResult{}, errors.New("復旧データがありません")
	}
	ws, err := s.store.OpenWorkspace(r.WorkspaceID)
	if err != nil {
		return OpenResult{}, fmt.Errorf("復旧に必要な取込ファイルが見つかりません: %w", err)
	}
	s.switchTo(ws, s.file.Last())
	return OpenResult{Path: r.FilePath, Project: string(r.Project), WorkspaceID: ws.ID}, nil
}

// DiscardRecovery は復旧データを削除する。
func (s *ProjectService) DiscardRecovery() error {
	return s.store.ClearRecovery()
}

// AssetMiddleware はセキュリティヘッダーを付与し、/ws/<workspaceId>/<file> へのリクエストに取込ファイルを返す。
// フロントエンドへ公開しないよう、メソッドではなく関数として定義する。
func AssetMiddleware(s *ProjectService) application.Middleware {
	enforceCSP := os.Getenv("FRONTEND_DEVSERVER_URL") == ""
	return func(next http.Handler) http.Handler {
		return s.store.AssetHandler(s.activeWorkspaceID, enforceCSP, next)
	}
}

func (s *ProjectService) activeWorkspaceID() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.workspace == nil {
		return ""
	}
	return s.workspace.ID
}

func sanitizeFileName(name string) string {
	r := strings.NewReplacer(`\`, "_", "/", "_", ":", "_", "*", "_", "?", "_", `"`, "_", "<", "_", ">", "_", "|", "_")
	return strings.TrimSpace(r.Replace(name))
}
