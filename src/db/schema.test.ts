import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { gensolDemo } from "./gensol-demo";
import * as schema from "./schema";

it("keeps the nine local row collections aligned with the PostgreSQL contract", () => {
  const keys = Object.keys(gensolDemo) as (keyof schema.DatabaseRows)[];
  expect(keys).toHaveLength(9);
  for (const key of keys) {
    const table = getTableConfig(schema[key]);
    const sqlName = key.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase());
    expect(table.name).toBe(sqlName);
    const primary = table.columns.filter((column) => column.primary);
    expect(primary).toHaveLength(1);
    expect(primary[0]).toMatchObject({ name: "id", hasDefault: true, columnType: "PgUUID" });
    if (key === "companies") continue;
    expect(table.foreignKeys).toHaveLength(1);
    const [foreignKey] = table.foreignKeys;
    expect(foreignKey?.onDelete).toBe("cascade");
    expect(foreignKey?.reference().foreignTable).toBe(
      key === "covenants" ? schema.loans : schema.companies,
    );
  }
});

it("uses exact monetary and rate scales and defaults to unverified data", () => {
  expect(schema.financialStatements.totalDebt.getSQLType()).toMatch(/numeric\(18,\s*2\)/);
  expect(schema.loans.interestRatePct.getSQLType()).toMatch(/numeric\(10,\s*4\)/);
  expect(schema.financialStatements.isVerified.default).toBe(false);
  expect(schema.loans.isVerified.default).toBe(false);
  expect(schema.projects.isVerified.default).toBe(false);
  expect(schema.companies.slug.isUnique).toBe(true);
  expect(schema.survivalProfiles.companyId.isUnique).toBe(true);
});
