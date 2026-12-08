import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const lab = sqliteTable("lab", {
  owner: text("owner").primaryKey(),
  revision: integer("revision").notNull(),
  state: text("state").notNull(),
});

export const planner = sqliteTable("planner", {
  owner: text("owner").primaryKey(),
  revision: integer("revision").notNull(),
  state: text("state").notNull(),
});
