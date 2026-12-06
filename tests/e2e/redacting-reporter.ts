import type { Reporter, TestCase, TestResult, TestStep } from "@playwright/test/reporter";

/** HTML step titles otherwise retain Fill values, including passwords and live OTPs. */
export default class RedactingReporter implements Reporter {
  onStepEnd(_test: TestCase, _result: TestResult, step: TestStep) {
    if (step.category === "pw:api" && /^Fill\s/.test(step.title))
      step.title = "Fill form field (value hidden)";
  }
}
