import { Component, type ErrorInfo, type ReactNode } from 'react';

/** 3D 表示で例外が起きても、画面全体を消さずに理由と復旧操作を示す。編集内容は失われない。 */
export class ViewportBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('3D 表示で例外が発生しました', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="grid h-full place-items-center">
        <div className="glass-island max-w-[420px] rounded-2xl p-5 text-[13px] text-text">
          <h2 className="mb-2 text-[15px] font-semibold">3D表示を続けられません</h2>
          <p className="mb-1 text-text-2">編集内容は残っています。先に保存してから、再表示してください。繰り返す場合は、直前に取り込んだモデルを「元に戻す」で外してください。</p>
          <p className="mb-3 break-all text-[12px] text-text-3">{this.state.error.message}</p>
          <button type="button" onClick={() => this.setState({ error: null })} className="focus-ring tactile h-8 rounded-full bg-accent px-4 text-[12px] font-semibold text-on-accent">
            再表示する
          </button>
        </div>
      </div>
    );
  }
}
