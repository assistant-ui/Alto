export function ViewProblem({ problem, onRetry }: { problem: string; onRetry?: () => void }) {
  return (
    <div className="view-problem" role="alert">
      <p>{problem}</p>
      {onRetry && (
        <button type="button" className="outline-btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
