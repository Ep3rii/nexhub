#!/usr/bin/env node
// Modelo Intranet — instalação e operação. Uso: node setup.mjs --help
import { main } from "./scripts/setup/cli.mjs";

process.exitCode = await main(process.argv.slice(2));
