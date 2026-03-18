import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

import { DashboardPage } from "@/pages/DashboardPage";

// Mock useNavigate — DashboardPage only needs navigate
const mockNavigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mockNavigate,
}));

// Stub DashboardSurface to just render its props — avoids pulling in the
// real queue section which needs QueryClient + API calls
vi.mock("@/features/dashboard/components/DashboardSurface", () => ({
  DashboardSurface: ({ inputPanel }: { inputPanel: React.ReactNode }) => <div>{inputPanel}</div>,
}));

describe("DashboardPage", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
  });

  test("renders mode toggle and form", async () => {
    await render(<DashboardPage />);
    await expect.element(page.getByPlaceholder("Enter token contract address")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Verify Token" })).toBeVisible();
  });

  test("submit in full mode → navigate to /dashboard/$address", async () => {
    await render(<DashboardPage />);

    const input = page.getByPlaceholder("Enter token contract address");
    await userEvent.fill(input, "testaddr");
    await userEvent.click(page.getByRole("button", { name: "Verify Token" }));

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/dashboard/$address",
        params: { address: "testaddr" },
        search: { force: false },
      }),
    );
  });

  test("submit with force checkbox → force: true", async () => {
    await render(<DashboardPage />);

    const input = page.getByPlaceholder("Enter token contract address");
    await userEvent.fill(input, "testaddr");
    await userEvent.click(page.getByRole("checkbox"));
    await userEvent.click(page.getByRole("button", { name: "Verify Token" }));

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        search: { force: true },
      }),
    );
  });

  test("switch to sprinter, submit → navigate to quick-scan route", async () => {
    await render(<DashboardPage />);

    // Click the sprinter toggle — ScanModeToggle renders buttons with text "Qualty Sprinter"
    const sprinterButton = page.getByRole("button", { name: /sprinter/i });
    await userEvent.click(sprinterButton);

    const input = page.getByPlaceholder("Enter token contract address");
    await userEvent.fill(input, "testaddr");
    await userEvent.click(page.getByRole("button", { name: "Verify Token" }));

    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/dashboard/quick-scan/$address",
        params: { address: "testaddr" },
      }),
    );
  });
});
