import assert from "node:assert/strict";
import { test } from "node:test";
import { deliverOtp, smsDelivery } from "../src/server/sms";
import { ApiError } from "../src/server/errors";

test("SMS.ir contract, failure handling and private diagnostics", async (t) => {
  const keys = [
    "NODE_ENV",
    "SMS_PROVIDER",
    "SMSIR_API_KEY",
    "SMSIR_TEMPLATE_ID",
    "SMSIR_CODE_PARAMETER",
  ];
  const saved = keys.map((key) => process.env[key]);
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const logs: string[] = [];
  const message = {
    challengeId: "test-challenge",
    phone: "+989120000009",
    code: "012345",
    createdAt: new Date().toISOString(),
  };
  Object.assign(process.env, {
    NODE_ENV: "production",
    SMS_PROVIDER: "smsir",
    SMSIR_API_KEY: "test-only-private-key",
    SMSIR_TEMPLATE_ID: "789012",
    SMSIR_CODE_PARAMETER: "Code",
  });
  console.warn = (...args) => {
    logs.push(args.join(" "));
  };
  try {
    await t.test("sends exactly the documented VERIFY request", async () => {
      let calls = 0;
      globalThis.fetch = async (url, init) => {
        calls++;
        assert.equal(url, "https://api.sms.ir/v1/send/verify");
        assert.equal(init?.method, "POST");
        assert.equal(new Headers(init?.headers).get("x-api-key"), "test-only-private-key");
        assert.deepEqual(JSON.parse(String(init?.body)), {
          mobile: "9120000009",
          templateId: 789012,
          parameters: [{ name: "Code", value: "012345" }],
        });
        assert.equal(init?.redirect, "error");
        assert.equal(init?.cache, "no-store");
        assert.ok(init?.signal instanceof AbortSignal);
        return Response.json({ status: 1, data: { messageId: 42, cost: 1 } });
      };
      assert.equal(smsDelivery(), "sms");
      await deliverOtp(message);
      assert.equal(calls, 1);
    });
    await t.test("invalid configuration never calls the provider", async () => {
      globalThis.fetch = async () => {
        throw new Error("must not send");
      };
      for (const [key, value] of [
        ["SMSIR_API_KEY", ""],
        ["SMSIR_TEMPLATE_ID", "0"],
        ["SMSIR_TEMPLATE_ID", "2147483648"],
        ["SMSIR_TEMPLATE_ID", "12.5"],
        ["SMSIR_CODE_PARAMETER", "#Code#"],
      ]) {
        const old = process.env[key];
        process.env[key] = value;
        assert.throws(smsDelivery, (error) => error instanceof ApiError && error.status === 503);
        process.env[key] = old;
      }
    });
    await t.test("provider failures are sanitized and never retried", async () => {
      const responses = [
        () => new Response("private-provider-body", { status: 401 }),
        () => new Response("private-provider-body", { status: 429 }),
        () => new Response("private-provider-body", { status: 500 }),
        () => Response.json({ status: 0, message: "private-provider-body" }),
        () => Response.json({ status: 1, data: {} }),
        () => new Response("not-json"),
        () => {
          throw new Error("private-provider-body test-only-private-key");
        },
      ];
      for (const response of responses) {
        let calls = 0;
        globalThis.fetch = async () => {
          calls++;
          return response();
        };
        await assert.rejects(
          deliverOtp(message),
          (error) =>
            error instanceof ApiError &&
            error.status === 503 &&
            error.code === "SMS_UNAVAILABLE" &&
            error.retryAfter === 60 &&
            !error.message.includes("private"),
        );
        assert.equal(calls, 1);
      }
      for (const privateValue of [
        message.phone,
        message.code,
        "test-only-private-key",
        "private-provider-body",
      ])
        assert.equal(logs.join(" ").includes(privateValue), false);
    });
    await t.test("local delivery stays disabled in production", () => {
      process.env.SMS_PROVIDER = "local";
      assert.throws(smsDelivery, ApiError);
      Object.assign(process.env, { NODE_ENV: "development" });
      assert.equal(smsDelivery(), "local");
      process.env.SMS_PROVIDER = "unconfigured";
      assert.throws(smsDelivery, ApiError);
    });
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    keys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    });
  }
});
