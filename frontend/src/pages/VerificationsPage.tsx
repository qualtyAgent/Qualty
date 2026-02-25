import { useNavigate } from "@tanstack/react-router";

import { Card, CardContent } from "../components/ui/card";
import { VerificationForm } from "../features/verification/components/VerificationForm";

/**
 * Standalone verify page — centered form for entering a token address.
 *
 * On submit, navigates to `/verify/:address` where the full
 * verification lifecycle runs.
 */
export const VerificationsPage: React.FC = () => {
  const navigate = useNavigate();

  const handleVerify = (address: string, force: boolean): void => {
    const trimmed = address.trim();
    if (!trimmed) return;

    // Pass force as router state — ephemeral data that doesn't appear in the URL,
    // so refreshing the page won't accidentally re-trigger verification.
    // Uses the updater form to merge with existing history state (avoids TS excess-property errors).
    void navigate({
      to: "/verifications/$address",
      params: { address: trimmed },
      state: (prev) => ({ ...prev, force }),
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center px-6 pt-36 pb-24">
      <h1 className="coming-soon-display-font mb-3 text-4xl leading-tight tracking-tight text-white md:text-5xl">
        Verify Token
      </h1>
      <p className="mb-10 max-w-md text-center text-base leading-7 font-light tracking-wide text-white/75">
        Enter a Solana contract address to extract social claims and verify them against the project website.
      </p>

      <Card className="w-full border-white/20 bg-black">
        <CardContent className="p-5">
          <VerificationForm phase="idle" loading={false} onVerify={handleVerify} />

          <div className="mt-4 flex justify-between px-1 text-sm tracking-tight text-white/45 uppercase">
            <span>Security Rating: Stable</span>
            <span>Ready to Verify</span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
