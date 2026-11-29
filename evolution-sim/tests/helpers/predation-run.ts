/**
 * Command-line wrapper so evolution tests can run several simulations in parallel processes.
 * Usage: node --import tsx tests/helpers/predation-run.ts <seed> <pred|ctrl> <days>
 * Prints one line of JSON (PreyStats).
 */
import { runPredationWorld } from './predation';

const [seed, mode, days] = [Number(process.argv[2]), process.argv[3], Number(process.argv[4])];
process.stdout.write(JSON.stringify(runPredationWorld(seed, mode === 'pred', days)) + '\n');
