/**
 * Notice shown when stages 1+2 are running in another tab/request.
 *
 * The status endpoint returns `processing` when a Valkey key exists
 * for this token address, meaning someone else already triggered
 * the extraction pipeline. The user just needs to wait.
 */
export const ProcessingNotice: React.FC = () => {
  return (
    <div className="flex flex-col items-center justify-center py-32 text-center">
      <span className="mb-4 h-3 w-3 animate-pulse rounded-full bg-purple-400" />
      <h2 className="mb-2 text-lg font-medium text-white/90">Claim extraction in progress</h2>
      <p className="max-w-md text-sm leading-relaxed text-white/50">
        Another request is currently extracting claims for this token. This page will update automatically when it
        finishes.
      </p>
    </div>
  );
};
