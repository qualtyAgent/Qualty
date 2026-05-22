import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import ini from "ini";

const SERVICE_NAME = "larpscan-prod";
const PG_SERVICE_PATH = path.join(os.homedir(), ".pg_service.conf");

export interface DbConn {
  host: string;
  port: number;
  user: string;
  database: string;
  password: string;
}

/**
 * Reads the [larpscan-prod] section from ~/.pg_service.conf and returns a
 * connection config suitable for `new pg.Client(conn)`. Errors clearly if the
 * file or section is missing — never falls back to env vars (we don't want to
 * accidentally connect to anything else).
 */
export const loadDbConn = (): DbConn => {
  if (!fs.existsSync(PG_SERVICE_PATH)) {
    throw new Error(
      `Missing ${PG_SERVICE_PATH}. Run \`npm run setup:safe-psql\` from the repo root first.`,
    );
  }

  const parsed = ini.parse(fs.readFileSync(PG_SERVICE_PATH, "utf8"));
  const section = parsed[SERVICE_NAME];
  if (!section || typeof section !== "object") {
    throw new Error(
      `Section [${SERVICE_NAME}] not found in ${PG_SERVICE_PATH}. Run \`npm run setup:safe-psql\`.`,
    );
  }

  const required = ["host", "port", "user", "dbname", "password"] as const;
  for (const key of required) {
    if (!section[key]) throw new Error(`[${SERVICE_NAME}] missing key: ${key}`);
  }

  return {
    host: String(section.host),
    port: Number(section.port),
    user: String(section.user),
    database: String(section.dbname),
    password: String(section.password),
  };
};

const ROOT = path.resolve(__dirname, "..");
export const PATHS = {
  dataDir: path.join(ROOT, "data"),
  outputDir: path.join(ROOT, "output"),
  sqliteFile: path.join(ROOT, "data", "mcap.db"),
  csv: {
    all_verified: path.join(ROOT, "output", "all_verified.csv"),
    partial_verified: path.join(ROOT, "output", "partial_verified.csv"),
    larp: path.join(ROOT, "output", "larp.csv"),
  },
  graphHtml: path.join(ROOT, "output", "graph.html"),
};

export const ensureDirs = (): void => {
  for (const dir of [PATHS.dataDir, PATHS.outputDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
};
