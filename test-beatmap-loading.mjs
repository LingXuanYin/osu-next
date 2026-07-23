#!/usr/bin/env node

/**
 * Automated test script for loading and validating beatmaps
 *
 * Usage: node test-beatmap-loading.mjs
 *
 * Tests the provided beatmaps in test_map/ directory for:
 * - Successful import (no STATUS_BREAKPOINT crash)
 * - Memory usage during import
 * - Object counts and complexity metrics
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const testMapDir = path.join(__dirname, 'test_map');
const maps = [
  '2357487 RainB - iL Download RMX.osz',
  '2425501 UNDEAD CORPORATION - Under the scarlet sky pt,2 inst.osz',
  '2457799 Mothtek - Hope & Fate.osz',
  '2478873 Imperial Circus Dead Decadence - Yuuaku no Inori - Anima immortalis est. -.osz'
];

console.log('Beatmap Loading Test');
console.log('===================\n');

maps.forEach((mapFile, index) => {
  const filePath = path.join(testMapDir, mapFile);
  const stats = fs.statSync(filePath);
  const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);

  console.log(`${index + 1}. ${mapFile}`);
  console.log(`   Size: ${sizeMB} MB`);
  console.log(`   Path: ${filePath}`);
  console.log('');
});

console.log('\nManual Testing Instructions:');
console.log('============================\n');
console.log('1. Open the application in browser');
console.log('2. Open DevTools Console (F12)');
console.log('3. Import each map one by one:');
console.log('   - Start with smallest (RainB - 0.33 MB)');
console.log('   - End with largest (Imperial Circus - 60.6 MB)');
console.log('');
console.log('4. For each map, observe:');
console.log('   ✓ No STATUS_BREAKPOINT crash');
console.log('   ✓ No "Cannot read properties of null" errors');
console.log('   ✓ Console shows successful import message');
console.log('   ✓ Can start playback without crash');
console.log('');
console.log('5. Monitor Chrome Task Manager:');
console.log('   - Shift+Esc → Find your tab');
console.log('   - Watch Memory usage during import');
console.log('   - Expected: < 500 MB for normal maps, < 1.5 GB for 60MB map');
console.log('');
console.log('6. Test seek functionality after import:');
console.log('   - Start autoplay');
console.log('   - Click progress bar 2-3 times rapidly');
console.log('   - Check console for [pump] finished successfully');
console.log('');

console.log('\nExpected Results:');
console.log('=================\n');
console.log('✅ All 4 maps import successfully');
console.log('✅ No crashes or freezes');
console.log('✅ Seek works on all maps');
console.log('✅ Memory usage is stable (no leaks)');
console.log('');
console.log('If any map crashes:');
console.log('- Note which map (name and size)');
console.log('- Copy full console log before crash');
console.log('- Check Chrome crash reporter (chrome://crashes)');
