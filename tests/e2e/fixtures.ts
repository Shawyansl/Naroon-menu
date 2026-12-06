import { expect, test as base } from "@playwright/test";

/** Fail every scenario on JS, hydration or console errors; HTTP failures are asserted by each scenario. */
export const test = base.extend<{ runtimeCheck: void }>({
  runtimeCheck: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        const text = message.text();
        // These are browser network diagnostics, including deliberate abort/error scenarios and image fallback.
        if (/^Failed to load resource:/.test(text) || /^net::ERR_/.test(text)) return;
        errors.push(`console: ${text}`);
      });
      await use();
      expect(errors, "No unexpected JavaScript, hydration or console errors.").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
