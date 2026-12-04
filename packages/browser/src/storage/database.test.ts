import { APP_IDS } from "@accessibility/core";
import { describe, expect, it } from "vitest";
import { applicationDatabaseName, applicationDatabaseNames, createApplicationDatabase, type ApplicationDatabaseName } from "./database";

describe("application database names (SF-8)", () => {
  it("has exactly one database per registered application", () => {
    expect(Object.keys(applicationDatabaseNames).sort()).toEqual([...APP_IDS].sort());
    for (const id of APP_IDS) expect(applicationDatabaseNames[id]).toBe(applicationDatabaseName(id));
    expect(new Set(Object.values(applicationDatabaseNames)).size).toBe(APP_IDS.length);
  });

  it("keeps the existing database names", () => {
    expect(applicationDatabaseNames).toEqual({ reader: "kiroween-reader", captions: "kiroween-captions" });
  });

  it("opens every registered name and names all of them when refusing another", () => {
    for (const id of APP_IDS) {
      const database = createApplicationDatabase(applicationDatabaseNames[id]);
      expect(database.name).toBe(applicationDatabaseNames[id]);
      database.close();
    }
    const refused = (): unknown => createApplicationDatabase("kiroween-other" as ApplicationDatabaseName);
    expect(refused).toThrow(TypeError);
    for (const id of APP_IDS) expect(refused).toThrow(applicationDatabaseNames[id]);
  });
});
