import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { schema } from "./schema";

export { schema } from "./schema";

export function createDatabase(connectionString: string) {
  const sql = postgres(connectionString, {
    max: 10,
    connect_timeout: 5,
    idle_timeout: 20,
  });

  return {
    db: drizzle(sql, { schema }),
    sql,
    close: () => sql.end(),
  };
}
