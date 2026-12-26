import { describe, expect, it } from "vitest";

import { parsePealError } from "../nodes/Peal/transport/errors.js";
import { resolveIsoTimestamp } from "../nodes/Peal/transport/time.js";

describe("Audit Round 7 fixes", () => {
  it("formats Peal RateLimited, ServerBusy, and RequestTimeout envelopes cleanly", () => {
    const rateLimited = parsePealError({
      response: {
        data: {
          _tag: "RateLimited",
          code: "RATE_LIMITED",
          error:
            "Too many requests at once. Wait for some to finish, then try again.",
        },
        status: 429,
      },
    });

    const serverBusy = parsePealError({
      response: {
        data: {
          _tag: "ServerBusy",
          code: "SERVER_BUSY",
          error: "Peal is busy right now. Try again in a few seconds.",
        },
        status: 503,
      },
    });

    const timeout = parsePealError({
      response: {
        data: {
          _tag: "RequestTimeout",
          code: "REQUEST_TIMEOUT",
          error: "The request took too long to arrive. Try again.",
        },
        status: 408,
      },
    });

    expect({ rateLimited, serverBusy, timeout }).toStrictEqual({
      rateLimited: {
        description:
          "Too many requests at once. Wait for some to finish, then try again.",
        httpCode: "429",
        message: "Peal concurrency limit reached",
      },
      serverBusy: {
        description: "Peal is busy right now. Try again in a few seconds.",
        httpCode: "503",
        message: "Peal is temporarily busy",
      },
      timeout: {
        description: "The request took too long to arrive. Try again.",
        httpCode: "408",
        message: "Request timed out before reaching Peal",
      },
    });
  });

  it("interprets floating ISO timestamps with >3 fractional digits in the configured timezone", () => {
    expect({
      microsecondsNy: resolveIsoTimestamp(
        "2026-06-01T09:00:00.123456",
        "America/New_York"
      ),
      nanosecondsUtc: resolveIsoTimestamp(
        "2026-06-01T09:00:00.987654321",
        "UTC"
      ),
    }).toStrictEqual({
      microsecondsNy: "2026-06-01T13:00:00.123Z",
      nanosecondsUtc: "2026-06-01T09:00:00.987Z",
    });
  });
});
