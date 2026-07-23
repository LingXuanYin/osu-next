#!/usr/bin/env node

/**
 * Test beatmap import logic
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Simulate the import process
async function testImport(oszPath) {
  console.log('\n=== Testing Import ===');
  console.log('File:', path.basename(oszPath));

  try {
    const data = fs.readFileSync(oszPath);
    console.log('✓ File loaded:', (data.length / 1024).toFixed(2), 'KB');

    // Simulate loadOsz
    const fflate = await import('fflate');
    const unzipped = fflate.unzipSync(new Uint8Array(data));
    console.log('✓ Unzipped:', Object.keys(unzipped).length, 'files');

    const osuFiles = Object.keys(unzipped).filter(name => name.endsWith('.osu'));
    console.log('✓ Found .osu files:', osuFiles.length);

    if (osuFiles.length === 0) {
      console.error('✗ No .osu files found!');
      return;
    }

    // Parse difficulties
    const difficulties = [];
    for (const filename of osuFiles) {
      const content = new TextDecoder().decode(unzipped[filename]);

      // Extract mode
      const modeMatch = content.match(/Mode:\s*(\d+)/);
      const mode = modeMatch ? parseInt(modeMatch[1]) : 0;
      const modeNames = ['osu', 'taiko', 'catch', 'mania'];

      // Extract metadata
      const titleMatch = content.match(/Title:\s*(.+)/);
      const artistMatch = content.match(/Artist:\s*(.+)/);
      const versionMatch = content.match(/Version:\s*(.+)/);

      difficulties.push({
        filename,
        mode: modeNames[mode] || 'osu',
        title: titleMatch?.[1]?.trim(),
        artist: artistMatch?.[1]?.trim(),
        version: versionMatch?.[1]?.trim()
      });
    }

    console.log('\n✓ Parsed difficulties:');
    difficulties.forEach((diff, i) => {
      console.log(`  ${i + 1}. [${diff.mode}] ${diff.version}`);
      console.log(`     ${diff.artist} - ${diff.title}`);
    });

    // Check if would be filtered
    console.log('\n--- Mode Filter Check ---');
    const modes = [...new Set(difficulties.map(d => d.mode))];
    console.log('Modes in this beatmap:', modes.join(', '));
    console.log('If modeFilter = "osu": would show?', modes.includes('osu'));
    console.log('If modeFilter = "catch": would show?', modes.includes('catch'));
    console.log('If modeFilter = "all": would show? YES');

    console.log('\n✓ Import simulation complete');

  } catch (err) {
    console.error('✗ Error:', err.message);
    console.error(err.stack);
  }
}

// Test all maps
const testMapDir = path.join(__dirname, 'test_map');
const maps = fs.readdirSync(testMapDir).filter(f => f.endsWith('.osz'));

console.log('Testing', maps.length, 'beatmaps from test_map/\n');

for (const map of maps) {
  await testImport(path.join(testMapDir, map));
}

console.log('\n\n=== Summary ===');
console.log('All imports tested. Check above for any errors.');
