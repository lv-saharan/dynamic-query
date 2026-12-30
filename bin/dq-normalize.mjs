#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { explainNormalization, NormalizationError } from "../dist/index.js";

function main(args) {
  let file,
    profile,
    explain = false;
  const usage =
    "dq-normalize [--profile standard|canonical] [--explain] [file]";
  const invalid = () => {
    throw new NormalizationError("INVALID_OPTIONS", usage);
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help") {
      console.log(usage);
      return;
    }
    if (arg === "--explain") explain = true;
    else if (arg === "--profile") {
      if (profile !== undefined) invalid();
      profile = args[++i];
      if (profile !== "standard" && profile !== "canonical") invalid();
    } else if (file === undefined && !arg.startsWith("-")) file = arg;
    else invalid();
  }
  const input = JSON.parse(
    readFileSync(file ?? 0, "utf8").replace(/^\uFEFF/, ""),
  );
  const report = explainNormalization(input, {
    profile: profile ?? "standard",
  });
  console.log(JSON.stringify(explain ? report : report.query, null, 2));
}
try {
  main(process.argv.slice(2));
} catch (error) {
  const code =
    error instanceof SyntaxError ? "INVALID_QUERY" : (error.code ?? "IO_ERROR");
  console.error(
    JSON.stringify({
      code,
      message: error instanceof SyntaxError ? "Invalid JSON" : error.message,
    }),
  );
  process.exitCode = 1;
}
