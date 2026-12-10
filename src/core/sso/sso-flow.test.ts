/**
 * @copyright Internet Initiative Japan Inc. All rights reserved.
 * @license BSD-3-Clause
 */

import { describe, expect, it } from "vitest";
import { getSamlLogTypesByInitiator } from "./sso-flow.ts";

describe("getSamlLogTypesByInitiator", () => {
  it("treats an unknown initiator as SP Initiated", () => {
    expect(getSamlLogTypesByInitiator(undefined)).toEqual(getSamlLogTypesByInitiator("sp"));
  });
});
