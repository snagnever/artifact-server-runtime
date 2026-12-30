import {expect, test} from "vitest";

import {orderBySource} from "../../src/storage/postgres-workspace-deletion.js";

test("the deletion of a workspace empties each table before the tables that it references", () => {
  expect(orderBySource(["artifacts", "comments", "replies", "settings"], [
    {source: "comments", target: "artifacts"},
    {source: "replies", target: "comments"},
    // A table outside the list does not wait.
    {source: "accounts", target: "artifacts"},
  ])).toEqual(["replies", "settings", "comments", "artifacts"]);
});

test("the deletion of a workspace refuses tables that reference each other", () => {
  expect(() => orderBySource(["artifacts", "versions"], [
    {source: "artifacts", target: "versions"},
    {source: "versions", target: "artifacts"},
  ])).toThrow("These tables reference each other: artifacts, versions.");
});
