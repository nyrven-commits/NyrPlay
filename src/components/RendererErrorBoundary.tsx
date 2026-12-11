import React from 'react';
import { invokeDesktop } from '../lib/desktop';

interface RendererErrorBoundaryState {
  error: Error | null;
  componentStack: string;
}

export class RendererErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RendererErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null, componentStack: '' };
  }

  static getDerivedStateFromError(error: Error): Partial<RendererErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const componentStack = info.componentStack || '';
    this.setState({ componentStack });
    console.error('NyrPlay renderer error', error, componentStack);
    void invokeDesktop('renderer_log', {
      level: 'react-error',
      message: `${error.name}: ${error.message}\n${error.stack ?? ''}\n${componentStack}`,
    });
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;

    const error = this.state.error;
    const details = `${error.stack || String(error)}\n\nComponent stack:\n${this.state.componentStack}`;

    return (
      <main className="setup-stage relative flex min-h-screen w-full items-center justify-center overflow-hidden px-6 text-white">
        <section className="relative z-10 w-full max-w-[720px] rounded-3xl border border-white/10 bg-white/[0.035] p-7 text-center backdrop-blur-2xl">
          <h1 className="text-[22px] font-semibold tracking-[-0.03em]">NyrPlay tidak bisa membuka layar</h1>
          <p className="mt-2 text-[12.5px] leading-relaxed text-white/45">
            Salin pesan error ini dan kirim ke developer.
          </p>
          <pre className="mt-4 max-h-[50vh] overflow-auto rounded-xl border border-amber-400/20 bg-amber-500/10 p-3 text-left font-mono text-[11px] leading-relaxed text-amber-100/80">
            {details}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="setup-submit mt-6 h-10 w-full rounded-xl text-[12.5px] font-semibold"
          >
            Reload
          </button>
        </section>
      </main>
    );
  }
}
