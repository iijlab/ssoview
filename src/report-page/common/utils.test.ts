/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { type HttpMessage } from "@/core/http/http-message.ts";
import { buildHttpMessageSlots, getHttpStatusText, toLocalDateTimeText } from "./utils.ts";

describe("toLocalDateTimeText", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("formats the instant in the viewer's time zone without the T separator", () => {
    vi.stubEnv("TZ", "Asia/Tokyo");

    expect(toLocalDateTimeText("2026-01-01T00:00:00.123Z")).toBe("2026-01-01 09:00:00.123");
  });

  it("follows a different viewer time zone", () => {
    vi.stubEnv("TZ", "America/New_York");

    expect(toLocalDateTimeText("2026-01-01T00:00:00.123Z")).toBe("2025-12-31 19:00:00.123");
  });

  it("always shows milliseconds", () => {
    vi.stubEnv("TZ", "UTC");

    expect(toLocalDateTimeText("2026-01-01T00:00:00Z")).toBe("2026-01-01 00:00:00.000");
  });

  it("appends the UTC offset at that instant when requested", () => {
    vi.stubEnv("TZ", "America/New_York");

    expect(toLocalDateTimeText("2026-01-01T12:00:00.000Z", { withOffset: true })).toBe(
      "2026-01-01 07:00:00.000 -05:00",
    );
    expect(toLocalDateTimeText("2026-07-01T12:00:00.000Z", { withOffset: true })).toBe(
      "2026-07-01 08:00:00.000 -04:00",
    );
  });

  it("returns the input unchanged when it is not an instant", () => {
    expect(toLocalDateTimeText("2026-01-01T00:00:00")).toBe("2026-01-01T00:00:00");
    expect(toLocalDateTimeText("not a date", { withOffset: true })).toBe("not a date");
  });
});

describe("getHttpStatusText", () => {
  it("returns OK for 200", () => {
    expect(getHttpStatusText(200)).toBe("OK");
  });

  it("returns Created for 201", () => {
    expect(getHttpStatusText(201)).toBe("Created");
  });

  it("returns No Content for 204", () => {
    expect(getHttpStatusText(204)).toBe("No Content");
  });

  it("returns Moved Permanently for 301", () => {
    expect(getHttpStatusText(301)).toBe("Moved Permanently");
  });

  it("returns Found for 302", () => {
    expect(getHttpStatusText(302)).toBe("Found");
  });

  it("returns See Other for 303", () => {
    expect(getHttpStatusText(303)).toBe("See Other");
  });

  it("returns Not Modified for 304", () => {
    expect(getHttpStatusText(304)).toBe("Not Modified");
  });

  it("returns Temporary Redirect for 307", () => {
    expect(getHttpStatusText(307)).toBe("Temporary Redirect");
  });

  it("returns Permanent Redirect for 308", () => {
    expect(getHttpStatusText(308)).toBe("Permanent Redirect");
  });

  it("returns Bad Request for 400", () => {
    expect(getHttpStatusText(400)).toBe("Bad Request");
  });

  it("returns Unauthorized for 401", () => {
    expect(getHttpStatusText(401)).toBe("Unauthorized");
  });

  it("returns Forbidden for 403", () => {
    expect(getHttpStatusText(403)).toBe("Forbidden");
  });

  it("returns Not Found for 404", () => {
    expect(getHttpStatusText(404)).toBe("Not Found");
  });

  it("returns Method Not Allowed for 405", () => {
    expect(getHttpStatusText(405)).toBe("Method Not Allowed");
  });

  it("returns Conflict for 409", () => {
    expect(getHttpStatusText(409)).toBe("Conflict");
  });

  it("returns Unprocessable Entity for 422", () => {
    expect(getHttpStatusText(422)).toBe("Unprocessable Entity");
  });

  it("returns Too Many Requests for 429", () => {
    expect(getHttpStatusText(429)).toBe("Too Many Requests");
  });

  it("returns Internal Server Error for 500", () => {
    expect(getHttpStatusText(500)).toBe("Internal Server Error");
  });

  it("returns Bad Gateway for 502", () => {
    expect(getHttpStatusText(502)).toBe("Bad Gateway");
  });

  it("returns Service Unavailable for 503", () => {
    expect(getHttpStatusText(503)).toBe("Service Unavailable");
  });

  it("returns Gateway Timeout for 504", () => {
    expect(getHttpStatusText(504)).toBe("Gateway Timeout");
  });

  it("returns empty string for unknown status code", () => {
    expect(getHttpStatusText(999)).toBe("");
  });

  it("returns empty string for 0", () => {
    expect(getHttpStatusText(0)).toBe("");
  });
});

describe("buildHttpMessageSlots", () => {
  const httpMessage = { id: "msg" } as HttpMessage;

  it("numbers the three slots of an IdP Initiated flow from 1", () => {
    const slots = buildHttpMessageSlots("idp", {
      IncomingSamlResponse: httpMessage,
      OutgoingSamlResponse: httpMessage,
      AuthenticatedResourceResponse: httpMessage,
    });

    expect(slots.map(({ type, sequenceNumber }) => [sequenceNumber, type])).toEqual([
      [1, "IncomingSamlResponse"],
      [2, "OutgoingSamlResponse"],
      [3, "AuthenticatedResourceResponse"],
    ]);
  });

  it("keeps a slot for a type missing from an SP Initiated flow", () => {
    const slots = buildHttpMessageSlots("sp", {
      UnauthenticatedResourceRequest: httpMessage,
      OutgoingSamlAuthnRequest: httpMessage,
      AuthenticatedResourceResponse: httpMessage,
    });

    expect(slots).toHaveLength(6);
    expect(slots.filter((slot) => slot.httpMessage).map((slot) => slot.sequenceNumber)).toEqual([
      1, 3, 6,
    ]);
  });
});
