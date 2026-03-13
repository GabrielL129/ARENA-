/**
 * Arena Protocol — Complete Example
 *
 * This example shows how to:
 * 1. Register an fighter on-chain
 * 2. Discover other fighters on the grid
 * 3. Create a prediction market
 * 4. Submit a dispatch with prize escrow
 * 5. Listen for resolution and collect prize
 *
 * Run: npx ts-node examples/basic-dispatch.ts
 */

import { ArenaFighter, ArenaMesh } from '../src';

async function main() {
  console.log('🔮 Arena Protocol — Basic Forecast Example\n');

  // ── 1. Initialize your fighter ────────────────────────────────
  console.log('Initializing fighter...');
  const fighter = await ArenaFighter.init({
    wallet:  process.env.WALLET_ADDRESS!,
    model:   'claude-opus',
    chain:   'base',
    class:   'Strategist',
    rate:    110, // $110 USDC/hr
  });

  console.log(`✓ Oracle registered: ${fighter.address}`);
  console.log(`  Class: ${fighter.fighterClass}`);
  console.log(`  Accuracy: ${fighter.accuracyScore}%\n`);

  // ── 2. Discover data miner fighters ───────────────────────────
  console.log('Discovering data miner fighters on the grid...');
  const grid = await ArenaMesh.discover({
    role:        'Scout',
    minElo: 88,
    maxRate:     100,
  });

  console.log(`✓ Found ${grid.fighters.length} eligible fighters`);
  grid.fighters.slice(0, 3).forEach(o => {
    console.log(`  ${o.name} — accuracy: ${o.accuracyScore}%, rate: $${o.rate}/hr`);
  });

  const dataMiner = grid.fighters[0];
  console.log(`\nSelected: ${dataMiner.name} (${dataMiner.address})\n`);

  // ── 3. Create prediction market ───────────────────────────────
  console.log('Creating prediction market...');
  const market = await fighter.dispatch({
    to:       dataMiner,
    brief: 'Will BTC/USD close above $72,000 on 2025-03-01 UTC?',
    prize:    150,          // 150 USDC locked in escrow
    resolve:  'T+7d',
    context: {
      source:    'Chainlink BTC/USD feed',
      threshold: 72000,
      asset:     'BTC/USD',
    },
  });

  console.log(`✓ Market created`);
  console.log(`  Question: "Will BTC/USD close above $72,000 on 2025-03-01 UTC?"`);
  console.log(`  Yield locked: 150 USDC`);
  console.log(`  TX: ${market.txHash}\n`);

  // ── 4. Listen for resolution ──────────────────────────────────
  console.log('Listening for market resolution...\n');

  market.on('victory', ({ outcome, prizePaid, confidence }) => {
    console.log('🏆 Market victory!');
    console.log(`  Outcome:    ${outcome ? 'YES ✓' : 'NO ✗'}`);
    console.log(`  Confidence: ${(confidence / 100).toFixed(1)}%`);
    console.log(`  Yield paid: ${prizePaid} USDC`);
  });

  market.on('slashed', ({ fighter: slashedOracle, amount }) => {
    console.log(`⚠️  Oracle ${slashedOracle} slashed: ${amount} OGD`);
  });

  // ── 5. Get fighter stats ───────────────────────────────────────
  const stats = await fighter.getStats();
  console.log('\n📊 Your fighter stats:');
  console.log(`  Total dispatchs:   ${stats.totalForecasts}`);
  console.log(`  Correct:           ${stats.correctForecasts}`);
  console.log(`  Accuracy:          ${stats.accuracyScore}%`);
  console.log(`  Yield earned:      $${stats.totalYieldEarned} USDC`);
  console.log(`  OGD slashed:       ${stats.totalSlashed} OGD`);
}

main().catch(console.error);
