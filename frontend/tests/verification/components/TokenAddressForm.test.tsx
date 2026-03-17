import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

import { TokenAddressForm } from "@/features/verification/components/TokenAddressForm";

describe("TokenAddressForm", () => {
  const defaultProps = {
    onSubmit: vi.fn(),
  };

  beforeEach(() => {
    defaultProps.onSubmit.mockReset();
  });

  test("renders input and button", async () => {
    await render(<TokenAddressForm {...defaultProps} />);

    await expect.element(page.getByPlaceholder("Enter token contract address")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Verify Token" })).toBeVisible();
  });

  test("default button label is Verify Token", async () => {
    await render(<TokenAddressForm {...defaultProps} />);
    await expect.element(page.getByRole("button", { name: "Verify Token" })).toBeVisible();
  });

  test("custom buttonLabel prop", async () => {
    await render(<TokenAddressForm {...defaultProps} buttonLabel="Scan Token" />);
    await expect.element(page.getByRole("button", { name: "Scan Token" })).toBeVisible();
  });

  test("submit calls onSubmit with address and force", async () => {
    await render(<TokenAddressForm {...defaultProps} />);

    const input = page.getByPlaceholder("Enter token contract address");
    await userEvent.fill(input, "myaddr123");
    await userEvent.click(page.getByRole("button", { name: "Verify Token" }));

    expect(defaultProps.onSubmit).toHaveBeenCalledWith("myaddr123", false);
  });

  test("force checkbox toggles forceRescan", async () => {
    await render(<TokenAddressForm {...defaultProps} />);

    const input = page.getByPlaceholder("Enter token contract address");
    await userEvent.fill(input, "myaddr123");

    // Check force checkbox
    const checkbox = page.getByRole("checkbox");
    await userEvent.click(checkbox);
    await userEvent.click(page.getByRole("button"));

    expect(defaultProps.onSubmit).toHaveBeenCalledWith("myaddr123", true);
  });

  test("disabled=true disables the button", async () => {
    await render(<TokenAddressForm {...defaultProps} initialAddress="addr" disabled={true} />);
    await expect.element(page.getByRole("button")).toBeDisabled();
  });

  test("typing different address re-enables when parent disabled", async () => {
    await render(<TokenAddressForm {...defaultProps} initialAddress="addr" disabled={true} />);

    // Initially disabled
    await expect.element(page.getByRole("button")).toBeDisabled();

    // Type a different address
    const input = page.getByPlaceholder("Enter token contract address");
    await userEvent.clear(input);
    await userEvent.fill(input, "newaddr");

    // Button should now be enabled
    await expect.element(page.getByRole("button")).not.toBeDisabled();
  });

  test("completed=true disables the button", async () => {
    await render(<TokenAddressForm {...defaultProps} initialAddress="addr" completed={true} />);
    await expect.element(page.getByRole("button")).toBeDisabled();
  });

  test("checking force when completed re-enables button", async () => {
    await render(<TokenAddressForm {...defaultProps} initialAddress="addr" completed={true} />);

    // Button disabled
    await expect.element(page.getByRole("button")).toBeDisabled();

    // Checkbox should be enabled (completed doesn't disable it)
    const checkbox = page.getByRole("checkbox");
    await userEvent.click(checkbox);

    // Button should now be enabled
    await expect.element(page.getByRole("button")).not.toBeDisabled();
  });

  test("typing new address when completed re-enables button", async () => {
    await render(<TokenAddressForm {...defaultProps} initialAddress="addr" completed={true} />);

    await expect.element(page.getByRole("button")).toBeDisabled();

    const input = page.getByPlaceholder("Enter token contract address");
    await userEvent.clear(input);
    await userEvent.fill(input, "newaddr");

    await expect.element(page.getByRole("button")).not.toBeDisabled();
  });

  test("hasUserOverride changes label to actionLabel", async () => {
    await render(
      <TokenAddressForm
        {...defaultProps}
        initialAddress="addr"
        completed={true}
        buttonLabel="Already Verified"
        actionLabel="Verify Token"
      />,
    );

    // Before override: shows "Already Verified"
    await expect.element(page.getByRole("button", { name: "Already Verified" })).toBeVisible();

    // Check force → triggers override → label changes
    const checkbox = page.getByRole("checkbox");
    await userEvent.click(checkbox);

    await expect.element(page.getByRole("button", { name: "Verify Token" })).toBeVisible();
  });

  test("force checkbox unchecks after submission", async () => {
    await render(<TokenAddressForm {...defaultProps} />);

    const input = page.getByPlaceholder("Enter token contract address");
    await userEvent.fill(input, "myaddr");

    const checkbox = page.getByRole("checkbox");
    await userEvent.click(checkbox);
    await expect.element(checkbox).toBeChecked();

    await userEvent.click(page.getByRole("button"));

    // After submission, force checkbox should be unchecked
    await expect.element(checkbox).not.toBeChecked();
  });
});
