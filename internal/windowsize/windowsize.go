// Package windowsize は、ウィンドウを画面の作業領域（タスクバーを除いた範囲）に収める計算を行う。
package windowsize

// Size は拡大率を反映した論理サイズ。125% 表示のフル HD なら 1536×864 になる。
type Size struct{ Width, Height int }

// Fit は want を超えず、すべての area に収まる最大のサイズを返す。
// 画面情報が取得できず 0 以下になっている辺は無視する。
func Fit(want Size, areas ...Size) Size {
	for _, area := range areas {
		if area.Width > 0 {
			want.Width = min(want.Width, area.Width)
		}
		if area.Height > 0 {
			want.Height = min(want.Height, area.Height)
		}
	}
	return want
}
