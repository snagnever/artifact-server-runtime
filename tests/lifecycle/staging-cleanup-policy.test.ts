import {Effect, Result} from "effect";
import {expect, test} from "vitest";

import {loadStagingCleanupPolicy} from "../../src/lifecycle/staging-cleanup.js";

const load = (days?: string) => Effect.runSync(Effect.result(loadStagingCleanupPolicy(
  days === undefined ? {} : {ARTIFACT_SERVER_DELETED_DATA_RETENTION_DAYS: days},
)));

test.each([
  {days: undefined, retention: 30},
  {days: "", retention: 30},
  {days: "0", retention: 0},
  {days: "90", retention: 90},
  {days: "forever", retention: null},
])("the server keeps deleted data for $days as the operator chose", ({days, retention}) => {
  expect(Result.getOrThrow(load(days)).deletedDataRetentionDays).toBe(retention);
});

test.each([" ", "-1", "1.5", "3651", "never"])(
  "the server does not start with %j as the time to keep deleted data",
  (days) => {
    expect(Result.isFailure(load(days))).toBe(true);
  },
);
