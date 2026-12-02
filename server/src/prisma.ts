import { PrismaClient } from "@prisma/client";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { env } from "./env";

// Queries go through the MariaDB driver adapter rather than Prisma's default
// native query engine.
//
// Why: the default engine ships as an unsigned native addon
// (query_engine-windows.dll.node), which Windows Smart App Control refuses to
// load — every query fails with "An Application Control policy has blocked this
// file." The adapter uses the pure-JavaScript `mariadb` driver instead, so
// there is no native binary to be blocked. It also talks to MariaDB (what XAMPP
// actually ships) rather than through a MySQL compatibility path.
//
// DATABASE_URL stays the single source of connection truth; it is parsed here
// because the adapter takes discrete options rather than a URL.
const url = new URL(env.databaseUrl);

export const prisma = new PrismaClient({
  adapter: new PrismaMariaDb({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    // XAMPP's default root account has no password, which is an empty string
    // here rather than undefined.
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ""),
    // The API is request-scoped and short-lived; a small pool is plenty and
    // keeps idle connections off a development machine.
    connectionLimit: 10,
  }),
  log: env.isProduction ? ["error"] : ["error", "warn"],
});
