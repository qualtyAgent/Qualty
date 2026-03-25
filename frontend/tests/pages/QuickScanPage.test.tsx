import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

import { QuickScanPage } from "@/pages/QuickScanPage";

import { createQueryWrapper } from "../helpers/render";
import { mockSprintResult } from "../mocks/factories";

// --- Router mocks ---
const mockNavigate = vi.fn();
let mockAddress = "addr1";
let mockForce: boolean | undefined = false;

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ address: mockAddress }),
  useSearch: () => ({ force: mockForce }),
  useNavigate: () => mockNavigate,
}));

// --- API-level mocks (hooks run naturally → V8 coverage) ---
const sprintTokenMock = vi.fn();
const fetchSprintStatusMock = vi.fn();

vi.mock("@/api", () => ({
  sprintToken: (...args: unknown[]) => sprintTokenMock(...args),
  fetchSprintStatus: (...args: unknown[]) => fetchSprintStatusMock(...args),
}));

// Stub DashboardSurface — render children directly (avoids queue section)
vi.mock("@/features/dashboard/components/DashboardSurface", () => ({
  DashboardSurface: ({ inputPanel, mainPanel }: { inputPanel: React.ReactNode; mainPanel: React.ReactNode }) => (
    <div>
      {inputPanel}
      {mainPanel}
    </div>
  ),
}));

// Stub heavy child components that need deep data
vi.mock("@/features/verification/components/TokenCard", () => ({
  TokenCard: () => <div data-testid="token-card" />,
}));

vi.mock("@/features/verification/components/SprintResultsPanel", () => ({
  SprintResultsPanel: () => <div data-testid="sprint-results" />,
}));

describe("QuickScanPage", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    sprintTokenMock.mockReset();
    fetchSprintStatusMock.mockReset();

    mockAddress = "addr1";
    mockForce = false;

    // Default: no cached result, sprintToken stays pending
    fetchSprintStatusMock.mockResolvedValue(null);
    sprintTokenMock.mockReturnValue(new Promise(() => {}));
  });

  const renderPage = async () => {
    const { Wrapper } = createQueryWrapper();
    return render(<QuickScanPage />, { wrapper: Wrapper });
  };

  test("renders form with Scan Token button in idle state", async () => {
    await renderPage();

    await expect.element(page.getByPlaceholder("Enter token contract address")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Scan Token" })).toBeVisible();
  });

  test("force=true auto-triggers sprint and cleans URL", async () => {
    mockForce = true;
    await renderPage();

    await vi.waitFor(() => {
      expect(sprintTokenMock).toHaveBeenCalledWith("addr1", true, expect.any(Function));
    });
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        search: { force: false },
        replace: true,
      }),
    );
  });

  test("button shows Scanning... and is disabled during extraction", async () => {
    // Auto-trigger via force; sprintToken stays pending → "extracting" phase
    mockForce = true;
    await renderPage();

    const btn = page.getByRole("button", { name: "Scanning..." });
    await expect.element(btn).toBeVisible();
    await expect.element(btn).toBeDisabled();
  });

  test("button shows Already Scanned when SSE result present", async () => {
    mockForce = true;
    sprintTokenMock.mockResolvedValue(mockSprintResult());
    await renderPage();

    await expect.element(page.getByRole("button", { name: "Already Scanned" })).toBeVisible();
  });

  test("cached result displays Already Scanned without SSE", async () => {
    fetchSprintStatusMock.mockResolvedValue({ status: "completed", result: mockSprintResult() });
    await renderPage();

    await expect.element(page.getByRole("button", { name: "Already Scanned" })).toBeVisible();
  });

  test("different address submission navigates", async () => {
    await renderPage();

    const input = page.getByPlaceholder("Enter token contract address");
    await userEvent.clear(input);
    await userEvent.fill(input, "addr2");
    await userEvent.click(page.getByRole("button", { name: "Scan Token" }));

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/dashboard/quick-scan/$address",
        params: { address: "addr2" },
      }),
    );
  });

  test("same address re-scan resets and runs sprint", async () => {
    await renderPage();

    await userEvent.click(page.getByRole("button", { name: "Scan Token" }));

    await vi.waitFor(() => {
      expect(sprintTokenMock).toHaveBeenCalledWith("addr1", false, expect.any(Function));
    });
  });

  test("purple alert visible during extraction", async () => {
    mockForce = true;
    await renderPage();

    await expect.element(page.getByText("Crawling web")).toBeVisible();
  });

  test("error alert visible on sprint error", async () => {
    mockForce = true;
    sprintTokenMock.mockRejectedValue(new Error("Token not found"));
    await renderPage();

    await expect.element(page.getByText("Token not found")).toBeVisible();
  });

  test("remote in-progress scan shows scanning state", async () => {
    fetchSprintStatusMock.mockResolvedValue({ status: "in_progress" });
    await renderPage();

    const btn = page.getByRole("button", { name: "Scanning..." });
    await expect.element(btn).toBeVisible();
    await expect.element(btn).toBeDisabled();
  });

  test("address change resets sprinter state", async () => {
    const { Wrapper } = createQueryWrapper();
    const { rerender } = await render(<QuickScanPage />, { wrapper: Wrapper });

    // Trigger a scan to set triggeredAddress ref
    await userEvent.click(page.getByRole("button", { name: "Scan Token" }));
    await vi.waitFor(() => {
      expect(sprintTokenMock).toHaveBeenCalledWith("addr1", false, expect.any(Function));
    });

    sprintTokenMock.mockClear();

    // Change address and rerender — reset effect should fire
    mockAddress = "addr2";
    await rerender(<QuickScanPage />);

    // After address change, the form should show "Scan Token" (idle state)
    await expect.element(page.getByRole("button", { name: "Scan Token" })).toBeVisible();
  });

  test("mode toggle navigates to full scan route", async () => {
    await renderPage();

    await userEvent.click(page.getByRole("button", { name: /full scan/i }));

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/dashboard/$address",
        params: { address: "addr1" },
      }),
    );
  });
});
