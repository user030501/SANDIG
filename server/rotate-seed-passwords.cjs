const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const { PrismaClient } = require("@prisma/client");
const { PrismaMariaDb } = require("@prisma/adapter-mariadb");

const envPath = path.join(__dirname, ".env");
const tempPath = path.join(__dirname, ".env.rotation.tmp");
const originalEnv = fs.readFileSync(envPath, "utf8");
const env = {};

for (const line of originalEnv.split(/\r?\n/)) {
  const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
  if (!match) continue;
  const value = match[2].replace(/^(?:"(.*)"|'(.*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted);
  env[match[1]] = value;
}

const targets = [
  { envName: "SEED_SUPER_ADMIN_PASSWORD", username: env.SEED_SUPER_ADMIN_USERNAME ?? "superadmin", role: "SuperAdmin" },
  { envName: "SEED_ADMIN_PASSWORD", username: env.SEED_ADMIN_USERNAME ?? "coordinator", role: "Administrator" },
  { envName: "SEED_BHW_PASSWORD", username: env.SEED_BHW_USERNAME ?? "bhw", role: "Bhw" },
];
const passwords = Object.fromEntries(targets.map(({ envName }) => [envName, crypto.randomBytes(24).toString("base64url")]));
const url = new URL(env.DATABASE_URL);
const prisma = new PrismaClient({
  adapter: new PrismaMariaDb({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ""),
    connectionLimit: 2,
  }),
});

async function main() {
  const accountEnvNames = targets.map(({ envName }) => envName);
  const missingVars = accountEnvNames.filter((name) => !new RegExp(`^${name}=`, "m").test(originalEnv));
  if (missingVars.length) throw new Error("Expected seed password keys are missing from server/.env.");
  if (new Set(targets.map(({ username }) => username)).size !== targets.length) {
    throw new Error("Seed usernames must be distinct before credential rotation.");
  }

  const updatedEnv = targets.reduce((text, { envName }) => {
    return text.replace(new RegExp(`^${envName}=.*$`, "m"), `${envName}="${passwords[envName]}"`);
  }, originalEnv);

  await prisma.$transaction(async (tx) => {
    const users = await tx.systemUser.findMany({
      where: { username: { in: targets.map(({ username }) => username) } },
      select: { username: true, role: true, status: true },
    });
    if (users.length !== targets.length) throw new Error("The expected three seed accounts were not found.");

    for (const target of targets) {
      const user = users.find(({ username }) => username === target.username);
      if (!user || user.role !== target.role || user.status !== "Active") {
        throw new Error("A seed account role or status differs from expectations; no changes were applied.");
      }
    }

    for (const target of targets) {
      await tx.systemUser.update({
        where: { username: target.username },
        data: { passwordHash: await bcrypt.hash(passwords[target.envName], 10) },
      });
    }

    fs.writeFileSync(tempPath, updatedEnv, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tempPath, envPath);
  });

  console.log("Rotated password hashes for the three expected active seed accounts; credentials were not printed.");
}

main()
  .catch((error) => {
    try { fs.rmSync(tempPath, { force: true }); } catch {}
    console.error("Credential rotation failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());