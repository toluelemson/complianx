import { Component, Suspense, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Button } from '@/shared/components/ui/button';

type RouteBoundaryProps = {
  children: ReactNode;
  resetKey?: string;
  inline?: boolean;
};

export function RouteBoundary({
  children,
  resetKey,
  inline,
}: RouteBoundaryProps) {
  const { pathname } = useLocation();

  return (
    <RouteErrorBoundary key={resetKey ?? pathname} inline={inline}>
      <Suspense
        fallback={
          inline ? (
            <p role="status" className="ndx-muted">
              Loading section…
            </p>
          ) : (
            <main className="flex min-h-screen items-center justify-center bg-background p-6">
              <p role="status" className="text-muted-foreground">
                Loading page…
              </p>
            </main>
          )
        }
      >
        {children}
      </Suspense>
    </RouteErrorBoundary>
  );
}

class RouteErrorBoundary extends Component<
  RouteBoundaryProps,
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;

    const Container = this.props.inline ? 'section' : 'main';
    const height = this.props.inline ? 'min-h-32' : 'min-h-screen';
    return (
      <Container
        className={`grid ${height} place-content-center justify-items-center gap-4 bg-background p-6 text-center`}
      >
        <div role="alert">
          {this.props.inline ? (
            <h2>This section couldn’t load</h2>
          ) : (
            <h1 className="text-xl font-semibold">This page couldn’t load</h1>
          )}
        </div>
        <Button type="button" onClick={() => window.location.reload()}>
          Reload page
        </Button>
      </Container>
    );
  }
}
