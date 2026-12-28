#!/usr/bin/env tsx
/**
 * Manage featured boards shown on Explore -> Curated boards.
 *
 * Usage:
 *   yarn feature list                 List public boards and their featured state
 *   yarn feature add <shareCode>      Feature a public board on Explore
 *   yarn feature remove <shareCode>   Remove a board from Featured
 */
import { runFeatureCli } from '../server/feature-board.js';

process.exitCode = runFeatureCli(process.argv.slice(2));
