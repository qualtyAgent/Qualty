import { deriveFormButtonState } from "@/features/verification/components/tokenAddressForm.utils";

describe("deriveFormButtonState", () => {
  // Default args: same address, no force, not disabled, not completed
  const defaults = {
    address: "abc",
    initialAddress: "abc",
    forceRescan: false,
    disabled: false,
    completed: false,
    buttonLabel: "Verify Token",
    actionLabel: undefined as string | undefined,
  };

  const call = (overrides: Partial<typeof defaults> = {}) => deriveFormButtonState({ ...defaults, ...overrides });

  test("idle state — no override, no disabled", () => {
    const result = call();
    expect(result.checkboxDisabled).toBe(false);
    expect(result.buttonDisabled).toBe(false);
    expect(result.buttonText).toBe("Verify Token");
  });

  test("parent disabled=true → checkboxDisabled=true", () => {
    const result = call({ disabled: true });
    expect(result.checkboxDisabled).toBe(true);
    expect(result.buttonDisabled).toBe(true);
  });

  test("disabled=true but address changed → checkboxDisabled=false", () => {
    const result = call({ disabled: true, address: "xyz" });
    expect(result.checkboxDisabled).toBe(false);
    expect(result.buttonDisabled).toBe(false);
  });

  test("completed + no override → buttonDisabled=true", () => {
    const result = call({ completed: true });
    expect(result.buttonDisabled).toBe(true);
  });

  test("completed + forceRescan → buttonDisabled=false", () => {
    const result = call({ completed: true, forceRescan: true });
    expect(result.buttonDisabled).toBe(false);
  });

  test("completed + address changed → buttonDisabled=false", () => {
    const result = call({ completed: true, address: "xyz" });
    expect(result.buttonDisabled).toBe(false);
  });

  test("buttonText = buttonLabel when no override", () => {
    const result = call({ buttonLabel: "Already Scanned" });
    expect(result.buttonText).toBe("Already Scanned");
  });

  test("buttonText = actionLabel when override + actionLabel provided", () => {
    const result = call({ forceRescan: true, actionLabel: "Scan Token" });
    expect(result.buttonText).toBe("Scan Token");
  });

  test("buttonText = buttonLabel when override but no actionLabel", () => {
    const result = call({ forceRescan: true, actionLabel: undefined });
    expect(result.buttonText).toBe("Verify Token");
  });
});
