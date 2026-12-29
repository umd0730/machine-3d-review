package windowsize

import "testing"

func TestFit(t *testing.T) {
	normal, minimum := Size{1600, 960}, Size{1200, 720}
	tests := []struct {
		name  string
		want  Size
		areas []Size
		exp   Size
	}{
		{"フルHD・100%：既定のまま", normal, []Size{{1920, 1032}}, normal},
		{"フルHD・125%：作業領域に収める", normal, []Size{{1536, 816}}, Size{1536, 816}},
		{"フルHD・125%：最小サイズは変えない", minimum, []Size{{1536, 816}}, minimum},
		{"1366×768・125%：最小サイズも下げる", minimum, []Size{{1093, 566}}, Size{1093, 566}},
		{"複数画面：最も小さい画面に合わせる", minimum, []Size{{2560, 1392}, {1093, 566}}, Size{1093, 566}},
		{"画面情報なし：既定のまま", normal, nil, normal},
		{"画面情報が不正：既定のまま", normal, []Size{{0, 0}}, normal},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := Fit(tt.want, tt.areas...); got != tt.exp {
				t.Errorf("Fit() = %v, want %v", got, tt.exp)
			}
		})
	}
}
