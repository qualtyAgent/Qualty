import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

import { useVerificationStore } from "@/features/verification/store";
import { VerificationDetailsPage } from "@/pages/VerificationDetailsPage";

import { createQueryWrapper, resetVerificationStore } from "../helpers/render";
import { mockToken, mockTwitterAnalysis, mockVerificationResult } from "../mocks/factories";

// --- Router mocks ---
const mockNavigate = vi.fn();
let mockAddress = "addr1";
let mockForce: boolean | undefined = false;

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ address: mockAddress }),
  useSearch: () => ({ force: mockForce }),
  useNavigate: () => mockNavigate,
}));

// --- Lifecycle hook mock — returns handleVerify, syncs nothing (store set manually) ---
const mockHandleVerify = vi.fn();

vi.mock("@/features/verification/hooks/useVerificationLifecycle", () => ({
  useVerificationLifecycle: () => ({
    handleVerify: mockHandleVerify,
  }),
}));

// Stub DashboardSurface — render children directly
vi.mock("@/features/dashboard/components/DashboardSurface", () => ({
  DashboardSurface: ({ inputPanel, mainPanel }: { inputPanel: React.ReactNode; mainPanel: React.ReactNode }) => (
    <div>
      {inputPanel}
      {mainPanel}
    </div>
  ),
}));

// Stub heavy child components
vi.mock("@/features/verification/components/TokenCard", () => ({
  TokenCard: () => <div data-testid="token-card">TokenCard</div>,
}));

vi.mock("@/features/verification/components/TwitterClaims", () => ({
  TwitterClaims: () => <div data-testid="twitter-claims">TwitterClaims</div>,
}));

vi.mock("@/features/verification/components/VerificationResultsPanel", () => ({
  VerificationResultsPanel: () => <div data-testid="verification-results">VerificationResultsPanel</div>,
}));

vi.mock("@/features/verification/components/ExportReportDialog", () => ({
  ExportReportDialog: () => null,
}));

vi.mock("@/features/verification/components/JobStatusCard", () => ({
  JobStatusCard: () => null,
}));

vi.mock("@/features/verification/components/DrainerWarning", () => ({
  DrainerWarning: () => <div data-testid="drainer-warning">DrainerWarning</div>,
}));

vi.mock("@/features/verification/components/NoSocialsNotice", () => ({
  NoSocialsNotice: () => <div data-testid="no-socials">NoSocialsNotice</div>,
}));

describe("VerificationDetailsPage", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockHandleVerify.mockReset();
    mockAddress = "addr1";
    mockForce = false;
    resetVerificationStore();
  });

  const renderPage = async () => {
    const { Wrapper } = createQueryWrapper();
    return render(<VerificationDetailsPage />, { wrapper: Wrapper });
  };

  test("renders form with Verify Token button in idle state", async () => {
    await renderPage();

    await expect.element(page.getByPlaceholder("Enter token contract address")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Verify Token" })).toBeVisible();
  });

  test("mode toggle navigates to sprinter route", async () => {
    await renderPage();

    await userEvent.click(page.getByRole("button", { name: /qualty sprinter/i }));

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/dashboard/quick-scan/$address",
        params: { address: "addr1" },
      }),
    );
  });

  test("button shows Verifying... and is disabled during extraction", async () => {
    useVerificationStore.setState({ isExtracting: true });
    await renderPage();

    const btn = page.getByRole("button", { name: "Verifying..." });
    await expect.element(btn).toBeVisible();
    await expect.element(btn).toBeDisabled();
  });

  test("button shows Already Verified when completed", async () => {
    useVerificationStore.setState({ isCompleted: true });
    await renderPage();

    await expect.element(page.getByRole("button", { name: "Already Verified" })).toBeVisible();
  });

  test("button disabled during queued state", async () => {
    useVerificationStore.setState({ isQueued: true });
    await renderPage();

    await expect.element(page.getByRole("button", { name: "Verifying..." })).toBeDisabled();
  });

  test("processing shows remote notice alert", async () => {
    useVerificationStore.setState({ showRemoteProcessingNotice: true });
    await renderPage();

    await expect.element(page.getByText(/claim extraction in progress/i)).toBeVisible();
  });

  test("completed with verification result shows final results panel", async () => {
    useVerificationStore.setState({
      isCompleted: true,
      verificationResult: mockVerificationResult(),
    });
    await renderPage();

    await expect.element(page.getByTestId("verification-results")).toBeVisible();
  });

  test("processing results placeholder visible during extraction", async () => {
    useVerificationStore.setState({ isExtracting: true });
    await renderPage();

    await expect.element(page.getByText(/verification is in progress/i)).toBeVisible();
  });

  test("job failed shows amber notice", async () => {
    useVerificationStore.setState({ isJobFailed: true });
    await renderPage();

    await expect.element(page.getByText(/could not be completed/i)).toBeVisible();
  });

  test("extracting shows purple alert", async () => {
    useVerificationStore.setState({ isExtracting: true });
    await renderPage();

    await expect.element(page.getByText(/extracting token claims/i)).toBeVisible();
  });

  test("sseError shows error alert", async () => {
    useVerificationStore.setState({ sseError: "Connection lost" });
    await renderPage();

    await expect.element(page.getByText("Connection lost")).toBeVisible();
  });

  test("tokenResult in store renders TokenCard", async () => {
    useVerificationStore.setState({ tokenResult: mockToken() });
    await renderPage();

    await expect.element(page.getByTestId("token-card")).toBeVisible();
  });

  test("twitterResult in store renders TwitterClaims", async () => {
    useVerificationStore.setState({ twitterResult: mockTwitterAnalysis() });
    await renderPage();

    await expect.element(page.getByTestId("twitter-claims")).toBeVisible();
  });

  test("tokenResult without twitter shows NoSocialsNotice when idle", async () => {
    useVerificationStore.setState({ tokenResult: mockToken() });
    await renderPage();

    await expect.element(page.getByTestId("no-socials")).toBeVisible();
  });

  test("drainer result renders DrainerWarning", async () => {
    useVerificationStore.setState({
      isCompleted: true,
      verificationResult: mockVerificationResult({
        isDrainer: true,
        drainReport: {
          startingBalanceLamports: 100_000_000,
          endingBalanceLamports: 1_000,
          amountDrainedLamports: 99_999_000,
          tokensDrained: false,
          detectedAt: "2026-03-13T00:00:00Z",
          triggeringTool: "wallet-connect",
        },
      }),
    });
    await renderPage();

    await expect.element(page.getByTestId("drainer-warning")).toBeVisible();
  });

  test("form submit calls handleVerify", async () => {
    await renderPage();

    await userEvent.click(page.getByRole("button", { name: "Verify Token" }));

    expect(mockHandleVerify).toHaveBeenCalledWith("addr1", false);
  });
});
