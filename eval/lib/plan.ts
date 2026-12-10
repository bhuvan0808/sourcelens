// Command-line options and the split of questions over test users. Pure, unit-tested.
import type { GoldenItem } from "../golden.schema.js";

export const PROD_API = "https://sourcelens-api.vercel.app";
export const LOCAL_API = "http://localhost:4000";

export interface Options {
  target: "prod" | "local";
  api: string;
  subset: number | undefined;
  only: string[];
  maxUsd: number;
  out: string;
  golden: string;
  /** Test users to spread the questions over. */
  users: number;
  /** Questions per user: the signed-in paid allowance is 10 a day (DECISIONS.md 7.4). */
  perUser: number;
  /** Least time between two asks of one user, in milliseconds (ask:u:{uid} allows 6 per 60 s). */
  paceMs: number;
  help: boolean;
}

export const USAGE = `Usage: npm run eval -- --target prod|local [options]

  --target prod|local   prod: loads .env, API ${PROD_API}
                        local: loads .env.local then .env, API from --api
  --api <url>           API origin for --target local (default ${LOCAL_API})
  --subset <N>          ask only the first N selected questions
  --only <id1,id2>      ask only these golden ids
  --max-usd <amount>    stop asking when the run's spend would pass this (default 0.50)
  --out <dir>           results folder (default eval/results)
  --golden <path>       golden set (default eval/golden.json)
  --users <N>           test users (default 3)
  --per-user <N>        questions per user (default 10, the daily paid allowance)
  --pace-ms <ms>        least time between two asks of one user (default 11000, minimum 11000)
`;

function positiveInt(name: string, raw: string | undefined): number {
  const value = Number(raw);
  if (raw === undefined || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} needs a positive whole number.`);
  }
  return value;
}

export function parseArgs(argv: string[]): Options {
  const opts: Options = {
    target: "prod",
    api: "",
    subset: undefined,
    only: [],
    maxUsd: 0.5,
    out: "eval/results",
    golden: "eval/golden.json",
    users: 3,
    perUser: 10,
    paceMs: 11_000,
    help: false,
  };
  let target: string | undefined;
  let api: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i] as string;
    const eq = raw.startsWith("--") ? raw.indexOf("=") : -1;
    const flag = eq < 0 ? raw : raw.slice(0, eq);
    const value = (): string | undefined => {
      if (eq >= 0) return raw.slice(eq + 1);
      i += 1;
      return argv[i];
    };
    switch (flag) {
      case "--help":
      case "-h":
        opts.help = true;
        break;
      case "--target":
        target = value();
        break;
      case "--api":
        api = value();
        break;
      case "--subset":
        opts.subset = positiveInt("--subset", value());
        break;
      case "--only":
        opts.only = (value() ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (opts.only.length === 0) throw new Error("--only needs at least one id.");
        break;
      case "--max-usd": {
        const amount = Number(value());
        if (!Number.isFinite(amount) || amount <= 0) {
          throw new Error("--max-usd needs a positive amount.");
        }
        opts.maxUsd = amount;
        break;
      }
      case "--out":
        opts.out = value() ?? "";
        if (!opts.out) throw new Error("--out needs a folder.");
        break;
      case "--golden":
        opts.golden = value() ?? "";
        if (!opts.golden) throw new Error("--golden needs a path.");
        break;
      case "--users":
        opts.users = positiveInt("--users", value());
        break;
      case "--per-user":
        opts.perUser = positiveInt("--per-user", value());
        break;
      case "--pace-ms":
        opts.paceMs = positiveInt("--pace-ms", value());
        break;
      default:
        throw new Error(`Unknown option: ${flag}`);
    }
  }
  if (opts.help) return opts;
  if (target !== "prod" && target !== "local") {
    throw new Error("--target must be prod or local.");
  }
  opts.target = target;
  if (opts.paceMs < 11_000) throw new Error("--pace-ms cannot be under 11000 (6 asks a minute).");
  if (target === "prod") {
    if (api !== undefined && api.replace(/\/+$/, "") !== PROD_API) {
      throw new Error(`--target prod always uses ${PROD_API}; --api is for --target local.`);
    }
    opts.api = PROD_API;
  } else {
    opts.api = (api ?? LOCAL_API).replace(/\/+$/, "");
    const parsed = new URL(opts.api);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("--api must be an http or https URL.");
    }
  }
  return opts;
}

export interface UserPlan {
  /** 1-based. */
  user: number;
  /** In asking order: questions for the first version of every document, then version 2 items. */
  items: GoldenItem[];
  /** Document keys this user needs, in first-use order. */
  docs: string[];
  /** Document keys that get a second version uploaded after the first-version questions. */
  replace: string[];
}

const isV2 = (item: GoldenItem): boolean => item.versionStep === "v2";

/**
 * Splits the questions over `users` accounts, at most `perUser` each, keeping the questions of
 * one document together so each account indexes as few documents as possible. The largest groups
 * are placed first, each into the account with the most room; a group that does not fit is split.
 * Throws when the questions do not fit at all: asking more would run past the paid allowance.
 */
export function planUsers(
  items: GoldenItem[],
  opts: { users: number; perUser: number },
): UserPlan[] {
  if (items.length > opts.users * opts.perUser) {
    throw new Error(
      `${items.length} questions do not fit ${opts.users} users with ${opts.perUser} each. Use --subset, --only or --users.`,
    );
  }
  const groups = new Map<string, GoldenItem[]>();
  for (const item of items) {
    const group = groups.get(item.document) ?? [];
    group.push(item);
    groups.set(item.document, group);
  }
  const ordered = [...groups.entries()].sort(([, a], [, b]) => b.length - a.length);
  const buckets: GoldenItem[][] = Array.from({ length: opts.users }, () => []);

  for (const [, group] of ordered) {
    let rest = group;
    while (rest.length > 0) {
      let best = 0;
      for (let u = 1; u < buckets.length; u += 1) {
        if ((buckets[u] as GoldenItem[]).length < (buckets[best] as GoldenItem[]).length) best = u;
      }
      const bucket = buckets[best] as GoldenItem[];
      const room = opts.perUser - bucket.length;
      // Cannot happen after the size check above; kept so a bug fails loudly instead of looping.
      if (room <= 0) throw new Error("planUsers: no room left.");
      bucket.push(...rest.slice(0, room));
      rest = rest.slice(room);
    }
  }

  return buckets
    .filter((bucket) => bucket.length > 0)
    .map((bucket, i) => {
      const first = bucket.filter((item) => !isV2(item));
      const second = bucket.filter(isV2);
      const docs = [...new Set(bucket.map((item) => item.document))];
      return {
        user: i + 1,
        items: [...first, ...second],
        docs,
        replace: [...new Set(second.map((item) => item.document))],
      };
    });
}

/** `--only` keeps the named ids (an unknown id is an error); `--subset` then keeps the first N. */
export function selectItems(
  items: GoldenItem[],
  opts: { only: string[]; subset: number | undefined },
): GoldenItem[] {
  let selected = items;
  if (opts.only.length > 0) {
    const known = new Set(items.map((i) => i.id));
    const unknown = opts.only.filter((id) => !known.has(id));
    if (unknown.length > 0) throw new Error(`--only names unknown ids: ${unknown.join(", ")}`);
    const wanted = new Set(opts.only);
    selected = items.filter((i) => wanted.has(i.id));
  }
  if (opts.subset !== undefined) selected = selected.slice(0, opts.subset);
  return selected;
}
